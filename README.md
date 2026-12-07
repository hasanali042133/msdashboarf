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

## Deploy on Vercel

The app deploys to Vercel with zero configuration (`server.js` exports the Express app; `public/` is served by Vercel's CDN).

1. On https://vercel.com/new, import this GitHub repository. Framework preset: **Other / Express**. Leave build settings empty.
2. Under **Environment Variables**, add:

   | Name | Value |
   |---|---|
   | `ANALYTICS365_BASE_URL` | `https://api.rx.us.analytics-365.com` |
   | `ANALYTICS365_API_KEY` | your Analytics 365 API key |
   | `ANALYTICS365_TIMEZONE` | `America/New_York` |
   | `DASHBOARD_USER` | login name, e.g. `admin` |
   | `DASHBOARD_PASSWORD` | a strong password (**required**) |

3. Deploy. Every push to `main` redeploys automatically.

Without `DASHBOARD_PASSWORD` the deployed API stays locked (HTTP 503), so call recordings are never public. The browser asks for the login when the page first loads data.

Responses are streamed in chunks, so long recordings and big call lists are not affected by Vercel's 4.5 MB response limit.

## How it talks to Analytics 365

| Dashboard need | Analytics 365 endpoint |
|---|---|
| Call list (who called whom) | `GET /v1/CallDetail?startdate=yyyy-MM-dd HH:mm:ss&enddate=…&skip&take` |
| Recording audio | `GET /v1/Recording/{id}/download` (WAV, usually inside a ZIP that the server unpacks) |

- Dates sent to the API are local account time in `yyyy-MM-dd HH:mm:ss` format.
- The API returns the whole file (no byte ranges), so the server keeps up to ~200 MB of recently played audio in memory and serves byte ranges itself, so you can seek.
- The API key stays on the server and is never sent to the browser.

## Project layout

```
server.js            Express server: API + audio streaming
lib/analytics365.js  Analytics 365 connector (call list, recording download, mapping)
lib/tz.js            Time-zone helpers
lib/zip.js           Small ZIP reader for recording downloads
lib/demo.js          Sample data (used when .env has no Analytics 365 settings)
public/              Dashboard UI (HTML/CSS/JS, no build step)
```
