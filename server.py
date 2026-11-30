"""The worldlines project: pages, place search, anonymous submissions and moderation."""
import hashlib
import ipaddress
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
        return web.json_response({'id': worldline_id, 'claim_code': code, 'status': 'pending'}, status=201)

    async def approved(request):
        items = [{'id': w['id'], 'birth': w['birth'], 'chapters': w['chapters']} for w in store.list('approved', 5000)]
        return web.json_response(items)

    app.on_response_prepare.append(security_headers)
    app.on_cleanup.append(close_places)
    app.router.add_get('/', page('index.html', {'Content-Security-Policy': MAP_CSP}))
    app.router.add_get('/add', redirect('add/'))
    app.router.add_get('/add/', page('add.html'))
    app.router.add_static('/assets/', STATIC / 'assets')
    app.router.add_get('/api/health', health)
    app.router.add_get('/api/places', search_places)
    app.router.add_post('/api/worldlines', submit)
    app.router.add_get('/api/worldlines', approved)
    install_admin(app, store, client_ip, same_origin, os.getenv('WORLDLINES_BASE_PATH', ''))
    return app


if __name__ == '__main__':
    web.run_app(create_app(), host=os.getenv('HOST', '127.0.0.1'), port=int(os.getenv('PORT', '8777')))
