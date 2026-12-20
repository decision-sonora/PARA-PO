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
