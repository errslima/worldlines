# The worldlines project

Live at <https://1f517.com/worldlines/>.

A worldline is the path a person takes through space and time. People add theirs (where and
when they were born, and every place they have lived since) anonymously. The site draws them
in space and time, with time running upward, and a see-through map of the world rising through
them as the present.

This README is the project's source of truth for requirements and decisions. Keep it current
when something changes.

## Status

| Area | State |
| --- | --- |
| Front page: approved worldlines in space and time, cut by a rising Equal Earth world map with glowing hotspots | Live |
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
- Apart from the header, only the map, the year and the **"Keep the map still"** toggle: no other
  text (the compact attribution aside) and no link back to the 1f517 projects index.
- **The map** (`static/assets/map.js`) shows all **approved** worldlines in space and time. It
  **automatically centres on the places where worldlines exist**, zooming out as they spread;
  with none it shows Europe and the Atlantic.
  - **No ground map.** The only map is the **"now" plane**: the whole world in the **Equal Earth
    projection**, with muted fills (ocean `--plane-ocean`, land `--plane-land`), muted country
    borders (`--plane-border`) and coastlines (`--plane-coast`), and no labels. The colours are
    deliberately quiet so the worldlines stand out. The fills are partly see-through (ocean
    alpha 150, land 180), so the past shows, dimmed, below the plane; the future is above it.
  - **Time** runs upward as altitude, from the earliest birth to today. The full span is as tall
    as the area the view fits is wide (a square around all places with a 25% margin, at least
    2.5 km). This invisible box is only used to frame the view; nothing draws it.
  - **The plane moves by default:** the camera stays put and the plane rises through the lines,
    from the earliest birth to today (growing as it nears the camera). **"Keep the map still"**
    (a toggle bottom left, remembered per browser in `localStorage`) holds the plane at mid-height
    and slides the worldlines down through it instead. Switching eases over a quarter of a second.
  - **Lines:** each worldline follows the Path rules below, as straight segments between projected
    places. The past is solid (alpha 235) and the future faint (alpha 80).
  - **The present glows** where each line meets the plane, as a **hotspot**: the line within
    1 year either side of the present is drawn brighter and wider with a soft glow, and a marker
    lies on the plane with a slowly breathing halo. In dark mode the hotspot is lighter than the
    line and the halo is a soft disc; on the light page it is deeper and the halo is a ring.
  - **Colours:** a line's colour (`--line-1` … `--line-6`) follows its place among approved
    worldlines, oldest first (the API's `index`), so it stays the same on the line's own page and
    when others are added.
  - **Clicking a line** (its past or future stretch, hotspot, marker or halo, within 8 px) opens
    that worldline's own page. The pointer turns into a hand over a line. A click is a pointer
    down and up within 5 px and 500 ms, picked with `deck.pickObject`: deck.gl's own `onClick`
    never fired in this setup, although picking at the same point works.
  - **Year label:** the year of the present, large, top left of the map.
  - **Animation:** the plane sweeps from the earliest birth to today in 14 s, holds at today for
    3 s (every line has sunk in and only the hotspots show where everyone lives now), then fades
    out and back in at the start. The view rotates slowly; rotation pauses for 8 s after the
    visitor drags, zooms or uses the keyboard. With `prefers-reduced-motion` there's no rotation
    or breathing and the present stays at today.
  - **Camera and controls:** deck.gl's `OrbitView` around the vertical axis, looking down 35° from
    the horizon (55° from straight down). Dragging orbits, Shift-drag or right-drag pans, and
    scrolling zooms; it can't tilt below 5°. The zoom is the largest at which the box's 8 corners
    fit the screen at every bearing, with the box's middle centred.
  - **Coordinates:** Equal Earth x and y in km (on a sphere of 6,371 km), relative to the centre of
    the box's floor, so precision holds at street level; altitude in the same km. The projection
    is `project()` in `map.js`.
  - **The world on the plane** is `static/assets/world.json`, built by `scripts/build-world.py`
    from [Natural Earth](https://www.naturalearthdata.com/) 1:50m (public domain) via
    `world-atlas` 2.0.2's `countries-50m.json`, rounded to 0.01° (about 1 MB, 340 KB compressed).
    - `land`: land polygons. world-atlas stitches polygons across the antimeridian and
      Antarctica around the South Pole, which a flat map can't fill, so the build cuts them at
      ±180° (closing Antarctica along the pole). Their outlines are drawn as the coastlines.
    - `borders`: edges shared by two countries, without Natural Earth's artificial edges (along
      and across the antimeridian, and near the poles).
    - The ocean is the projection's outline (the ±180° meridians, with the poles as lines).
    - It's projected once. The plane layers' `modelMatrix` moves the world under the box and lifts
      it to the plane's height, so its points aren't rebuilt every frame. The plane neither writes
      nor tests depth: drawn after the past and before the future, it dims the one and never
      hides the other or the hotspots.
  - **History:** the first map was an OpenFreeMap ground map (MapLibre, Web Mercator) with the
    plane's borders taken from its tiles. On 2026-12-01 the owner dropped the ground map, then
    asked for filled countries with muted borders for readability and the Equal Earth
    projection, which MapLibre can't do; deck.gl now draws everything on its own.
- **Map stack:** [deck.gl](https://deck.gl/) 9 only (`Deck` with an `OrbitView`), vendored. No
  tiles or other map service.
- **Styling:** colours come from tokens in `style.css` with light and dark sets: worldlines
  `--line-1` … `--line-6`, the plane `--plane-ocean`, `--plane-land`, `--plane-border` and
  `--plane-coast`, the background `--bg`.

### A worldline's own page (`/line/<id>`)

- The same plane, animation and toggle as the front page (`line.html` loads `map.js`, which reads
  the ID from the path), showing **only that worldline**. Other lines are hidden.
- **Zoomed to that line:** the view fits just its places (with the usual 25% margin and
  2.5 km minimum), and time runs from its birth to today.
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
- `/admin/` is a password-only login for the owner, who sets the password themselves. Only a
  scrypt hash is stored, outside the repo. No password or hash is in the repo.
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
  - The map pages need nothing more: deck.gl uses no workers, and the world map is our own file.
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
  - `map.js`: the plane, worldlines and animation for the front page and a worldline's own page
  - `world.json`: the plane's land and borders (built by `scripts/build-world.py`)
  - `cube.js`: `WorldlineCube(canvas, lines)`, the canvas cube used for the add-page preview
  - `worldline.js`: path rules
  - `add.js`, `admin.js`, `admin-login.js`, `style.css`
  - `vendor/`: deck.gl
- `tests/test_app.py`: API, validation, moderation and CSP tests.
- `tests/test_browser.py`: Playwright tests (software WebGL) for the path rules and the full
  flow: add, admin listing, the map picking up the worldline, clicking it to open its own page,
  editing and deleting, and the "Keep the map still" toggle. It runs offline.
- `scripts/build-world.py`: rebuilds `static/assets/world.json` from `countries-50m.json`.
- `deploy/`: systemd unit, deploy script, admin-password script, pinned `requirements.txt`.

## Development

    uv sync
    uv run playwright install chromium-headless-shell   # once, for tests/test_browser.py
    uv run pytest
    uv run python server.py                              # http://127.0.0.1:8777/

Place search calls the real Photon when you run locally. Tests use a fake. To try the admin
page locally, set `WORLDLINES_ADMIN_PASSWORD_HASH` to the output of
`uv run python -c 'from admin import password_hash; print(password_hash("…"))'`.
