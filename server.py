"""The worldlines project: pages, place search, anonymous submissions and moderation."""
import hashlib
import ipaddress
import json
import os
import secrets
import sqlite3
import time
from collections import deque
from pathlib import Path

from aiohttp import web

from admin import install_admin
from places import Places, PlacesUnavailable
from store import Store
from worldline import Invalid, clean

STATIC = Path(__file__).parent / 'static'
# Crockford base32 in lower case: no i, l, o or u.
ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'
PUBLIC_ID = '{id:[0-9a-hjkmnp-tv-z]{10}}'
SECURITY_HEADERS = {
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
                               "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
}
# The front-page map also fetches vector tiles and fonts from OpenFreeMap; MapLibre's worker is ours.
MAP_CSP = ("default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; "
           "connect-src 'self' https://tiles.openfreemap.org; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")


def random_code(length):
    return ''.join(secrets.choice(ALPHABET) for _ in range(length))


def new_claim_code():
    """100 random bits, shown once to the submitter; only its SHA-256 is stored."""
    code = random_code(20)
    return 'wl-' + '-'.join(code[i:i + 4] for i in range(0, 20, 4))


def claim_hash(code):
    return hashlib.sha256(code.encode()).hexdigest()


def normalise_claim_code(value):
    """Forgive pasted spaces, capitals, a missing "wl-" and Crockford look-alikes (o, i, l)."""
    if not isinstance(value, str):
        return ''
    code = ''.join(value.split()).lower()
    code = code.removeprefix('wl-').replace('-', '').translate(str.maketrans('oil', '011'))
    if len(code) != 20 or any(c not in ALPHABET for c in code):
        return ''
    return 'wl-' + '-'.join(code[i:i + 4] for i in range(0, 20, 4))


class Limit:
    """Sliding-window counter per key."""

    def __init__(self, count, seconds):
        self.count, self.seconds = count, seconds
        self.hits = {}

    def _recent(self, key):
        now = time.monotonic()
        if len(self.hits) > 10000:
            self.hits = {k: v for k, v in self.hits.items() if v and v[-1] > now - self.seconds}
        hits = self.hits.setdefault(key, deque())
        while hits and hits[0] <= now - self.seconds:
            hits.popleft()
        return hits

    def allowed(self, key):
        return len(self._recent(key)) < self.count

    def record(self, key):
        self._recent(key).append(time.monotonic())


def client_ip(request):
    value = request.remote or ''
    if os.getenv('WORLDLINES_TRUST_PROXY') == '1':
        try:
            if ipaddress.ip_address(value).is_loopback:
                value = request.headers.get('X-Worldlines-Client-IP', '')
        except ValueError:
            pass
    return value or 'unknown'


def json_error(error_class, message):
    return error_class(text=json.dumps({'error': message}), content_type='application/json')


def same_origin(request):
    origin = os.getenv('WORLDLINES_ORIGIN') or f'{request.scheme}://{request.host}'
    if request.headers.get('Origin') != origin:
        raise web.HTTPForbidden()


def create_app(db_path=None, places=None):
    app = web.Application(client_max_size=64 * 1024)
    store = Store(db_path or os.getenv('WORLDLINES_DB', 'data/worldlines.sqlite3'))
    places = places or Places()
    search_limit = Limit(60, 60)
    submit_limit = Limit(5, 3600)
    submit_total = Limit(300, 24 * 3600)
    claim_failures = Limit(10, 15 * 60)
    claim_failures_total = Limit(300, 3600)

    async def security_headers(request, response):
        # A worker is governed by the CSP of its own script, and MapLibre's worker fetches the tiles.
        if request.path == '/assets/vendor/maplibre-gl-csp-worker.js':
            response.headers['Content-Security-Policy'] = MAP_CSP
        for name, value in SECURITY_HEADERS.items():
            response.headers.setdefault(name, value)
        response.headers.setdefault('Cache-Control', 'no-cache')

    async def close_places(app):
        await places.close()

    def page(name, headers=None):
        async def handler(request):
            return web.FileResponse(STATIC / name, headers=headers)
        return handler

    def redirect(location):
        async def handler(request):
            # Relative, so the public /worldlines/ prefix survives.
            raise web.HTTPPermanentRedirect(location)
        return handler

    async def health(request):
        return web.json_response({'ok': True})

    async def search_places(request):
        query = request.query.get('q', '').strip()
        if not 3 <= len(query) <= 200:
            return web.json_response([])
        ip = client_ip(request)
        if not search_limit.allowed(ip):
            return web.json_response({'error': 'Too many searches. Wait a moment and try again.'}, status=429)
        search_limit.record(ip)
        try:
            return web.json_response(await places.search(query, request.query.get('lang')))
        except PlacesUnavailable:
            return web.json_response(
                {'error': 'Place search is unavailable right now. Try again in a moment.'}, status=503)

    async def submit(request):
        same_origin(request)
        ip = client_ip(request)
        if not submit_limit.allowed(ip) or not submit_total.allowed('all'):
            return web.json_response({'error': 'Too many worldlines from here today. Try again later.'}, status=429)
        try:
            data = await request.json()
        except ValueError:
            return web.json_response({'error': 'Unexpected request.'}, status=400)
        if isinstance(data, dict) and data.get('website'):
            return web.json_response({'error': 'Unexpected request.'}, status=400)
        try:
            worldline = clean(data)
        except Invalid as error:
            return web.json_response({'error': str(error)}, status=400)
        code = new_claim_code()
        for _ in range(5):
            worldline_id = random_code(10)
            try:
                store.add(worldline_id, claim_hash(code), worldline['birth'], worldline['chapters'])
                break
            except sqlite3.IntegrityError:
                continue
        else:
            return web.json_response({'error': 'Could not save. Please try again.'}, status=500)
        submit_limit.record(ip)
        submit_total.record('all')
        return web.json_response({'id': worldline_id, 'claim_code': code, 'status': 'approved'}, status=201)

    # index: the line's place among approved worldlines, oldest first, so it keeps its colour.
    def public(worldline, index):
        return {'id': worldline['id'], 'index': index, 'birth': worldline['birth'], 'chapters': worldline['chapters']}

    async def approved(request):
        total = store.counts()['approved']
        return web.json_response([public(w, total - 1 - i) for i, w in enumerate(store.list('approved', 5000))])

    async def approved_one(request):
        worldline = store.get(request.match_info['id'])
        if worldline is None:
            raise json_error(web.HTTPNotFound, 'This worldline is not on the map.')
        return web.json_response(public(worldline, store.rank(worldline['id'])))

    # Editing and deleting with the claim code. POST only, so codes stay out of URLs and logs.
    async def claimed(request):
        """The request's JSON and the worldline its claim code unlocks."""
        same_origin(request)
        ip = client_ip(request)
        if not claim_failures.allowed(ip) or not claim_failures_total.allowed('all'):
            raise json_error(web.HTTPTooManyRequests, 'Too many wrong claim codes. Try again in 15 minutes.')
        try:
            data = await request.json()
        except ValueError:
            data = None
        if not isinstance(data, dict):
            raise json_error(web.HTTPBadRequest, 'Unexpected request.')
        code = normalise_claim_code(data.get('code'))
        worldline = store.find_by_claim(claim_hash(code)) if code else None
        if worldline is None:
            claim_failures.record(ip)
            claim_failures_total.record('all')
            raise json_error(web.HTTPNotFound, 'No worldline matches this claim code.')
        return data, worldline

    async def claim_open(request):
        _, worldline = await claimed(request)
        return web.json_response({key: worldline[key] for key in ('id', 'status', 'birth', 'chapters', 'created_at', 'updated_at')})

    async def claim_save(request):
        data, worldline = await claimed(request)
        if data.get('website'):
            return web.json_response({'error': 'Unexpected request.'}, status=400)
        try:
            edited = clean(data)
        except Invalid as error:
            return web.json_response({'error': str(error)}, status=400)
        status = store.replace(worldline['id'], edited['birth'], edited['chapters'])
        return web.json_response({'id': worldline['id'], 'status': status})

    async def claim_delete(request):
        _, worldline = await claimed(request)
        store.delete(worldline['id'])
        return web.json_response({'ok': True})

    app.on_response_prepare.append(security_headers)
    app.on_cleanup.append(close_places)
    app.router.add_get('/', page('index.html', {'Content-Security-Policy': MAP_CSP}))
    # One worldline's own page: the same map, zoomed to that line alone.
    app.router.add_get(f'/line/{PUBLIC_ID}', page('line.html', {'Content-Security-Policy': MAP_CSP}))
    app.router.add_get('/add', redirect('add/'))
    app.router.add_get('/add/', page('add.html'))
    # The edit page is the add page; add.js switches to editing on this path.
    app.router.add_get('/edit', redirect('edit/'))
    app.router.add_get('/edit/', page('add.html'))
    app.router.add_static('/assets/', STATIC / 'assets')
    app.router.add_get('/api/health', health)
    app.router.add_get('/api/places', search_places)
    app.router.add_post('/api/worldlines', submit)
    app.router.add_get('/api/worldlines', approved)
    app.router.add_get(f'/api/worldlines/{PUBLIC_ID}', approved_one)
    app.router.add_post('/api/claim', claim_open)
    app.router.add_post('/api/claim/save', claim_save)
    app.router.add_post('/api/claim/delete', claim_delete)
    install_admin(app, store, client_ip, same_origin, os.getenv('WORLDLINES_BASE_PATH', ''))
    return app


if __name__ == '__main__':
    web.run_app(create_app(), host=os.getenv('HOST', '127.0.0.1'), port=int(os.getenv('PORT', '8777')))
