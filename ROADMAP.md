# PARA-PO: what is added, and what to add next

## Added in this round (all in `index.html`, no server changes)
- **Passenger voice.** A mic button in the assistant: tap it, speak, and the question is sent. The speaker button reads answers aloud. The EN / TL switch sets the voice language (English-Philippines or Filipino). Bisaya, Chavacano and Tausug are not supported by the browser's speech engine, so Tagalog is the closest choice for now.
- **Arrival estimates.** Each jeepney card shows "Arrives in about N min (estimate)", worked out from distance and the jeepney's recent speed.
- **Arrival alert.** When a jeepney enters the 350 m geofence you get vibration, a two-tone beep and (if allowed) a phone notification, once per approach.

## Add next (best value first)
1. **Server-side ETA** using each route's real road path and speed history, so the ETA follows the route instead of a straight line. (`server.js`)
2. **Crowding forecast.** Log full/open counts by hour and route, then tell passengers "usually full at 7:30 am". (`server.js` + AI prompt)
3. **AI checks for crowd reports.** Have the model flag duplicates, spam and wrong locations before a report goes live. (`server.js`, reports)
4. **Smart trip planning.** Transfers, "cheapest", "fewest transfers", "avoid the flooded road", explained in plain words. (`server.js` planner + AI)
5. **Share my trip.** A link that lets family follow your jeepney. (`server.js` + new page)
6. **Saved places** (Home, School) with one-tap "where's my jeepney". (`index.html`, localStorage)
7. **Admin daily summary written by the AI**: peak hours, busiest routes, offline times, false reports. (`admin.html` + `server.js`)
8. **Driver safety coach.** Spoken alerts such as "passenger waiting 200 m ahead". (`driver-voice.js`)
9. **Photo questions.** Send a photo of a jeepney sign or landmark to the assistant. (`index.html` + `server.js`, needs a vision model)
10. **Interface in Tagalog, Bisaya and Chavacano**, not just voice.
11. **Offline mode.** Cache routes and fares so the app opens with weak signal (service worker).
12. **Fare calculator with discount ID**, rating and feedback after a ride, lost and found, larger-text and high-contrast mode.
