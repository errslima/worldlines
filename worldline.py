"""Validation of submitted worldlines: an optional public name, a birth stay and other stays.

Dates are either a year ("1998") or an exact date ("1998-05-17"); an end of None means
"until now". Places come from the place search and carry a label, coordinates and their
precision (address or city). Stays may overlap and arrive in any order; they are stored
sorted by start, and static/assets/worldline.js turns them into the drawn path.
"""
import re
import unicodedata
from datetime import date

DATE = re.compile(r'^(\d{4})(?:-(\d{2})-(\d{2}))?$')
OSM_ID = re.compile(r'^[NWR]\d{1,20}$')
PRECISIONS = ('address', 'city')
EARLIEST_YEAR = 1880
MAX_CHAPTERS = 100
MAX_NAME = 40
# Bidirectional overrides and isolates could reorder the text around a name on the page.
BIDI_CONTROLS = dict.fromkeys(map(ord, '‪‫‬‭‮⁦⁧⁨⁩'))
LINK = re.compile(r'://|www\.|\.(com|net|org|info|biz|xyz|io|co|me|app|site|online|top|ru|link|ly)\b', re.I)


class Invalid(ValueError):
    pass


def date_span(value, field):
    """Return the first and last day a year or exact date can mean."""
    match = DATE.match(value) if isinstance(value, str) else None
    if not match:
        raise Invalid(f'{field}: enter a year or an exact date.')
    year = int(match[1])
    if year < EARLIEST_YEAR:
        raise Invalid(f'{field}: must be {EARLIEST_YEAR} or later.')
    if match[2]:
        try:
            first = last = date(year, int(match[2]), int(match[3]))
        except ValueError:
            raise Invalid(f'{field}: {value} is not a real date.') from None
    else:
        first, last = date(year, 1, 1), date(year, 12, 31)
    if first > date.today():
        raise Invalid(f'{field}: cannot be in the future.')
    return first, last


def clean_place(value, field):
    if not isinstance(value, dict):
        raise Invalid(f'{field}: choose a place from the suggestions.')
    label, lat, lon = value.get('label'), value.get('lat'), value.get('lon')
    if not isinstance(label, str) or not 0 < len(label.strip()) <= 300:
        raise Invalid(f'{field}: choose a place from the suggestions.')
    if type(lat) not in (int, float) or type(lon) not in (int, float) \
            or not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise Invalid(f'{field}: the place has no valid coordinates.')
    if value.get('precision') not in PRECISIONS:
        raise Invalid(f'{field}: choose an address or a city.')
    osm = value.get('osm')
    return {
        'label': label.strip(),
        'lat': round(float(lat), 6),
        'lon': round(float(lon), 6),
        'precision': value['precision'],
        'osm': osm if isinstance(osm, str) and OSM_ID.match(osm) else None,
    }


def clean_name(value):
    """The optional public name: trimmed, single-spaced, no control characters or links."""
    if value is None:
        return None
    if not isinstance(value, str):
        raise Invalid('Name: unexpected value.')
    text = ''.join(c for c in value.translate(BIDI_CONTROLS) if unicodedata.category(c) != 'Cc' or c.isspace())
    text = ' '.join(text.split())
    if len(text) > MAX_NAME:
        raise Invalid(f'Name: use at most {MAX_NAME} characters.')
    if LINK.search(text):
        raise Invalid('Name: links are not allowed.')
    return text or None


def clean_group_name(value):
    """An admin-defined group name: non-empty, up to MAX_NAME characters, no control characters or links."""
    name = clean_name(value)
    if not name:
        raise Invalid('Group name: enter a name.')
    return name


def group_slug(name):
    """URL-safe identifier derived from a group name (e.g. 'Spice Girls' -> 'spice-girls')."""
    ascii_text = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode()
    slug = re.sub(r'[^a-z0-9]+', '-', ascii_text.lower()).strip('-')[:40].strip('-')
    return slug or 'group'


def clean(data):
    """Return a normalised worldline or raise Invalid with a message for the visitor."""
    if not isinstance(data, dict) or not isinstance(data.get('birth'), dict):
        raise Invalid('Tell us when and where you were born.')
    public_name = clean_name(data.get('name'))
    birth = data['birth']
    birth_first, _ = date_span(birth.get('date'), 'Birth date')
    place = clean_place(birth.get('place'), 'Birth place')
    if 'until' not in birth:
        raise Invalid('Moved out: enter when you moved out of your birth place, or "still living there".')
    if birth['until'] is not None and date_span(birth['until'], 'Moved out')[1] < birth_first:
        raise Invalid('Moved out: cannot be before your birth date.')
    clean_birth = {'date': birth['date'], 'place': place, 'until': birth['until']}

    chapters = data.get('chapters')
    if not isinstance(chapters, list):
        raise Invalid('Unexpected request.')
    if len(chapters) > MAX_CHAPTERS:
        raise Invalid(f'Add at most {MAX_CHAPTERS} places.')
    result = []
    for number, chapter in enumerate(chapters, 1):
        name = f'Place {number}'
        if not isinstance(chapter, dict):
            raise Invalid(f'{name}: incomplete.')
        place = clean_place(chapter.get('place'), name)
        start_first, start_last = date_span(chapter.get('from'), f'{name}, from')
        end = chapter.get('to')
        end_last = date.today() if end is None else date_span(end, f'{name}, until')[1]
        if end_last < start_first:
            raise Invalid(f'{name}: ends before it starts.')
        if start_last < birth_first:
            raise Invalid(f'{name}: starts before your birth date.')
        result.append({'place': place, 'from': chapter['from'], 'to': end, 'start': start_first})
    result.sort(key=lambda chapter: chapter.pop('start'))
    return {'name': public_name, 'birth': clean_birth, 'chapters': result}
