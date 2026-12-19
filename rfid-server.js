'use strict';
const path = require('path');
try { require('dotenv').config({ path: path.join(__dirname, '.env') }); } catch { /* dotenv is optional: you can also set the variables in your terminal */ }
const express = require('express');
const fs = require('fs');
const { execFile } = require('child_process');

// ==================== CONFIG ====================
const PORT = Number(process.env.RFID_PORT) || 3000;
const SMS_TO = String(process.env.SMS_TO || '').replace(/[\s-]/g, '');          // the number that receives the message, e.g. +639171234567
const METHOD = String(process.env.SMS_METHOD || 'adb').toLowerCase();            // adb | adb-compose | modem
const ADB = process.env.ADB_PATH || 'adb';
const SUB_ID = /^\d{1,3}$/.test(process.env.SMS_SUB_ID || '') ? process.env.SMS_SUB_ID : '0';   // SIM subscription id (try 1 or 2 if 0 does not send)
const SEND_TAP = /^\d{1,4}\s+\d{1,4}$/.test(process.env.SMS_SEND_TAP || '') ? process.env.SMS_SEND_TAP : '';   // "x y" of the Send button (adb-compose only)
const MODEM_PORT = process.env.SMS_PORT || '';                                   // e.g. COM5 or /dev/ttyACM0 (modem only)

if (!/^\+?\d{5,15}$/.test(SMS_TO)) console.warn('[WARN] SMS_TO is not set (or is not a valid number): messages cannot be sent.');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const clean = (t) => String(t || '').replace(/[^A-Za-z0-9 .,:!?'()\-]/g, '').trim().slice(0, 100);   // plain text only: it ends up in a phone shell command
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// ==================== ADB ====================
function adb(args, ms = 15000) {
    return new Promise((resolve, reject) => {
        execFile(ADB, args, { timeout: ms, windowsHide: true }, (err, stdout, stderr) => {
            if (err) {
                if (err.code === 'ENOENT') return reject(new Error('adb was not found. Install Android platform-tools or set ADB_PATH.'));
                return reject(new Error(String(stderr || stdout || err.message).trim().split('\n')[0] || 'adb failed'));
            }
            resolve(String(stdout));
        });
    });
}

async function adbDevice() {
    const rows = (await adb(['devices'], 8000)).split('\n').slice(1).map(l => l.trim().split(/\s+/)).filter(p => p[0]);
    const ok = rows.find(p => p[1] === 'device');
    if (ok) return ok[0];
    if (rows.some(p => p[1] === 'unauthorized')) throw new Error('Unlock the phone and tap Allow on the USB debugging prompt.');
    throw new Error('No phone found on USB. Connect it and turn on USB debugging.');
}

// The phone's SMS service has a slightly different call on each Android version, so a few are tried in turn.
// A call that is accepted returns an empty "no error" reply.
function callVariants(num, msg) {
    const P = shq('com.android.mms.service'), N = shq(num), M = shq(msg), Z = shq('null');
    return [
        `service call isms 5 i32 ${SUB_ID} s16 ${P} s16 ${Z} s16 ${N} s16 ${Z} s16 ${M} s16 ${Z} s16 ${Z} i32 0 i64 0`,   // Android 11 and newer
        `service call isms 5 i32 ${SUB_ID} s16 ${P} s16 ${N} s16 ${Z} s16 ${M} s16 ${Z} s16 ${Z} i32 0 i64 0`,
        `service call isms 7 i32 ${SUB_ID} s16 ${P} s16 ${N} s16 ${Z} s16 ${M} s16 ${Z} s16 ${Z}`,                       // Android 5 to 10
        `service call isms 7 i32 ${SUB_ID} s16 ${P} s16 ${Z} s16 ${N} s16 ${Z} s16 ${M} s16 ${Z} s16 ${Z} i32 0 i64 0`
    ];
}
const accepted = (out) => { const w = String(out).match(/\b[0-9a-f]{8}\b/gi) || []; return w.length === 1 && w[0] === '00000000'; };

async function sendAdb(num, msg) {
    const dev = await adbDevice();
    for (const cmd of callVariants(num, msg)) {
        let out = '';
        try { out = await adb(['-s', dev, 'shell', cmd]); } catch { continue; }
        if (accepted(out)) return;
    }
    throw new Error('The phone did not accept the message. Try SMS_SUB_ID=1 or SMS_METHOD=adb-compose.');
}

// Opens the messaging app with the text filled in, then taps Send. The phone must be unlocked.
async function sendCompose(num, msg) {
    if (!SEND_TAP) throw new Error('Set SMS_SEND_TAP to the "x y" position of the Send button.');
    const dev = await adbDevice();
    const sh = (c) => adb(['-s', dev, 'shell', c]);
    await sh('input keyevent 224');                                    // wake the screen
    await sh(`am start -a android.intent.action.SENDTO -d ${shq('sms:' + num)} --es sms_body ${shq(msg)} --ez exit_on_sent true`);
    await sleep(1800);
    await sh(`input tap ${SEND_TAP}`);
    await sleep(600);
}

// ==================== USB modem (AT commands) ====================
async function sendModem(num, msg) {
    let SerialPort;
    try { ({ SerialPort } = require('serialport')); } catch { throw new Error('Run: npm install serialport'); }
    if (!MODEM_PORT) throw new Error('Set SMS_PORT to the modem port (for example COM5).');
    const port = new SerialPort({ path: MODEM_PORT, baudRate: 115200, autoOpen: false });
    await new Promise((res, rej) => port.open(e => e ? rej(new Error('Could not open ' + MODEM_PORT)) : res()));
    let buf = '';
    port.on('data', d => { buf += d.toString(); });
    const at = async (cmd, expect, ms = 8000) => {
        buf = ''; port.write(cmd);
        const t = Date.now();
        while (Date.now() - t < ms) {
            if (buf.includes(expect)) return;
            if (/ERROR/.test(buf)) throw new Error('The modem refused the command.');
            await sleep(100);
        }
        throw new Error('The modem did not answer.');
    };
    try {
        await at('AT\r', 'OK');
        await at('AT+CMGF=1\r', 'OK');
        await at(`AT+CMGS="${num}"\r`, '>');
        await at(msg + '\x1A', '+CMGS', 30000);
    } finally { port.close(() => {}); }
}

// ==================== SMS ====================
let sending = false, lastSent = 0;
async function sendSms(msg) {
    if (!/^\+?\d{5,15}$/.test(SMS_TO)) throw new Error('No phone number is set on the server.');
    if (METHOD === 'modem') return sendModem(SMS_TO, msg);
    if (METHOD === 'adb-compose') return sendCompose(SMS_TO, msg);
    return sendAdb(SMS_TO, msg);
}
async function smsStatus() {
    if (!/^\+?\d{5,15}$/.test(SMS_TO)) return { ready: false, reason: 'No phone number is set' };
    if (METHOD === 'modem') return MODEM_PORT ? { ready: true } : { ready: false, reason: 'No modem port is set' };
    try { await adbDevice(); return { ready: true }; }
    catch (e) { return { ready: false, reason: e.message }; }
}

// ==================== WEB ====================
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2kb' }));

// theme.css and theme.js are shared with the main PARA-PO app: they are picked up from the project folder above this one
// (public/ or the root), or from this folder if you copy them here.
const findFile = (name) => [path.join(__dirname, name), path.join(__dirname, '..', 'public', name), path.join(__dirname, '..', name)].find(f => fs.existsSync(f));
const send = (name, type) => (req, res) => { const f = findFile(name); return f ? res.type(type).sendFile(f) : res.status(404).end(); };
app.get('/', send('rfid.html', 'html'));
app.get('/theme.css', send('theme.css', 'css'));
app.get('/theme.js', send('theme.js', 'js'));

app.get('/api/sms/status', async (req, res) => { res.set('Cache-Control', 'no-store'); res.json(await smsStatus()); });

app.post('/api/sms', async (req, res) => {
    const msg = clean(req.body && req.body.message) || 'RFID scanned';
    if (sending) return res.status(429).json({ error: 'A message is already being sent.' });
    if (Date.now() - lastSent < 2000) return res.status(429).json({ error: 'Please wait a moment before sending again.' });
    sending = true;
    try {
        await sendSms(msg);
        lastSent = Date.now();
        console.log('[sms] sent:', msg);
        res.json({ ok: true });
    } catch (e) {
        console.error('[sms]', e.message);
        res.status(502).json({ error: e.message });
    } finally { sending = false; }
});

// listens on this computer only: it controls your phone, so it should not be reachable from the network
app.listen(PORT, '127.0.0.1', () => console.log(`RFID page: http://localhost:${PORT}   (SMS method: ${METHOD})`));
