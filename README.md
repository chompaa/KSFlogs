# KSFlogs

A Warcraft Logs–style report site for Counter-Strike: Source surf replays (`.rec`) from KSF servers.
Open `site/index.html` (or host the `site/` folder anywhere static) and drop a replay on it.

## What it does
- **Tables** – Summary, Speed Gained / Spent / Lost (kinetic-energy budget), Strafes, Ramps & Boarding, Strafe Angles, Losses, Resources, Inputs.
- **Timelines** – WCL “Casts → Timeline” view of every key (W A S D, crouch, jump, +left/+right, M1/M2, use, walk, reload), mouse yaw/pitch, checkpoints/stages, strafes, ramp contact, desyncs and losses.
- **Replay** – 3D viewer (first person / chase / orbit / top down) synced to the timeline; drop the map `.bsp` or map `.zip` for real geometry, otherwise touched ramp surfaces are reconstructed.
- **Rankings** – WCL-coloured parses: run time vs the map leaderboard, splits vs record replays of the same map, skill metrics vs similar maps.
- **Compare** – second log, time-delta along the route, ghost in the replay.

## Physics model (`site/engine.js`)
Every tick is re-simulated with CS:S `CGameMovement` (half gravity → `AirAccelerate` with sv_airaccelerate 150 / 30 u/s cap → `ClipVelocity` → half gravity → per-axis `sv_maxvelocity`).
Free-air ticks reproduce exactly using the view angles of tick *n* and the movement keys of tick *n−1*. Ramp normals are recovered from the clipped component each tick.
Velocity-cap effects, ramp boarding and ramp riding are booked as energy “spent”, not lost; only energy beyond a clean ≤8° board counts as a slam.

## `.rec` format (reverse-engineered)
| Version | Header | Events | Frame |
|---|---|---|---|
| 3 | 184 bytes (version, ?, frameCount, eventCount, …, m_yaw @24, m_pitch @28, sensitivity @32) | 524 bytes each: tick, type, index, …, name @268 | 72 bytes: buttons, origin xyz, angles pyr, velocity xyz, flags, tick, tick2, forwardmove, sidemove, seq, ?, ? |
| 2 | 16 bytes | 524 bytes each | 40 bytes: buttons, origin xyz, angles pyr, velocity xyz |

Event types: 3 = left start zone (index = stage on staged maps), 2 = entered start zone / index 99 = finish, 1 = checkpoint (linear maps).

## Data
- `site/maps.js` – all 960 KSF CS:S maps (type, tier, checkpoints, maxvel, completions, WR) from ksf.surf.
- `data/*.txt` → `site/refdata_raw.js` – summaries of 693 record replays on 97 maps plus top-20 leaderboard times (`node tools/build-refdata.js`).
- `samples/` – the bundled demo replay (`node tools/build-sample.js` regenerates `site/sample.js`).

## Tools
- `node tools/analyze.js samples/replay_css_3737_0_712551_1797295436.rec` – command-line summary.

## Hosting
`site/` deploys to GitHub Pages on every push to `main` (`.github/workflows/pages.yml`).
Hosted replays live in `site/replays/` and are listed in `site/replays/index.json`; a report can be shared as `https://<site>/?rec=<file>.rec`.

## Pages

- **Home** (`#home`): search, upload, latest logs, recent world records, top players, most-logged maps.
- **Report** (`#tables-summary` etc.): Tables, Timelines and Events all follow the selected tab (Summary, Speed Gained, Strafes, Ramps…).
- **Map rankings** (`#map/<map>`): best log per player with time and skill parses, best splits, sum of best.
- **Player on a map** (`#map/<map>/<playerID>`): that player's splits and parses on the map. ✖ goes back to the map rankings.
- **Player profile** (`#player/<playerID>`): best parse per map, grouped by tier, filterable by linear/staged and tier.
- **Rankings** (`#players`) and **Maps** (`#maps`, `#maps/t3`).

Parses are always computed live against every log the site knows about, so they shift as logs are added. The comparison counts appear when you hover a parse, never in the page text.

## Tests

`python3 tests/clickall.py` clicks through every view × tab combination, page, link, menu and filter in headless Chromium and fails on any page error.

## Storing uploads permanently (KSFlogs API)

GitHub Pages only serves static files, so uploaded replays are stored by a small API in `worker/`: a Cloudflare Worker with R2 (replay files) and D1 (log index). Cloudflare's free tier covers about 10 GB of replays.

1. Run `bash worker/setup.sh` once. It logs in to Cloudflare, creates the bucket and database, sets a random admin key, deploys, and writes the API address into `site/config.js`.
2. Commit and push `site/config.js` and `worker/wrangler.toml`.

After that:
- **Upload logs** on the site takes many `.rec` files at once, whole folders, or `.zip` files. Each one is analysed in the browser and stored on the API.
- Uploads made with the admin key are **verified**. Everyone else's are stored as **unverified**: they show on the player's profile but stay out of rankings and parse comparisons, because a `.rec` can be edited.
- Large imports, such as the KSF replay dump, go faster from the command line and can resume after a stop:
  `KSF_API=<api address> KSF_ADMIN_TOKEN=<admin key> node tools/bulk-upload.js /path/to/recs`
- With `api` empty in `site/config.js`, uploads stay in the uploader's browser (IndexedDB).
- The API's routes are listed at the top of `worker/src/index.js`. `node tests/worker_test.mjs` runs its routes, auth
  and limits against in-memory stand-ins for R2, D1 and the rate limiters (Node 22+, no Cloudflare account needed).

Player names and Steam IDs come from `data/players.csv` and map IDs from `data/maps-by-id.csv`, built into `site/ids.js` by `node tools/build-ids.js`.
