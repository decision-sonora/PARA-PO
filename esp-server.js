const express = require('express');
const http = require('http');
const { SerialPort } = require('serialport');
const { ReadlineParser } = require('@serialport/parser-readline');
const socketIo = require('socket.io');
const path = require('path');
const { execFile } = require('child_process');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

app.use(express.static(__dirname));
app.use(express.json()); // Required for SMS JSON data

// Serve the HTML file
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// --- SERIAL PORT SETUP ---
// ⚠️ CHANGE 'COM3' TO YOUR ESP32'S ACTUAL PORT (e.g., COM4, COM5)!
const port = new SerialPort({ path: process.env.SERIAL_PORT || 'COM3', baudRate: 115200 });

port.on('error', (err) => {
    console.log("\n⚠️ SERIAL PORT ERROR:", err.message);
    console.log("The website will still run, but no ESP32 data will be received.");
    console.log("Make sure the Arduino IDE Serial Monitor is CLOSED!\n");
});

const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));

parser.on('data', (data) => {
    const line = data.trim();
    console.log("ESP32 Says: ", line);

    if (line.startsWith("SCAN:")) {
        io.emit('scan', line.replace("SCAN:", ""));
    } 
    else if (line.startsWith("BOARD:")) {
        const parts = line.replace("BOARD:", "").split(",");
        if (parts.length >= 3) {
            io.emit('board', { uid: parts[0], lat: parseFloat(parts[1]), lon: parseFloat(parts[2]) });
        }
    } 
    else if (line.startsWith("DEPART:")) {
        const parts = line.replace("DEPART:", "").split(",");
        if (parts.length >= 5) {
            io.emit('depart', { uid: parts[0], lat: parseFloat(parts[1]), lon: parseFloat(parts[2]), dist: parts[3], fare: parts[4] });
        }
    }
});

// ==========================================
// SMS ADB BRIDGE
// ==========================================
// Set ADB_PATH in the environment if adb is not on your PATH.
const ADB = process.env.ADB_PATH || 'adb';
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

app.post('/send-sms', (req, res) => {
    const phoneNumber = String(req.body.phone || '').replace(/[\s-]/g, '');
    const lat = Number(req.body.lat), lon = Number(req.body.lon);
    // Validate: these values end up in a shell command on the phone.
    if (!/^\+?\d{5,15}$/.test(phoneNumber) || !isFinite(lat) || !isFinite(lon)) {
        return res.status(400).json({ status: 'error', message: 'Invalid phone number or coordinates.' });
    }
    const message = `PARA-PO Location: ${lat}, ${lon}\nMap: https://maps.google.com/?q=${lat},${lon}`;
    const shellCmd = `am start -a android.intent.action.SENDTO -d ${shq('sms:' + phoneNumber)} --es sms_body ${shq(message)} --ez exit_on_sent true`;

    console.log("Triggering SMS to " + phoneNumber + "...");

    // execFile (no local shell) so nothing in the request can be run on this computer
    execFile(ADB, ['shell', shellCmd], { timeout: 15000, windowsHide: true }, (error) => {
        if (error) {
            console.error("ADB Error: ", error.message);
            return res.status(500).json({ status: 'error', message: 'Phone not connected via USB, or adb was not found (set ADB_PATH).' });
        }
        // Wait for the SMS app to open, then press Send (KeyEvent 66 = Enter)
        setTimeout(() => {
            execFile(ADB, ['shell', 'input', 'keyevent', '66'], { timeout: 8000, windowsHide: true }, (err) => {
                if (!err) {
                    console.log("SMS Sent successfully!");
                    res.json({ status: 'success' });
                } else {
                    console.error("Failed to press send: ", err.message);
                    res.status(500).json({ status: 'error', message: 'Failed to press send. Is your phone unlocked?' });
                }
            });
        }, 1500);
    });
});

// ==========================================
// REALISTIC GPS SIMULATION LOOP
// ==========================================
const TARGET_LAT = 6.927310;
const TARGET_LON = 122.058893;

function generateRealisticGPS() {
    // Pick a random distance between 3 and 12 meters
    const distance = Math.random() * 9 + 3; 
    
    // Pick a random direction (angle) from 0 to 360 degrees
    const angle = Math.random() * Math.PI * 2;

    // Convert meters to GPS degrees
    const latOffset = (distance * Math.cos(angle)) / 111320;
    const lonOffset = (distance * Math.sin(angle)) / (111320 * Math.cos(TARGET_LAT * Math.PI / 180));

    // Add tiny random "noise" so the decimals look like real GPS readings
    const noiseLat = (Math.random() - 0.5) * 0.000004;
    const noiseLon = (Math.random() - 0.5) * 0.000004;

    return {
        lat: TARGET_LAT + latOffset + noiseLat,
        lon: TARGET_LON + lonOffset + noiseLon
    };
}

function simulationLoop() {
    const coords = generateRealisticGPS();
    
    // Send to website
    io.emit('live_location', { lat: coords.lat, lon: coords.lon });
    
    // Wait a random time between 1 and 3 seconds before the next ping
    const nextInterval = Math.floor(Math.random() * 2000) + 1000;
    setTimeout(simulationLoop, nextInterval);
}

// Start the simulation
simulationLoop();

// ==========================================
// START SERVER
// ==========================================
const PORT = Number(process.env.PORT) || 8080;
server.listen(PORT, () => {
    console.log("=========================================");
    console.log("Website running at http://127.0.0.1:" + PORT);
    console.log("=========================================");
});
