# PARA-PO RFID

A small page that sends an SMS through an Android phone connected to this computer by USB.
It runs on your laptop only. Do not deploy it to Render: it needs the phone cable.

It shares `theme.css` and `theme.js` with the main app, so keep this folder inside the PARA-PO repo.

## Run

1. On the phone: Settings > Developer options > turn on USB debugging. Connect the cable and tap Allow.
2. Install Android platform-tools and check that `adb devices` lists the phone.
3. In this folder:

       npm install
       copy .env.example .env      (Windows)   or   cp .env.example .env
       npm start

4. Put the receiving number in `.env` (`SMS_TO`), then open http://localhost:3000

## If the message is not sent

- Set `SMS_SUB_ID=1` (or `2`) in `.env`. This is the SIM id, and 1 or 2 is common on dual-SIM phones.
- Or set `SMS_METHOD=adb-compose` and `SMS_SEND_TAP="x y"` (the Send button position; turn on
  Pointer location in Developer options to read it). The phone must be unlocked.
- USB modem or dongle: `SMS_METHOD=modem`, `SMS_PORT=COM5`, then `npm install serialport`.

The line under the Scan button shows the exact error.

## Main app: new in this version

- **Estimated positions** (`estimate.js`): if a jeepney's updates stop, passengers see it keep moving along its last heading and
  speed (slowing down over about 2.5 minutes), with a dashed "ESTIMATE" label. It snaps back when a real update arrives. The
  server keeps a silent jeepney for 150 s (`STALE_JEEPNEY_MS`) before removing it.
- **AI memory**: each browser has a random chat id. The server keeps recent messages plus short notes about older ones (RAM only,
  6 hours, max 1000 chats). Optional Render settings: `GROQ_SUMMARY_MODEL` (a smaller model for the notes) and `HISTORY_SECRET`
  (any long random text, so chats survive a server restart).
- **Voice** (`voice-nlu.js`, `driver-voice.js`): English, Tagalog, Bisaya, Chavacano and Tausug words, matched by sound. To teach it
  a new word, add it to the `LEX` lists at the top of `voice-nlu.js`.
