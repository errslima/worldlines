"""Password-protected moderation queue at /admin/.

The password is configured as a salted scrypt hash in WORLDLINES_ADMIN_PASSWORD_HASH
(see deploy/set-admin-password.sh). Login is disabled until it is set.
"""
import asyncio
import hashlib
import hmac
import os
import secrets
import time
from collections import deque
from pathlib import Path

from aiohttp import web

from store import STATUSES
from worldline import Invalid, clean_group_name, group_slug

STATIC = Path(__file__).parent / 'static'
COOKIE = 'worldlines_admin'
SESSION_SECONDS = 8 * 3600
HEADERS = {'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer'}


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1, maxmem=67108864).hex()
    return salt + ':' + digest


def check_password(password, encoded):
    try:
        salt, _ = encoded.split(':', 1)
        return hmac.compare_digest(password_hash(password, salt), encoded)
    except (ValueError, TypeError):
        return False


def install_admin(app, store, get_ip, same_origin, base_path):
    sessions = {}
    failures = {}
    attempts = deque()
    configured = os.getenv('WORLDLINES_ADMIN_PASSWORD_HASH', '')
    cookie_path = base_path + '/admin/'
    secure = os.getenv('WORLDLINES_ORIGIN', '').startswith('https://')

    def token_key(request):
        return hashlib.sha256(request.cookies.get(COOKIE, '').encode()).hexdigest()

    def auth(request):
        now = time.time()
        for key, expiry in list(sessions.items()):
            if expiry <= now:
                del sessions[key]
        return sessions.get(token_key(request), 0) > now

    def require(request):
        if not auth(request):
            raise web.HTTPUnauthorized(headers=HEADERS)

    async def redirect(request):
        raise web.HTTPPermanentRedirect('admin/')

    async def page(request):
        name = 'admin.html' if auth(request) else 'admin-login.html'
        return web.FileResponse(STATIC / name, headers=HEADERS)

    async def login(request):
        same_origin(request)
        if not configured:
            return web.json_response({'error': 'Admin access has not been configured.'}, status=503, headers=HEADERS)
        ip, now = get_ip(request), time.time()
        for key in list(failures):
            if failures[key][-1] < now - 900:
                del failures[key]
        while attempts and attempts[0] < now - 60:
            attempts.popleft()
        recent = failures.setdefault(ip, deque())
        while recent and recent[0] < now - 900:
            recent.popleft()
        if len(recent) >= 5 or len(attempts) >= 100:
            return web.json_response({'error': 'Too many login attempts. Try again later.'}, status=429, headers=HEADERS)
        # Count attempts before awaiting verification to prevent parallel bypass.
        recent.append(now)
        attempts.append(now)
        try:
            password = (await request.json()).get('password')
            valid = isinstance(password, str) and 0 < len(password) <= 1024
        except (ValueError, AttributeError):
            valid, password = False, ''
        if not valid or not await asyncio.to_thread(check_password, password, configured):
            return web.json_response({'error': 'Incorrect password.'}, status=401, headers=HEADERS)
        failures.pop(ip, None)
        token = secrets.token_urlsafe(32)
        sessions[hashlib.sha256(token.encode()).hexdigest()] = now + SESSION_SECONDS
        response = web.json_response({'ok': True}, headers=HEADERS)
        response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True, secure=secure,
                            samesite='Strict', path=cookie_path)
        return response

    async def logout(request):
        same_origin(request)
        sessions.pop(token_key(request), None)
        response = web.json_response({'ok': True}, headers=HEADERS)
        response.del_cookie(COOKIE, path=cookie_path)
        return response

    async def worldlines(request):
        require(request)
        status = request.query.get('status', 'pending')
        if status not in STATUSES:
            raise web.HTTPBadRequest(headers=HEADERS)
        return web.json_response(
            {'items': store.list(status), 'counts': store.counts(), 'groups': store.list_groups()}, headers=HEADERS)

    async def review(request):
        same_origin(request)
        require(request)
        try:
            status = (await request.json()).get('status')
        except (ValueError, AttributeError):
            status = None
        if status not in STATUSES:
            raise web.HTTPBadRequest(headers=HEADERS)
        if not store.set_status(request.match_info['id'], status):
            raise web.HTTPNotFound(headers=HEADERS)
        return web.json_response({'ok': True, 'counts': store.counts()}, headers=HEADERS)

    async def remove_name(request):
        same_origin(request)
        require(request)
        if not store.remove_name(request.match_info['id']):
            raise web.HTTPNotFound(headers=HEADERS)
        return web.json_response({'ok': True}, headers=HEADERS)

    async def create_group(request):
        same_origin(request)
        require(request)
        try:
            raw_name = (await request.json()).get('name')
            name = clean_group_name(raw_name)
            group = store.create_group(group_slug(name), name)
        except (ValueError, AttributeError, Invalid) as error:
            message = str(error) if isinstance(error, (Invalid, ValueError)) and str(error) else 'Unexpected request.'
            return web.json_response({'error': message}, status=400, headers=HEADERS)
        return web.json_response({'group': group, 'groups': store.list_groups()}, status=201, headers=HEADERS)

    async def delete_group(request):
        same_origin(request)
        require(request)
        if not store.delete_group(request.match_info['id']):
            raise web.HTTPNotFound(headers=HEADERS)
        return web.json_response({'ok': True, 'groups': store.list_groups()}, headers=HEADERS)

    async def group_member(request):
        same_origin(request)
        require(request)
        try:
            body = await request.json()
            worldline_id, member = body.get('worldline_id'), body.get('member')
        except (ValueError, AttributeError):
            worldline_id, member = None, None
        if not isinstance(worldline_id, str) or not isinstance(member, bool):
            raise web.HTTPBadRequest(headers=HEADERS)
        if not store.set_group_member(request.match_info['id'], worldline_id, member):
            raise web.HTTPNotFound(headers=HEADERS)
        return web.json_response({'ok': True, 'groups': store.list_groups()}, headers=HEADERS)

    app.router.add_get('/admin', redirect)
    app.router.add_get('/admin/', page)
    app.router.add_post('/admin/api/login', login)
    app.router.add_post('/admin/api/logout', logout)
    app.router.add_get('/admin/api/worldlines', worldlines)
    app.router.add_post('/admin/api/worldlines/{id}', review)
    app.router.add_post('/admin/api/worldlines/{id}/remove-name', remove_name)
    app.router.add_post('/admin/api/groups', create_group)
    app.router.add_post('/admin/api/groups/{id}/delete', delete_group)
    app.router.add_post('/admin/api/groups/{id}/members', group_member)
