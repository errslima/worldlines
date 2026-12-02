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
| Front page: approved worldlines in space and time, cut by a rising Mercator world map, glowing where they meet it | Live |
| A worldline's own page (`line/<id>`), opened by clicking its line, zoomed to it alone | Live |
| Add page: birth stay, other stays, address search, live preview | Live |
| Anonymous submission: public ID and secret claim code (copy, download) | Live |
| Optional public name beside a worldline (zoom in or hover to see it) | Live |
| Filter menu & admin-defined groups (additive group & individual line toggles) | Live |
| Approved automatically; password-protected admin page to reject afterwards | Live |
| Edit or delete a worldline with its claim code (`/edit/`) | Live |
| Email the claim code to myself | Deferred |
| Link a worldline to an identity: Google login, or email and password | Deferred |

## Requirements

### Front page (`/`)

- A translucent header floating over the full-bleed stage, reading **"The worldlines project"**
  top left, with a round **menu button** (hamburger icon, a cross while open) top right (plus an
  active-filter pill beside it whenever a filter is set). It opens
  a small popover (the native `popover` attribute, closed by Esc or a tap outside) with **"Filter"**,
  **"Add my worldline"**, **"Edit my worldline"** and, below a divider, a **"Dark mode"** switch.
- **Dark by default:** every page is dark, whatever the device prefers. The menu's "Dark mode"
  switch (`aria-pressed`) turns light mode on or off for the whole site, remembered per browser in
  `localStorage` (`worldlines-theme`). `static/assets/theme.js`, loaded in each page's `<head>`
  before the stylesheet (the CSP allows no inline scripts), sets `data-theme` on `<html>` before
  the first paint, so there is no flash of the other theme; the map and the add page's preview
  redraw when it changes, and a page restored by Back picks up a change made elsewhere.
  - **Filter popover:** opens from **"Filter"** (or the active-filter pill). Has a **"Clear
    selection"** reset button, a search box, **additive group toggle chips** (`GET /api/groups`,
    defined by the owner in `/admin/`), and **additive checkboxes** for individual worldlines (each
    with its line colour dot; anonymous worldlines show `<id> (anonymous)`). An empty selection
    shows all approved worldlines; selecting groups and/or lines reframes the spatial floor and
    time span to the selection and syncs `?group=…&lines=…` in the URL.
- Apart from the header, only the map, the year with its compact timeline scrubber, play/pause
  and speed controls, and the **"Keep the map still"** toggle: no other text (the compact attribution aside)
  and no link back to the 1f517 projects index.
- **The map** (`static/assets/map.js`) shows all **approved** worldlines in space and time over a
  softly lit radial background. It **automatically centres on the places where worldlines exist**,
  zooming out as they spread; with none it shows Europe and the Atlantic.
  - **No ground map.** The only map is the **"now" plane**: the whole world in the **Mercator
    projection** (cut at ±85.05° like web maps, so the world is a square), with quiet archival fills (ocean `--plane-ocean`, land `--plane-land`), a fine
    hairline 15° graticule (`--plane-graticule`), crisp thin country borders (`--plane-border`),
    coastlines and the world's outer edge (`--plane-coast`), and no labels. Land writes depth first and
    ocean uses polygon depth bias so the two fills never stack alpha: the past shows softly dimmed
    below the plane, while the future rises clearly above it.
  - **Floor prototype (`?floor=1`, opt-in, being evaluated since 2026-12-02):** the same world
    (Natural Earth ocean, land, borders and coastlines, drawn opaque) on the floor too, at
    the earliest birth under the lines; it slides down with them when the map is kept still. The
    plane's fills cover it, so with the switch the plane's ocean is more see-through (alpha 70
    instead of 160 dark, 148 light) and the floor's coastlines are bolder. A black mist fills the
    gap between the floor and the plane, so the floor fades away as the plane rises from it, and
    faster where it is seen at a slant (the far side) through more of the mist. The floor's ocean
    reaches four times the world's size and fades out softly at its rim, so the mist fills the
    space around the map too and the floor has no square edge. Without the switch
    the map is unchanged. (The original floor was an OpenFreeMap tile map, dropped on 2026-12-01; this
    one is vector, like the plane.)
  - **Time** runs upward as altitude, from the earliest birth to today. The spatial floor frames a
    square around all places with a 28% margin and a ~420 km regional minimum (so single-city
    worldlines still show nearby coastlines and borders), with altitude scaled to 72% of that span.
  - **The plane moves by default:** the camera stays put and the plane sweeps through the lines,
    from the earliest birth to today. **"Keep the map still"** (a toggle bottom left; on narrow
    screens and touch devices it sits under the year and scrubber instead, because phone browser
    toolbars can cover the bottom of the page; remembered
    per browser in `localStorage`) holds the plane at mid-height, slides the worldlines down
    through it instead, smoothly orients the map with North facing upwards, and stops
    auto-rotation. Switching eases over a quarter of a second.
  - **Lines:** each worldline derives its stops from `WorldlinePath.path` (Path rules below) and
    ends at its last stay (`today` when any stay runs "until now", or its final end date for a
    completed historical worldline). Stays
    stand vertical with a small birth node at their start (half its earlier diameter since
    2026-12-01: radius 1.3 px at the fitted zoom, 0.6–9 px when zoomed; and a faint anchor ring on the plane
    before birth); moves curve smoothly out of vertical along great-circle arcs and ease back to
    vertical at the destination. Past stretches below the plane are bright (alpha ~245, drawn after
    the ocean fill but under the land veil, graticule, borders and coastlines) and the future
    stretches above it faint (alpha ~62, a little thinner), so each line seems to grow as the plane
    rises, as in the first versions of the map. (From 2026-11-30 to 2026-12-01 it was the reverse:
    a soft past, dimmed further by the map, under a clear future.) Once the plane rises past a completed worldline's end, its glowing present
    point turns off while its past path remains below the plane (with its name at its top end when
    zoomed in or hovered).
  - **Frosted-glass prototype (`?glass=1`, opt-in, being evaluated):** the map as real frosted
    glass over the past, with blur that grows with depth. Three extra canvases sit under the main
    one: the map's fills, then the past more than 16% of the time axis below the plane (strong
    blur), then 5–16% below (light blur); the past just below the plane stays sharp on the main
    canvas, with the map's lines over it. Bands fade into each other (a depth band in the
    `SolidShading` extension), blurs are CSS `filter: blur()` set each frame from the band's depth
    on screen (0.018 px per px, at most 5 px), and blurred bands draw wider lines (1.6× and 2.4×)
    so they keep their light. Blurred canvases render at fewer pixels. Without the switch the map
    is unchanged. (An earlier fake frost with haze and tint and no blur was reverted on
    2026-12-01.)
  - **Land veil (default since 2026-12-01):** so the past reads as under the map, only land dims
    the past beneath it, with no blur, while the sea and lakes stay see-through. The land fill is
    split around the past: part under the lines and a veil over them that holds back 77.5% of
    their light (tried behind `?land=1` at 55% first, then doubled by halving the light let
    through). That is more than the land fill's own alpha (75% dark, 71% light), so the veil
    carries all of the land colour, and the land is a little more opaque than its fill alone.
    Not drawn with `?glass=1`.
  - **Vector lines:** worldlines and their birth dots are flat strokes in their colour, like
    vector graphics, with no lighting or highlights; only the gradient around the present (below)
    shades them (the `SolidShading` deck.gl extension in `map.js`, which shades in the fragment
    shader and leaves picking alone). Worldlines are thin: about 0.2 px at the fitted zoom and at
    most 3.5 px. (Until 2026-12-01 they were lit tubes and beads, about 0.3 px.)
  - **Map lines are hairlines:** borders, coastlines and the world's rim are about 0.1–0.15 px at
    the fitted zoom and at most 3.6 px (30% of their earlier widths); the graticule is unchanged.
  - **Real-world scale:** all line widths and marker, dot and bloom sizes are in km, so they grow
    when zooming in and shrink when zooming out, like ink on a map. They are set so the fitted view
    looks as designed, with pixel floors and ceilings so nothing vanishes or swamps the screen.
    The map's lines lie flat on the plane; worldlines face the camera.
  - **The present glows** where each line meets the plane, with a **trail** behind it: along half
    a smooth Gaussian in time below the plane (reaching about 5% of the timeline back), each line
    and its birth dot are full colour and opaque at the present (lifted towards white in dark mode)
    and turn darker and more transparent towards the past, so the present stands out and seems to
    leave a trail as the plane rises. The future above the plane gets no glow and stays faint
    right from the plane. (Until 2026-12-02 the glow reached both ways, into the future too; the
    trail was tried behind `?trail=1` first.) The marker is a
    pinpoint (white-hot in dark mode, the line's colour in light mode), at
    most 3.6 px in radius so it stays just wider than the line, inside a star-like bloom
    (`IconLayer`) that breathes gently: a bright narrow centre, a softer glow and a faint 1/r²
    tail, at most 84 px across, so zooming in no longer blows the present up into large discs
    (until 2026-12-01 the point grew to 20 px in radius and the bloom to 200 px). There is no disc or ring
    on the plane. (A bright wake behind the crossing, a pulsing ripple ring and a shaded ball
    marker were dropped on 2026-12-01.)
  - **Names:** a worldline's optional public name sits beside its glowing point (`TextLayer`, the
    system font in the line's colour, outlined in `--bg`). It grows with the zoom like the lines:
    5.5 px at the fitted zoom, so names are hidden there, fading in between 7 and 9.5 px and never
    larger than 15 px. Hovering a line shows its name at any zoom (at least 12 px). Names never
    overlap: the hovered line's goes first, then the rest, each skipped if its box on screen would
    cover one already placed. (deck.gl's `CollisionFilterExtension` hides every label in an
    `OrbitView`, so `map.js` places them itself.) The font atlas holds exactly the characters the
    names use, so any script works.
  - **Hovering and clicking a line:** on the front page, hovering a line (within 8 px) highlights
    it, gently dims other lines, pauses auto-rotation and turns the pointer into a hand. Clicking
    its past or future stretch, its marker or its name (pointer down and up within 5 px and 500 ms, picked
    with `deck.pickObject`) opens that worldline's own page.
  - **Colours:** a line's colour (`--line-1` … `--line-6`) follows its place among approved
    worldlines, oldest first (the API's `index`), so it stays the same on the line's own page and
    when others are added.
  - **Year label and scrubber:** the year of the present, large, top left of the stage, paired
    (when worldlines exist) with a compact play/pause button, **1× / 2× / 3× speed buttons** and
    range scrubber between the earliest birth year and today. A speed button plays the whole cycle
    (sweep, hold and glide back) at that speed, starting playback if paused; the chosen speed is
    filled in, stays through pauses and is not remembered between visits.
  - **Animation:** the plane sweeps with gentle ease-in/out from the start to the end at **at most
    2 years per second** (taking at least 14.5 s), holds at the end for 2.8 s, and glides smoothly
    back to the start in 1.4 s (never
    blanking the map or lines). Initial load waits for both the map and worldlines before fading in.
    The view orbits slowly and ramps its speed smoothly after pausing for interaction or line hover.
    With `prefers-reduced-motion` the animation starts paused at today with no idle frame loop,
    while manual scrubbing still works.
  - **Camera and controls:** deck.gl's `OrbitView` around the vertical axis with a narrow 20°
    telephoto `fovy` (keeping vertical stays upright and avoiding wide-angle swelling as the plane
    rises), looking down 34° from the horizon. Dragging orbits, Shift-drag or right-drag pans, and
    scrolling or pinching zooms, from 3 levels wider than the fit to 12 levels closer; it can't
    tilt below 8°. Pinches have no inertia (`MapController` in `map.js`): deck.gl's pinch inertia
    divides by the time between the last move and the lift, often 0 ms on phones, which flung
    the zoom to its limit. The zoom is the largest at which **the worldlines themselves** (every
    point of their curves in space and time, plus a ~420 km box around their centre so a
    single-city line still shows its region) fit between the header and bottom controls at every
    bearing the auto-orbit turns to, every 15°. The camera turns about a target whose height is set
    so the lines' highest and lowest points over all bearings sit centred between the header and
    controls. Only points near the edge at some bearing are checked (within 3% of the extremes,
    treating the narrow lens as orthographic), so fitting stays quick on resize. With no lines it
    fits the default area's volume. (Until 2026-12-02 it fitted the 8 corners of the whole
    space-time box, a square 28% wider than the places' largest span, about a fixed target at 46% of
    its height, which left lines spread east to west small and low on screen.)
  - **Coordinates:** Mercator x and y in km (on a sphere of 6,371 km, true scale at the equator, so
    a projected km is shorter on the ground away from it: about 0.64 km at 50°), relative to the
    centre of the floor, so precision holds at street level; altitude in the same km. The projection is
    `project()` in `map.js`.
  - **The world on the plane** is `static/assets/world.json`, built by `scripts/build-world.py`
    from [Natural Earth](https://www.naturalearthdata.com/) 1:50m (public domain) via
    `world-atlas` 2.0.2's `countries-50m.json` (with optional 1:50m lakes GeoJSON), rounded to
    0.01° (about 1 MB, 340 KB compressed).
    - `land`: land polygons, cut at ±180° (closing Antarctica along the pole), outlined as the
      coastlines.
    - `borders`: edges shared by two countries, without Natural Earth's artificial edges.
    - The ocean outline, outer rim and 15° graticule are projected once on startup and positioned
      via `modelMatrix` so world geometry isn't rebuilt per frame.
  - **History:** the first map was an OpenFreeMap ground map (MapLibre, Web Mercator) with the
    plane's borders taken from its tiles. On 2026-12-01 the owner dropped the ground map, switched
    to Equal Earth in deck.gl, and refined the cartography, compositing, camera lens, curves and
    motion choreography. Later that day the owner switched the plane to Mercator.
- **Map stack:** [deck.gl](https://deck.gl/) 9 only (`Deck` with an `OrbitView`), vendored. No
  tiles or other map service.
- **Styling:** colours come from tokens in `style.css` with light and dark sets: worldlines
  `--line-1` … `--line-6`, the plane `--plane-ocean`, `--plane-land`, `--plane-border`,
  `--plane-coast` and `--plane-graticule`, and the radial stage `--bg`, `--bg-glow` and `--bg-edge`.

### A worldline's own page (`/line/<id>`)

- The same plane, animation, scrubber and toggle as the front page (`line.html` loads `map.js`,
  which reads the ID from the path), showing **only that worldline**. Other lines are hidden.
- **Zoomed to that line:** the view fits just that line (with the ~420 km regional minimum so
  surrounding coastlines and borders remain visible), and time runs from its birth to its end
  (`today` when still living).
- **Twice as thick** (since 2026-12-02): the line (its past and future) and its glowing present
  point, pinpoint and bloom alike, are drawn at twice the front page's sizes, pixel floors and
  ceilings included (`THICK` in `map.js`). The front page is unchanged.
- The header has the title, the line's **name** (if it has one) after a dot in the line's colour,
  and an **"All worldlines"** button back to the front page. A named line's page title is
  "<name> · The worldlines project".
- Lines can't be clicked here.
- A worldline that isn't approved (rejected, deleted or a wrong ID) shows the empty default map
  with "This worldline is not on the map."
- The link is shareable: the public ID is not secret, and the page reveals nothing the front page
  doesn't.
- The add page's confirmation screen ("See your worldline"), the downloaded text file and the
  edit confirmation link to it.

### Add page (`/add/`)

1. **Name (optional):** "Name to show", up to 40 characters, shown next to the worldline on the
   map. The hint says a first name or nickname is fine and that leaving it empty keeps the
   worldline anonymous.
2. **Birth stay:** birth date, birth place, and **moved out** (when they left the birth
   place), or "Still living there".
3. **Other places:** any number of stays, each with an address or city, **from**, and
   **until**, or "Until now". Zero other places is valid.
4. **Dates:** every date is either just a **year** or an **exact date** ("Exact date" /
   "Year only" toggle per field). Years from 1880 up to today.
5. **Any order, overlaps allowed:** stays may be entered in any order and may overlap, so people
   can add holidays, studies abroad or second homes. The worldline works out where the line goes
   (see Path rules); the entry order never matters.
6. **Place field:** a text box where the visitor starts typing an address or city and picks a
   suggested real-world place. Only a chosen suggestion counts. **Address-level precision is the
   goal; city level is accepted too.** Regions and countries are not.
7. **Conveniences:** place 1 starts where the birth stay ended, and each added place starts
   where the previous one ended, until the visitor edits it. A place row the visitor never
   touched is ignored. Errors name the field, and the marks clear as the visitor fixes them.
8. **Preview:** a small cube next to the form draws the visitor's worldline live.
9. **Bots:** a hidden honeypot field (`website`) must stay empty.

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

- Submissions are anonymous by default: no email or account, and a public name only if the
  visitor adds one. Names are trimmed and single-spaced, lose control and bidirectional override
  characters, may use any script, and may not contain links (`://`, `www.` or a common domain
  ending). They go live with the worldline; the owner can remove one afterwards.
- The response gives a **public ID** (10 characters, Crockford base32, e.g. `2fqg6ahndk`) and a
  **secret claim code** (`wl-xxxx-xxxx-xxxx-xxxx-xxxx`, 100 random bits).
- The code is shown once, with exactly two options for now: **Copy** and **Download as text
  file**. The page warns before leaving if neither was used.
- Only the SHA-256 of the code is stored. A lost code cannot be recovered.
- **Editing** (`/edit/`, linked as "Edit my worldline" in the front-page menu and from the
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
- The admin page has a **Groups** bar (create or delete named groups) above the Pending, Approved
  and Rejected tabs. Each card shows the birth date, every stay with dates and an OpenStreetMap
  link, and toggleable group chips to assign or remove the worldline from any group. Edited
  worldlines show "Edited <time>".
  Actions: Approve, Reject, Back to pending, and **Remove name** for a named worldline (it stays on
  the map without its name; its owner could add a name again by editing).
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
- **Style:** system font, dark colour tokens on `:root` with a light set under
  `:root[data-theme=light]`, phone-friendly
  (no horizontal scroll at 390 px), accessible (labels, combobox/listbox roles, keyboard
  support, focus rings).
- **Public repository likely:** never commit secrets, data or the database.
- **Privacy precision:** the owner chose address-level precision. It is stored as entered and
  shown in the admin view. How precise the public map should be has not been discussed.

## Data

SQLite table `worldlines` (`store.py`): `id`, `claim_hash`, `status`
(`pending`/`approved`/`rejected`), `name` (optional public name), `birth` (JSON), `chapters`
(JSON), `created_at`, `reviewed_at`, `updated_at` (last edit). `updated_at` and `name` are added
on startup to older databases. Stays are stored as entered, with chapters sorted by start, and the path is
derived on the client.

```json
{
  "name": "Ana",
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
| POST | `api/worldlines` | Submit `{name, birth, chapters, website}` (`name` optional); returns `201 {id, claim_code, status: "approved"}`. Needs a same-origin `Origin` header. |
| GET | `api/worldlines` | Approved worldlines `[{id, index, name, birth, chapters}]`, newest first. `index` is the line's place among approved worldlines, oldest first (its colour). |
| GET | `api/groups` | Public groups with at least one approved member `[{id, name, worldlines}]` |
| GET | `api/worldlines/{id}` | One approved worldline `{id, index, name, birth, chapters}`; 404 otherwise |
| POST | `api/claim` | `{code}` → that worldline `{id, status, name, birth, chapters, created_at, updated_at}`; 404 for a wrong code, 429 when locked out |
| POST | `api/claim/save` | `{code, name, birth, chapters, website}` → replaces it; returns `{id, status}` (`approved`, or `rejected` if it was) |
| POST | `api/claim/delete` | `{code}` → deletes it |
| GET | `api/health` | Liveness |
| POST | `admin/api/login`, `admin/api/logout` | Admin session cookie |
| GET | `admin/api/worldlines?status=pending` | `{items, counts, groups}` (admin) |
| POST | `admin/api/worldlines/{id}` | `{status}`: approve, reject or reset (admin) |
| POST | `admin/api/worldlines/{id}/remove-name` | Remove a worldline's public name (admin) |
| POST | `admin/api/groups` | `{name}` → create a group `{group, groups}` (admin) |
| POST | `admin/api/groups/{id}/delete` | Delete a group, keeping its worldlines (admin) |
| POST | `admin/api/groups/{id}/members` | `{worldline_id, member}` → add or remove a member (admin) |

## Code map

- `server.py`: app factory (`create_app`), pages, place search, submissions, rate limits,
  security headers.
- `worldline.py`: server-side validation (`clean`, `clean_name`).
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
