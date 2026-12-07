# Call Recordings Dashboard

A local web dashboard for Teams / phone calls recorded in **Analytics 365** (TollRing Voice AI):

- **Who called whom**: caller → callee, time, duration, call type (Teams 1:1, phone/PSTN, meeting), dialled/received, internal/external
- **Listen to recordings** in the browser (seek, 1×–2× speed, download as .wav)
- Charts: calls per day, most active people, KPIs (total calls, talk time, average length, inbound/outbound)
- Search by name / email / phone number; filter by type and direction
- Click a call to see participants and call info (call mode, status, retention, licence)

All times are shown in the Analytics 365 account's time zone (read from the API key; Eastern / New Jersey time for this account).

## Run it

```bash
npm install
npm start
```

Open http://localhost:3000.

## Settings (`.env`)

```
ANALYTICS365_BASE_URL=https://api.rx.us.analytics-365.com
ANALYTICS365_API_KEY=<Analytics 365 API token>
# ANALYTICS365_TIMEZONE=America/New_York   # optional override

PORT=3000
HOST=127.0.0.1            # only this PC; use 0.0.0.0 to share on your network
DASHBOARD_USER=admin
DASHBOARD_PASSWORD=       # set this if HOST is not 127.0.0.1
```

Without the two Analytics 365 values the dashboard runs on sample data.

## How it talks to Analytics 365

| Dashboard need | Analytics 365 endpoint |
|---|---|
| Call list (who called whom) | `GET /v1/CallDetail?startdate=yyyy-MM-dd HH:mm:ss&enddate=…&skip&take` |
| Recording audio | `GET /v1/Recording/{id}/download` (WAV) |

- Dates sent to the API are local account time in `yyyy-MM-dd HH:mm:ss` format.
- The API returns the whole WAV file (no byte ranges), so the server keeps up to ~400 MB of recently played audio in memory and serves byte ranges itself, so you can seek.
- The server only streams recordings that appeared in a call list it returned.
- The API key stays on the server and is never sent to the browser.

## Project layout

```
server.js            Express server: API + audio streaming
lib/analytics365.js  Analytics 365 connector (call list, recording download, mapping)
lib/tz.js            Time-zone helpers
lib/demo.js          Sample data (used when .env has no Analytics 365 settings)
public/              Dashboard UI (HTML/CSS/JS, no build step)
```
