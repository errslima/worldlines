# The worldlines project

Live at <https://1f517.com/worldlines/>.

A worldline is the path a person takes through space and time. People add theirs (where and
when they were born, and every place they have lived since) anonymously. The site draws them
in a space-time cube: a map on the floor, with time running upward.

This README is the project's source of truth for requirements and decisions. Keep it current
when something changes.

## Status

| Area | State |
| --- | --- |
| Front page: world map with approved worldlines in a rotating space-time cube | Live |
| A worldline's own page (`line/<id>`), opened by clicking its line, zoomed to it alone | Live |
| Add page: birth stay, other stays, address search, live preview | Live |
| Anonymous submission: public ID and secret claim code (copy, download) | Live |
| Approved automatically; password-protected admin page to reject afterwards | Live |
| Edit or delete a worldline with its claim code (`/edit/`) | Live |
| Email the claim code to myself | Deferred |
| Link a worldline to an identity: Google login, or email and password | Deferred |

## Requirements

### Front page (`/`)

- A header reading **"The worldlines project"** top left, and an **"Add my worldline"**
  button top right that links to the add page.
- Apart from the header, only the map with its space-time cube: no other text (map labels and
  the required, compact map attribution aside) and no link back to the 1f517 projects index.
- **World map** (`static/assets/map.js`) showing all **approved** worldlines. It **automatically
  centres on the places where worldlines exist**, zooming out as they spread; with none it shows
  Europe and the Atlantic.
  - **The cube:** the map is the cube's floor, a square around all places with a 25% margin
    (at least 2.5 km). Time runs upward as altitude, from the earliest birth (bottom) to today
    (top), and the cube is as tall as it is wide. **The cube's edges are not drawn**: only the
    moving plane shows its extent.
  - **Lines:** each worldline follows the Path rules below (no footprint on the ground map). The
    future is faint and the past solid, and a marker shows where the person is at the
    sweeping "now".
  - **Colours:** a line's colour (`--line-1` … `--line-6`) follows its place among approved
    worldlines, oldest first (the API's `index`), so it stays the same on the line's own page and
    when others are added.
  - **Clicking a line** (its past or future stretch, marker or halo, within 8 px) opens that
    worldline's own page. The pointer turns into a hand over a line.
  - **The "now" plane is transparent except for country borders and coastlines,** drawn as
    light lines (`--map-plane-border`) at **half the worldlines' opacity**, at the plane's height,
    so each border on the plane sits right above the same border on the ground. A worldline's
    marker on the plane shows where that person was at that moment.
    - The geometry comes from the base map's loaded tiles (`querySourceFeatures`): `boundary`
      (country level, not maritime) and the outlines of `water` polygons of class `ocean`.
    - Each piece is clipped to its own tile (MapLibre's internal `_z/_x/_y` on query results)
      and to the floor square. This removes overlaps between tiles and the straight lines where
      tiles cut the ocean apart. It's reloaded as tiles arrive.
    - The draw order is: past lines, the plane's lines and outline, then the future lines and
      markers.
    - A rendered map image on the plane was tried first: thin lines on a transparent texture
      came out dark grey, from alpha filtering, so real lines replaced it.
  - **Year label:** the year the plane represents (from the earliest birth up to this year)
    rides along at the plane's south-west corner.
  - **Animation:** like the placeholder, the "now" plane sweeps from bottom to top
    every 14 s and the view rotates slowly. Rotation pauses for 8 s after the visitor drags,
    zooms or uses the keyboard. With `prefers-reduced-motion` there's no rotation and the plane
    stays at today.
  - **Camera:** pitched 55°. The zoom is the largest at which the cube's 8 corners, projected
    with deck.gl's viewport maths, fit the screen at every bearing; the camera is then lifted so
    the cube's middle (not its floor) is centred. Perspective makes a tall cube's top loom, so a
    formula from the floor size alone doesn't work.
  - **World-sized cubes:** MapLibre normally won't zoom out past one world height (worse when
    pitched), so `map.js` overrides that limit with `transformConstrain` (zoom −2 to 22) and draws
    a single world copy. Altitudes are scaled by `cos(latitude)` per point, because deck.gl's
    metres grow by 1/cos(latitude) in Mercator, and an unscaled cube spanning 60°S–70°N leans
    into a tower.
- **Map stack**, decided with the owner:
  - [MapLibre GL JS](https://maplibre.org/) 5 (open source) with OpenStreetMap-based vector tiles
    from [OpenFreeMap](https://openfreemap.org/) (free, no key; attribution required and shown).
    Self-hosted Protomaps is the fallback.
  - [deck.gl](https://deck.gl/) 9 (`MapboxOverlay`) draws the cube and the worldlines in 3D.
  - Plain OSM raster tiles (`tile.openstreetmap.org`) are ruled out: they can't be restyled and
    their usage policy is restrictive.
- **The map style is ours and customisable:** `mapStyle()` in `map.js` builds it from the
  `--map-*` colour tokens in `style.css` (land, water, green, road, border, label, building),
  with light and dark sets. Worldline colours are `--line-1` … `--line-6`, and the cube and plane
  the plane's outline uses `--plane`. To restyle, change the tokens; to show more or less map detail,
  edit the layer list in `mapStyle()`.

### A worldline's own page (`/line/<id>`)

- The same map, cube and animation as the front page (`line.html` loads `map.js`, which reads the
  ID from the path), showing **only that worldline**. Other lines are hidden.
- **Zoomed to that line:** the cube's floor fits just its places (with the usual 25% margin and
  2.5 km minimum), and time runs from its birth to today. A life in one city gets a street-level
  map.
- The header has the title and an **"All worldlines"** button back to the front page.
- Lines can't be clicked here.
- A worldline that isn't approved (rejected, deleted or a wrong ID) shows the empty default map
  with "This worldline is not on the map."
- The link is shareable: the public ID is not secret, and the page reveals nothing the front page
  doesn't.
- The add page's confirmation screen ("See your worldline"), the downloaded text file and the
  edit confirmation link to it.

### Add page (`/add/`)

1. **Birth stay first:** birth date, birth place, and **moved out** (when they left the birth
   place), or "Still living there".
2. **Other places:** any number of stays, each with an address or city, **from**, and
   **until**, or "Until now". Zero other places is valid.
3. **Dates:** every date is either just a **year** or an **exact date** ("Exact date" /
   "Year only" toggle per field). Years from 1880 up to today.
4. **Any order, overlaps allowed:** stays may be entered in any order and may overlap, so people
   can add holidays, studies abroad or second homes. The worldline works out where the line goes
   (see Path rules); the entry order never matters.
5. **Place field:** a text box where the visitor starts typing an address or city and picks a
   suggested real-world place. Only a chosen suggestion counts. **Address-level precision is the
   goal; city level is accepted too.** Regions and countries are not.
6. **Conveniences:** place 1 starts where the birth stay ended, and each added place starts
   where the previous one ended, until the visitor edits it. A place row the visitor never
   touched is ignored. Errors name the field, and the marks clear as the visitor fixes them.
7. **Preview:** a small cube next to the form draws the visitor's worldline live.
8. **Bots:** a hidden honeypot field (`website`) must stay empty.

### Path rules (where the line goes)

Implemented once in `static/assets/worldline.js` (`WorldlinePath.path`). The preview uses it,
and the map must use it too.

- Each stay covers a span. A year covers the whole year, an exact date covers that day,
  "until now" runs to today, and a stay with no end yet is a single moment.
- At any moment the person is at the stay that **started most recently** among those covering
  that moment. Ties go to the **shorter** stay, then to the one entered later.
  - A holiday inside a longer stay pulls the line away and back.
  - When two homes overlap ("until 2006" then "from 2006"), the line moves to the newer one as
    soon as it starts.
- Moments no stay covers are travel or unknown: the line runs straight from one stay to the
  next.
- Moving between stays at the same moment is drawn as a horizontal jump at that time.
- Output: stops `[years, place]` sorted by time, with years as fractions (`2006.5` is mid 2006).

### Anonymity and claim codes

- Submissions are anonymous: no name, email or account.
- The response gives a **public ID** (10 characters, Crockford base32, e.g. `2fqg6ahndk`) and a
  **secret claim code** (`wl-xxxx-xxxx-xxxx-xxxx-xxxx`, 100 random bits).
- The code is shown once, with exactly two options for now: **Copy** and **Download as text
  file**. The page warns before leaving if neither was used.
- Only the SHA-256 of the code is stored. A lost code cannot be recovered.
- **Editing** (`/edit/`, linked as "Edit my worldline" in the front-page header and from the
  claim code on the add page's confirmation screen):
  - The visitor enters their claim code. It is forgiving of pasted spaces, capitals, a missing
    `wl-` and the look-alikes o/i/l.
  - The add form opens filled in with their worldline and says whether it is on the map,
    waiting for review (only worldlines from before auto-approval) or not approved.
  - **Save changes** replaces the worldline, keeping its public ID and code. **An edit is
    approved automatically**, unless the owner had rejected the worldline: then it stays
    rejected, so editing can't undo a rejection.
  - **Delete my worldline** (after a confirmation) removes it permanently.
  - The edit page is `add.html` served at `edit/`; `add.js` switches to edit mode on that path.
  - Claim-code endpoints are POST-only, so codes never appear in URLs or logs.
- **Deferred:**
  - "Email it to myself" (needs an email provider).
  - Claiming: link a worldline to an identity by logging in with **Google** or creating an
    account with **email and password**, then entering the claim code.

### Moderation

- **New worldlines are approved automatically** and appear on the map at once; so are edits
  (see Editing). The owner reviews afterwards and can reject any of them. Only `approved` ones
  are public (`GET /api/worldlines`). `reviewed_at` stays empty until the owner changes a status.
- `pending` remains for worldlines submitted before auto-approval (2026-12-01) and for "Back to
  pending" in the admin page.
- `/admin/` is a password-only login for the owner, who sets the password themselves:
  `./deploy/set-admin-password.sh` prompts on the VPS and stores a scrypt hash in
  `/etc/worldlines/worldlines.env`. No password or hash is in the repo.
- The admin page has Pending, Approved and Rejected tabs. Each card shows the birth date and
  every stay with dates and an OpenStreetMap link. Edited worldlines show "Edited <time>".
  Actions: Approve, Reject, Back to pending.
- Sessions last 8 hours (in memory, so a restart logs out). There are 5 failed logins per IP
  per 15 minutes.

### Limits

- Submissions: 5 per IP per hour, 300 per day in total.
- Wrong claim codes: 10 per IP per 15 minutes (then that IP is locked out of all claim-code
  actions until the window passes), and 300 per hour in total.
- Place search: 60 per IP per minute, and at most 5 upstream Photon calls per second.
- Request body: 64 KB. At most 100 other places.

## Constraints and conventions

- **Same-origin only:** the app's CSP is `default-src 'none'; script-src 'self'; style-src 'self';
  img-src 'self' data:; connect-src 'self'`. No CDNs, inline scripts or inline styles.
  - Libraries are vendored in `static/assets/vendor/`, which lists versions and checksums.
  - Photon is proxied through the server, so browsers only talk to 1f517.com.
  - **The one exception is the map tiles:** the front page and MapLibre's worker script
    (`MAP_CSP` in `server.py`) may also connect to `https://tiles.openfreemap.org`. A worker is
    governed by its own script's CSP, so the worker file needs `MAP_CSP` as well.
  - MapLibre's CSP build is used, so there are no `blob:` workers.
- **Prefix-agnostic:** Caddy strips `/worldlines`, so the app runs at `/`. All links, fetches
  and redirects are **relative** (`add/`, `../api/`). Only the admin cookie path uses
  `WORLDLINES_BASE_PATH`.
- **No build step:** plain HTML, CSS and vanilla JS in `static/`, served by the app.
  `cube.js` (canvas drawing) has no dependencies.
- **Style:** system font, colour tokens on `:root` with a dark-mode override, phone-friendly
  (no horizontal scroll at 390 px), accessible (labels, combobox/listbox roles, keyboard
  support, focus rings).
- **Public repository likely:** never commit secrets, data or the database.
- **Privacy precision:** the owner chose address-level precision. It is stored as entered and
  shown in the admin view. How precise the public map should be has not been discussed.

## Data

SQLite table `worldlines` (`store.py`): `id`, `claim_hash`, `status`
(`pending`/`approved`/`rejected`), `birth` (JSON), `chapters` (JSON), `created_at`,
`reviewed_at`, `updated_at` (last edit; added on startup to older databases). Stays are stored as entered, with chapters sorted by start, and the path is
derived on the client.

```json
{
  "birth": {
    "date": "1988-04-12",
    "until": "2006",
    "place": {"label": "Porto, Portugal", "lat": 41.15, "lon": -8.61, "precision": "city", "osm": "R3372453"}
  },
  "chapters": [
    {"from": "2006", "to": null, "place": {"label": "Oranienstraße 25, 10999 Berlin, Germany", "lat": 52.5, "lon": 13.42, "precision": "address", "osm": "N867751965"}},
    {"from": "2010-07-01", "to": "2010-07-14", "place": {"label": "Praia da Rocha, Portimão, Portugal", "lat": 37.12, "lon": -8.54, "precision": "address", "osm": null}}
  ]
}
```

`until`/`to` of `null` means "until now". `osm` is the OpenStreetMap object (`N`ode, `W`ay or
`R`elation plus its id) when known.

## API

| Method | Path | |
| --- | --- | --- |
| GET | `api/places?q=…&lang=en` | Up to 6 address/city suggestions `{label, lat, lon, precision, osm}` (min. 3 characters) |
| POST | `api/worldlines` | Submit `{birth, chapters, website}`; returns `201 {id, claim_code, status: "approved"}`. Needs a same-origin `Origin` header. |
| GET | `api/worldlines` | Approved worldlines `[{id, index, birth, chapters}]`, newest first. `index` is the line's place among approved worldlines, oldest first (its colour). |
| GET | `api/worldlines/{id}` | One approved worldline `{id, index, birth, chapters}`; 404 otherwise |
| POST | `api/claim` | `{code}` → that worldline `{id, status, birth, chapters, created_at, updated_at}`; 404 for a wrong code, 429 when locked out |
| POST | `api/claim/save` | `{code, birth, chapters, website}` → replaces it; returns `{id, status}` (`approved`, or `rejected` if it was) |
| POST | `api/claim/delete` | `{code}` → deletes it |
| GET | `api/health` | Liveness |
| POST | `admin/api/login`, `admin/api/logout` | Admin session cookie |
| GET | `admin/api/worldlines?status=pending` | `{items, counts}` (admin) |
| POST | `admin/api/worldlines/{id}` | `{status}`: approve, reject or reset (admin) |

## Code map

- `server.py`: app factory (`create_app`), pages, place search, submissions, rate limits,
  security headers.
- `worldline.py`: server-side validation (`clean`).
- `places.py`: [Photon](https://photon.komoot.io/) client (komoot's open-source geocoder over
  OpenStreetMap data). It filters to address/city results, builds labels and caches for 24 h.
  The public instance is fair use with no guarantee: self-host Photon or use a paid hosted
  option if traffic grows. Nominatim's public instance forbids autocomplete.
- `store.py`: SQLite storage. `admin.py`: login and moderation routes.
- `static/index.html`, `line.html` (a worldline's own page), `add.html`, `admin.html`,
  `admin-login.html`: the pages.
- `static/assets/`:
  - `map.js`: map, cube and animation for the front page and a worldline's own page
  - `cube.js`: `WorldlineCube(canvas, lines)`, the canvas cube used for the add-page preview
  - `worldline.js`: path rules
  - `add.js`, `admin.js`, `admin-login.js`, `style.css`
  - `vendor/`: MapLibre and deck.gl
- `tests/test_app.py`: API, validation, moderation and CSP tests.
- `tests/test_browser.py`: Playwright tests (software WebGL) for the path rules and the full
  flow: add, admin listing, the map picking up the worldline, clicking it to open its own page,
  editing and deleting. Tiles are blocked, so it runs offline.
- `deploy/`: systemd unit, deploy script, admin-password script, pinned `requirements.txt`.

## Development

    uv sync
    uv run playwright install chromium-headless-shell   # once, for tests/test_browser.py
    uv run pytest
    uv run python server.py                              # http://127.0.0.1:8777/

Place search calls the real Photon when you run locally. Tests use a fake. To try the admin
page locally, set `WORLDLINES_ADMIN_PASSWORD_HASH` to the output of
`uv run python -c 'from admin import password_hash; print(password_hash("…"))'`.

## Deployment

    ./deploy/deploy.sh                 # rsync to the VPS, install, restart, health check
    ./deploy/set-admin-password.sh     # set or change the admin password (interactive)

- **VPS:** `ubuntu@54.37.204.161`, SSH key `~/.ssh/qoc_vps_ed25519`. Code in `/srv/worldlines`,
  venv in `/srv/worldlines/.venv`.
- **Service:** systemd `worldlines` on `127.0.0.1:8777`, running as a dynamic user. Database at
  `/var/lib/worldlines/worldlines.sqlite3`, secrets in `/etc/worldlines/worldlines.env`.
- **Dependencies:** after changing them, regenerate the requirements with
  `uv export --no-dev --no-hashes --no-emit-project --format requirements-txt -o deploy/requirements.txt`.
- **Caddy:** the route lives in the **1f517 repo's** `deploy/Caddyfile` (`handle_path /worldlines/*`
  → `reverse_proxy 127.0.0.1:8777` with `header_up X-Worldlines-Client-IP {remote_host}`, plus a
  `/worldlines` → `/worldlines/` redirect).
- **Shared Caddyfile:** the VPS hosts other 1f517 projects behind the same Caddyfile, and the
  Quorum deploy (`deploy.sh prod` in the 1f517 repo) copies that repo's Caddyfile over
  `/etc/caddy/Caddyfile`. So routing changes must be committed **and pushed** there, or they
  will be lost. Back up `/etc/caddy/Caddyfile` and run `caddy validate` before reloading.
