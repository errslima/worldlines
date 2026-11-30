"""Place search through Photon (komoot's open-source geocoder over OpenStreetMap data).

Searches go through this server so browsers only talk to 1f517.com, results are cached,
and the public Photon instance gets a small, identified, rate-limited request stream.
"""
import re
import time
from collections import OrderedDict, deque

import aiohttp

PHOTON_URL = 'https://photon.komoot.io/api/'
USER_AGENT = 'worldlines (https://1f517.com/worldlines/)'
LANGUAGES = ('en', 'de', 'fr')
# Photon result type -> precision we store. Regions and countries are too coarse.
PRECISION = {
    'house': 'address', 'street': 'address', 'other': 'address',
    'locality': 'city', 'district': 'city', 'city': 'city',
}
OSM_TYPE = re.compile(r'^[NWR]$')
MAX_RESULTS = 6
CACHE_SIZE = 2000
CACHE_SECONDS = 24 * 3600
UPSTREAM_PER_SECOND = 5


class PlacesUnavailable(Exception):
    pass


def describe(props):
    street = ' '.join(filter(None, (props.get('street'), props.get('housenumber'))))
    town = ' '.join(filter(None, (props.get('postcode'), props.get('city'))))
    parts = [props.get('name'), street, town]
    if PRECISION.get(props.get('type')) == 'city':
        parts.append(props.get('state'))
    parts.append(props.get('country'))
    seen, label = set(), []
    for part in parts:
        if part and part.casefold() not in seen:
            seen.add(part.casefold())
            label.append(part)
    return ', '.join(label)


def to_places(features):
    places, seen = [], set()
    for feature in features:
        props = feature.get('properties') or {}
        precision = PRECISION.get(props.get('type'))
        coordinates = (feature.get('geometry') or {}).get('coordinates') or []
        label = describe(props)
        osm_type, osm_id = str(props.get('osm_type', '')), str(props.get('osm_id', ''))
        osm = osm_type + osm_id if OSM_TYPE.match(osm_type) and osm_id.isdigit() else None
        # Photon can return one OSM object twice under different labels.
        if not precision or len(coordinates) != 2 or not label or label in seen or osm in seen:
            continue
        seen.update(filter(None, (label, osm)))
        places.append({
            'label': label,
            'lat': coordinates[1],
            'lon': coordinates[0],
            'precision': precision,
            'osm': osm,
        })
        if len(places) == MAX_RESULTS:
            break
    return places


class Places:
    def __init__(self, url=PHOTON_URL):
        self.url = url
        self.session = None
        self.cache = OrderedDict()
        self.calls = deque()

    async def close(self):
        if self.session:
            await self.session.close()

    async def fetch(self, params):
        if self.session is None:
            self.session = aiohttp.ClientSession(
                headers={'User-Agent': USER_AGENT}, timeout=aiohttp.ClientTimeout(total=5))
        async with self.session.get(self.url, params=params) as response:
            if response.status != 200:
                raise PlacesUnavailable(f'Photon returned {response.status}')
            return (await response.json(content_type=None)).get('features') or []

    async def search(self, query, language=None):
        key = (query.casefold(), language)
        hit = self.cache.get(key)
        if hit and hit[0] > time.monotonic():
            self.cache.move_to_end(key)
            return hit[1]
        now = time.monotonic()
        while self.calls and self.calls[0] < now - 1:
            self.calls.popleft()
        if len(self.calls) >= UPSTREAM_PER_SECOND:
            raise PlacesUnavailable('local upstream limit')
        self.calls.append(now)
        params = {'q': query, 'limit': '12'}
        if language in LANGUAGES:
            params['lang'] = language
        try:
            places = to_places(await self.fetch(params))
        except (aiohttp.ClientError, TimeoutError, ValueError) as error:
            raise PlacesUnavailable(str(error)) from error
        self.cache[key] = (now + CACHE_SECONDS, places)
        while len(self.cache) > CACHE_SIZE:
            self.cache.popitem(last=False)
        return places
