import re

import pytest

from admin import password_hash
from places import describe, to_places
from server import create_app

# Plain http so the test client sends back the (then non-Secure) admin cookie.
ORIGIN = 'http://worldlines.test'
PORTO = {'label': 'Porto, Portugal', 'lat': 41.1496, 'lon': -8.611, 'precision': 'city', 'osm': 'R3372453'}
BERLIN = {'label': 'Oranienstraße 25, 10999 Berlin, Germany', 'lat': 52.5017, 'lon': 13.4189, 'precision': 'address', 'osm': 'N1'}
# Entered out of order, with a holiday back home overlapping the stay in Berlin.
WORLDLINE = {
    'birth': {'date': '1988-04-12', 'place': PORTO, 'until': '2006'},
    'chapters': [
        {'place': PORTO, 'from': '2010-07-01', 'to': '2010-07-14'},
        {'place': BERLIN, 'from': '2006', 'to': None},
    ],
}


class FakePlaces:
    def __init__(self):
        self.queries = []

    async def search(self, query, language=None):
        self.queries.append((query, language))
        return [PORTO]

    async def close(self):
        pass


@pytest.fixture
def places():
    return FakePlaces()


@pytest.fixture
async def client(aiohttp_client, monkeypatch, places):
    monkeypatch.setenv('WORLDLINES_ORIGIN', ORIGIN)
    monkeypatch.setenv('WORLDLINES_ADMIN_PASSWORD_HASH', password_hash('correct horse'))
    return await aiohttp_client(create_app(':memory:', places))


def post(client, path, data):
    return client.post(path, json=data, headers={'Origin': ORIGIN})


async def login(client):
    response = await post(client, '/admin/api/login', {'password': 'correct horse'})
    assert response.status == 200


async def test_pages_and_relative_redirects(client):
    for path in ('/', '/add/', '/admin/'):
        response = await client.get(path)
        assert response.status == 200
        assert "script-src 'self'" in response.headers['Content-Security-Policy']
    # Everything is same-origin, the map pages included.
    for path in ('/', '/add/', '/line/2fqg6ahndk', '/assets/map.js'):
        csp = (await client.get(path)).headers['Content-Security-Policy']
        assert 'https://' not in csp and 'worker-src' not in csp, path
    for path, location in (('/add', 'add/'), ('/admin', 'admin/')):
        response = await client.get(path, allow_redirects=False)
        assert response.status == 308 and response.headers['Location'] == location
    assert (await client.get('/assets/add.js')).status == 200
    world = await (await client.get('/assets/world.json')).json()
    assert len(world['borders']) > 300 and len(world['land']) > 1000
    # No segment jumps across the antimeridian (it would cut across the whole world), except
    # Antarctica's edge along the South Pole, which is the bottom of the map.
    rings = world['borders'] + [ring for polygon in world['land'] for ring in polygon]
    jumps = [ring[i:i + 4] for ring in rings for i in range(0, len(ring) - 2, 2) if abs(ring[i + 2] - ring[i]) > 180]
    assert all(y0 == y1 == -90 for _, y0, _, y1 in jumps)


async def test_line_page(client):
    response = await client.get('/line/2fqg6ahndk')
    assert response.status == 200
    assert '../assets/map.js' in await response.text()
    for path in ('/line/2FQG6AHNDK', '/line/2fqg6ahnd', '/line/2fqg6ahndu', '/line/2fqg6ahndk/'):
        assert (await client.get(path)).status == 404, path


async def test_submissions_are_published_and_can_be_rejected(client):
    response = await post(client, '/api/worldlines', WORLDLINE)
    assert response.status == 201
    created = await response.json()
    assert created['status'] == 'approved'
    assert re.fullmatch(r'[0-9a-hjkmnp-tv-z]{10}', created['id'])
    assert re.fullmatch(r'wl(-[0-9a-hjkmnp-tv-z]{4}){5}', created['claim_code'])
    [public] = await (await client.get('/api/worldlines')).json()
    assert public['id'] == created['id'] and public['chapters'][0]['to'] is None
    assert [c['from'] for c in public['chapters']] == ['2006', '2010-07-01']  # stored sorted by start
    assert await (await client.get(f"/api/worldlines/{created['id']}")).json() == public
    # Colours follow the order of addition: a line's index matches in the list and on its own.
    for _ in range(2):
        await post(client, '/api/worldlines', WORLDLINE)
    listed = await (await client.get('/api/worldlines')).json()
    assert [w['index'] for w in listed] == [2, 1, 0] and listed[2]['id'] == created['id']
    for w in listed:
        assert (await (await client.get(f"/api/worldlines/{w['id']}")).json())['index'] == w['index']

    await login(client)
    listing = await (await client.get('/admin/api/worldlines?status=approved')).json()
    assert listing['counts'] == {'pending': 0, 'approved': 3, 'rejected': 0}
    item = listing['items'][2]
    assert 'claim_hash' not in item and created['claim_code'] not in str(item)
    assert item['birth']['until'] == '2006' and item['reviewed_at'] is None

    response = await post(client, f"/admin/api/worldlines/{created['id']}", {'status': 'rejected'})
    assert response.status == 200
    assert created['id'] not in str(await (await client.get('/api/worldlines')).json())
    response = await client.get(f"/api/worldlines/{created['id']}")
    assert response.status == 404 and 'not on the map' in (await response.json())['error']


async def test_birth_place_alone_is_a_worldline(client):
    birth = {**WORLDLINE['birth'], 'until': None}
    response = await post(client, '/api/worldlines', {'birth': birth, 'chapters': []})
    assert response.status == 201


@pytest.mark.parametrize('change, message', [
    (lambda w: w['birth'].update(date='2999'), 'future'),
    (lambda w: w['birth'].update(date='1988-02-30'), 'not a real date'),
    (lambda w: w['birth'].update(place={'label': 'Porto'}), 'coordinates'),
    (lambda w: w['chapters'][0]['place'].update(precision='country'), 'address or a city'),
    (lambda w: w['chapters'][0].update(to='2001'), 'ends before it starts'),
    (lambda w: w['chapters'][1].update(**{'from': '1970'}), 'before your birth'),
    (lambda w: w['birth'].pop('until'), 'Moved out'),
    (lambda w: w['birth'].update(until='1987'), 'before your birth'),
    (lambda w: w.update(chapters={}), 'Unexpected'),
    (lambda w: w.update(name='x' * 41), 'at most 40'),
    (lambda w: w.update(name='see www.example.org'), 'links'),
    (lambda w: w.update(name='Ana https://spam.test'), 'links'),
    (lambda w: w.update(name=['Ana']), 'Name'),
])
async def test_rejects_invalid_worldlines(client, change, message):
    worldline = {'birth': dict(WORLDLINE['birth']), 'chapters': [
        {**chapter, 'place': dict(chapter['place'])} for chapter in WORLDLINE['chapters']]}
    change(worldline)
    response = await post(client, '/api/worldlines', worldline)
    assert response.status == 400
    assert message in (await response.json())['error']


async def test_optional_public_name(client):
    # Trimmed and single-spaced, without control or bidirectional override characters.
    response = await post(client, '/api/worldlines', {**WORLDLINE, 'name': '  Ana\u202e  Lima\x07 '})
    created = await response.json()
    [public] = await (await client.get('/api/worldlines')).json()
    assert public['name'] == 'Ana Lima'
    assert (await (await client.get(f"/api/worldlines/{created['id']}")).json())['name'] == 'Ana Lima'
    # Any script is welcome; an empty name is no name.
    await post(client, '/api/worldlines', {**WORLDLINE, 'name': '李小龍'})
    await post(client, '/api/worldlines', {**WORLDLINE, 'name': '   '})
    assert [w['name'] for w in await (await client.get('/api/worldlines')).json()] == [None, '李小龍', 'Ana Lima']

    # The owner can change it with the claim code.
    opened = await (await post(client, '/api/claim', {'code': created['claim_code']})).json()
    assert opened['name'] == 'Ana Lima'
    await post(client, '/api/claim/save', {**WORLDLINE, 'name': 'Ana', 'code': created['claim_code']})
    assert (await (await client.get(f"/api/worldlines/{created['id']}")).json())['name'] == 'Ana'

    # The site owner can remove a name and keep the worldline on the map.
    path = f"/admin/api/worldlines/{created['id']}/remove-name"
    assert (await post(client, path, {})).status == 401
    await login(client)
    assert (await client.post(path, headers={'Origin': 'https://evil.test'})).status == 403
    assert (await post(client, path, {})).status == 200
    public = await (await client.get(f"/api/worldlines/{created['id']}")).json()
    assert public['name'] is None and public['birth'] == WORLDLINE['birth']
    assert (await post(client, '/admin/api/worldlines/0000000000/remove-name', {})).status == 404


async def test_submit_requires_origin_and_empty_honeypot(client):
    response = await client.post('/api/worldlines', json=WORLDLINE, headers={'Origin': 'https://evil.test'})
    assert response.status == 403
    response = await post(client, '/api/worldlines', {**WORLDLINE, 'website': 'spam'})
    assert response.status == 400


async def test_submissions_are_rate_limited(client):
    statuses = [(await post(client, '/api/worldlines', WORLDLINE)).status for _ in range(6)]
    assert statuses == [201] * 5 + [429]


async def test_admin_requires_login(client):
    assert (await client.get('/admin/api/worldlines')).status == 401
    response = await post(client, '/admin/api/login', {'password': 'wrong'})
    assert response.status == 401
    assert (await post(client, '/admin/api/worldlines/x', {'status': 'approved'})).status == 401


async def test_place_search(client, places):
    assert await (await client.get('/api/places?q=Po')).json() == []
    assert await (await client.get('/api/places?q=Porto&lang=de')).json() == [PORTO]
    assert places.queries == [('Porto', 'de')]


def test_photon_results_become_labelled_places():
    features = [
        {'geometry': {'coordinates': [13.4189, 52.5017]},
         'properties': {'type': 'house', 'street': 'Oranienstraße', 'housenumber': '25', 'postcode': '10999',
                        'city': 'Berlin', 'state': 'Berlin', 'country': 'Germany', 'osm_type': 'N', 'osm_id': 1}},
        {'geometry': {'coordinates': [-8.611, 41.1496]},
         'properties': {'type': 'city', 'name': 'Porto', 'state': 'Porto', 'country': 'Portugal',
                        'osm_type': 'R', 'osm_id': 3372453}},
        {'geometry': {'coordinates': [10, 51]}, 'properties': {'type': 'country', 'name': 'Germany'}},
    ]
    assert to_places(features) == [BERLIN, {**PORTO, 'osm': 'R3372453'}]
    assert describe({'type': 'city', 'name': 'Springfield', 'state': 'Illinois', 'country': 'United States'}) \
        == 'Springfield, Illinois, United States'


async def test_edit_and_delete_with_claim_code(client):
    created = await (await post(client, '/api/worldlines', WORLDLINE)).json()
    code = created['claim_code']
    await login(client)

    # Pasted codes are forgiven spaces, capitals and a missing prefix.
    for variant in (code, f'  {code.upper()} ', code.removeprefix('wl-').replace('-', '')):
        response = await post(client, '/api/claim', {'code': variant})
        assert response.status == 200, variant
    opened = await response.json()
    assert opened['id'] == created['id'] and opened['status'] == 'approved'
    assert opened['birth'] == WORLDLINE['birth'] and 'claim_hash' not in opened

    # An edit replaces the worldline and stays on the map.
    edited = {**WORLDLINE, 'chapters': [WORLDLINE['chapters'][1]], 'code': code}
    response = await post(client, '/api/claim/save', edited)
    assert response.status == 200 and (await response.json())['status'] == 'approved'
    [public] = await (await client.get('/api/worldlines')).json()
    assert len(public['chapters']) == 1
    [item] = (await (await client.get('/admin/api/worldlines?status=approved')).json())['items']
    assert item['updated_at'] and item['reviewed_at'] is None

    # A rejected worldline stays rejected when its owner edits it.
    await post(client, f"/admin/api/worldlines/{created['id']}", {'status': 'rejected'})
    response = await post(client, '/api/claim/save', {**edited, 'chapters': WORLDLINE['chapters']})
    assert response.status == 200 and (await response.json())['status'] == 'rejected'
    assert await (await client.get('/api/worldlines')).json() == []
    [item] = (await (await client.get('/admin/api/worldlines?status=rejected')).json())['items']
    assert len(item['chapters']) == 2 and item['reviewed_at']

    # A worldline still waiting from before submissions were published goes on the map when edited.
    await post(client, f"/admin/api/worldlines/{created['id']}", {'status': 'pending'})
    response = await post(client, '/api/claim/save', edited)
    assert (await response.json())['status'] == 'approved'

    invalid = {**edited, 'birth': {**WORLDLINE['birth'], 'date': '2999'}}
    assert (await post(client, '/api/claim/save', invalid)).status == 400

    assert (await post(client, '/api/claim/delete', {'code': code})).status == 200
    assert (await post(client, '/api/claim', {'code': code})).status == 404
    counts = (await (await client.get('/admin/api/worldlines')).json())['counts']
    assert counts == {'pending': 0, 'approved': 0, 'rejected': 0}


async def test_wrong_claim_codes_are_limited(client):
    created = await (await post(client, '/api/worldlines', WORLDLINE)).json()
    wrong = 'wl-0000-0000-0000-0000-0000'
    statuses = [(await post(client, '/api/claim', {'code': wrong})).status for _ in range(10)]
    assert statuses == [404] * 10
    # Locked out, even with the right code, until the window passes.
    assert (await post(client, '/api/claim', {'code': created['claim_code']})).status == 429
    response = await client.post('/api/claim', json={'code': created['claim_code']}, headers={'Origin': 'https://evil.test'})
    assert response.status == 403


async def test_groups_admin_and_public_api(client):
    w1 = await (await post(client, '/api/worldlines', {**WORLDLINE, 'name': 'Freddie'})).json()
    w2 = await (await post(client, '/api/worldlines', {**WORLDLINE, 'name': 'Brian'})).json()
    assert await (await client.get('/api/groups')).json() == []

    # Only logged-in same-origin admin can manage groups.
    assert (await post(client, '/admin/api/groups', {'name': 'Queen'})).status == 401
    await login(client)
    assert (await client.post('/admin/api/groups', json={'name': 'Queen'}, headers={'Origin': 'https://evil.test'})).status == 403
    assert (await post(client, '/admin/api/groups', {'name': '   '})).status == 400
    assert (await post(client, '/admin/api/groups', {'name': 'https://spam.test'})).status == 400

    created = await (await post(client, '/admin/api/groups', {'name': 'Queen'})).json()
    assert created['group'] == {'id': 'queen', 'name': 'Queen', 'worldlines': []}
    # Duplicate group names (case-insensitive) are rejected.
    assert (await post(client, '/admin/api/groups', {'name': 'queen'})).status == 400
    # Empty groups stay out of the public filter list until at least one approved line is added.
    assert await (await client.get('/api/groups')).json() == []

    assert (await post(client, '/admin/api/groups/queen/members', {'worldline_id': w1['id'], 'member': True})).status == 200
    assert (await post(client, '/admin/api/groups/queen/members', {'worldline_id': w2['id'], 'member': True})).status == 200
    assert await (await client.get('/api/groups')).json() == [
        {'id': 'queen', 'name': 'Queen', 'worldlines': [w1['id'], w2['id']]},
    ]

    # Rejecting a worldline hides it from the public group; removing membership works too.
    await post(client, f"/admin/api/worldlines/{w2['id']}", {'status': 'rejected'})
    assert await (await client.get('/api/groups')).json() == [
        {'id': 'queen', 'name': 'Queen', 'worldlines': [w1['id']]},
    ]
    await post(client, '/admin/api/groups/queen/members', {'worldline_id': w1['id'], 'member': False})
    assert await (await client.get('/api/groups')).json() == []

    # Deleting a group keeps the worldlines themselves on the map.
    await post(client, '/admin/api/groups/queen/members', {'worldline_id': w1['id'], 'member': True})
    assert (await post(client, '/admin/api/groups/queen/delete', {})).status == 200
    assert await (await client.get('/api/groups')).json() == []
    assert [w['id'] for w in await (await client.get('/api/worldlines')).json()] == [w1['id']]
