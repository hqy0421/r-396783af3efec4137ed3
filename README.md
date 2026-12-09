# StreamFirst

StreamFirst runs a loopback dispatch desk for two sample field editions. A local HTTP server sends HTML over several writes. The browser reads the real response stream, inserts complete articles as they form and enables reading when the article enters the viewport. The desk records receive ranges, article arrival, viewport intersection, Resource Timing and actual reading requests.

## Windows setup

Use Node.js 22.13 or later. The browser probe uses a local Chromium installation and defaults to Google Chrome or Microsoft Edge at their usual Program Files locations.

```powershell
npm ci
npm start
```

Open http://127.0.0.1:4077 in Chrome or Edge. Choose **Tidal crossing** and **Narrow crossing**, then select **Receive edition**. Open the first visible column as later bytes arrive. Use **Reveal column** for an article below the reading window. When all required columns have entered the window and the dispatch is sealed, **Read collected edition** opens the materialized volume. **Short dispatch** leaves a required column available as a digest. **Interrupted crossing** closes the response partway through a card and shows the remaining columns as digests.

Expand **Delivery measurements** to see milestones, the browser timeline and sender byte accounting. **Save delivery receipt** downloads JSON for the run. To compare, receive the same edition in two profiles, then choose **Compare two deliveries**. Use **Reading history** to review or clear visits for the selected edition.

```powershell
npm test
npm run build
npm run test:browser
```

The unit and HTTP tests use Node's test runner. The Chromium test runs the delivered desk against an ephemeral loopback server, clicks the reading controls and captures the app's saved receipts. Set `STREAMFIRST_CHROMIUM` to the path to another local Chromium binary if needed. Set `STREAMFIRST_EVIDENCE` to a file path to save the evidence elsewhere. The default is `.browser-run/evidence.json`. Build output runs with `node .build/transport/main.js`, serves its own assets and includes a deterministic manifest of runtime files and sample plans.

## Entrypoints

- `transport/main.js` listens on `127.0.0.1`. Set `PORT` to change the default.
- `POST /api/runs?edition=tidal&profile=narrow` reserves a single-use dispatch and returns the catalogue, stream URL and write journal URL.
- `GET /api/stream/<id>` sends framed HTML. `GET /api/journal/<id>` returns the local sender's offsets and outcome.
- `GET /api/read?edition=tidal&tier=digest&column=pier` returns the materialized reading. The desk chooses the route from the current dispatch, exposure and visit history. Add `tier=pair&pair=<id>&detail=full|digest` to open a declared column pair together: the pair only reaches full detail when both columns have entered the window, so a single complete column can never stand in for the pair. If the dispatch ends first, the same pair route returns a digest of both members rather than one column's full text.
- `desk/app.js` starts the browser application. `desk/session.js` owns each delivery, `intake/receiver.js` reads it, and `reading/navigation.js` selects the next reading route.

A resource entry measures the network request and IntersectionObserver measures geometry in the page. The sender and browser use separate clocks. Match their byte ranges to reconcile writes with reads. Chromium controls how writes combine into reads, so live timings and per-read byte counts may vary between runs.
