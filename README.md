# The worldlines project

Live at <https://1f517.com/worldlines/>. People add their worldline, the path they have
taken through space and time: where and when they were born, then each place they have
lived with from/until dates. Worldlines are anonymous and drawn in a space-time cube
(map on the floor, time running upward).

## What is here

- `server.py`: aiohttp app. Serves the pages in `static/`, place search, submissions and
  the public list of approved worldlines.
- `worldline.py`: validation. Dates are a year (`1998`) or an exact date (`1998-05-17`);
  "until now" is `null`. Places carry a label, coordinates and a precision (`address` or `city`).
- `places.py`: place search through [Photon](https://photon.komoot.io/) (open source, OpenStreetMap
  data). Requests go through this server, so browsers only talk to 1f517.com. Results are cached
  for a day and upstream calls are capped at 5 per second. Regions and countries are filtered out.
- `store.py`: SQLite. Each worldline has a public ID and the SHA-256 of its secret claim code.
- `admin.py`: password-protected moderation queue at `/admin/`.
- `static/`: pages and assets, no build step. `assets/cube.js` draws the cube on a canvas.

## Anonymous worldlines and claim codes

A submission returns a **public ID** (10 characters, e.g. `2fqg6ahndk`) and a **secret claim
code** (`wl-xxxx-xxxx-xxxx-xxxx-xxxx`, 100 random bits). The visitor can copy the code or download
it as a text file. Only its hash is stored. Later it will let people link their worldline to an
account (Google or email and password, not built yet). A lost code cannot be recovered.

## Moderation

New worldlines are `pending` and only `approved` ones are returned by `GET /api/worldlines`.
The admin page lists pending, approved and rejected worldlines with OpenStreetMap links for
each place. Login is password-only and disabled until a password is set:

    ./deploy/set-admin-password.sh

This prompts for the password on the VPS and stores its scrypt hash in
`/etc/worldlines/worldlines.env`. The password is never in this repository.

Submissions are limited to 5 per IP per hour and 300 per day in total, and place searches to
60 per IP per minute. A hidden honeypot field rejects simple bots.

## API

| Method | Path | |
| --- | --- | --- |
| GET | `/api/places?q=…&lang=en` | Up to 6 address/city suggestions |
| POST | `/api/worldlines` | Submit; returns `{id, claim_code, status}`. Requires same-origin `Origin`. |
| GET | `/api/worldlines` | Approved worldlines |
| GET | `/api/health` | Liveness |

## Development

    uv sync
    uv run pytest
    uv run python server.py          # http://127.0.0.1:8777/

Set `WORLDLINES_ADMIN_PASSWORD_HASH` (from `admin.password_hash`) to try the admin page locally.

## Deployment

    ./deploy/deploy.sh

This rsyncs the repo to `/srv/worldlines` on the VPS, installs `deploy/requirements.txt` into
`/srv/worldlines/.venv` and restarts the `worldlines` systemd service. The service runs on
127.0.0.1:8777 as a dynamic user, and its database is `/var/lib/worldlines/worldlines.sqlite3`.
After changing dependencies, regenerate the requirements with
`uv export --no-dev --no-hashes --no-emit-project --format requirements-txt -o deploy/requirements.txt`.

Caddy (in the 1f517 repo's `deploy/Caddyfile`) proxies `/worldlines/*` to the service with the
prefix stripped and sets `X-Worldlines-Client-IP`. The app uses relative URLs and redirects, and
`WORLDLINES_BASE_PATH=/worldlines` scopes the admin cookie.
