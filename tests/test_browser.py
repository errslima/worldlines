"""Browser tests: worldline path rules (static/assets/worldline.js) and the add/admin flow.

Needs Chromium for Playwright: `uv run playwright install chromium-headless-shell`.
Skipped when it is missing.
"""
import base64
from datetime import date

import pytest
from playwright.async_api import async_playwright, expect

from admin import password_hash
from server import create_app

PORTO = {'label': 'Porto, Portugal', 'lat': 41.15, 'lon': -8.61, 'precision': 'city', 'osm': 'R1'}
BERLIN = {'label': 'Oranienstraße 25, 10999 Berlin, Germany', 'lat': 52.5, 'lon': 13.42, 'precision': 'address', 'osm': 'N2'}
ALGARVE = {'label': 'Praia da Rocha, Portimão, Portugal', 'lat': 37.12, 'lon': -8.54, 'precision': 'city', 'osm': 'N3'}
NOW = 2026.9


class FakePlaces:
    async def search(self, query, language=None):
        words = query.casefold().split()
        return [p for p in (PORTO, BERLIN, ALGARVE) if all(w in p['label'].casefold() for w in words)]

    async def close(self):
        pass


@pytest.fixture
async def site(aiohttp_server, monkeypatch):
    monkeypatch.delenv('WORLDLINES_ORIGIN', raising=False)
    monkeypatch.setenv('WORLDLINES_ADMIN_PASSWORD_HASH', password_hash('local-test-only'))
    server = await aiohttp_server(create_app(':memory:', FakePlaces()))
    return str(server.make_url('/'))


@pytest.fixture
async def browser():
    async with async_playwright() as playwright:
        try:
            # Software WebGL for the map.
            browser = await playwright.chromium.launch(
                args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        except Exception as error:
            pytest.skip(f'Chromium for Playwright is not installed: {error}')
        yield browser
        await browser.close()


async def path_of(page, entry):
    return await page.evaluate(
        '([entry, now]) => WorldlinePath.path(entry, now).map(([t, place]) => [Math.round(t * 1000) / 1000, place.label])',
        [entry, NOW])


async def test_path_rules(site, browser):
    page = await browser.new_page()
    await page.goto(site + 'add/')
    holiday = {'place': ALGARVE, 'from': '2010-07-01', 'to': '2010-07-14'}
    berlin = {'place': BERLIN, 'from': '2006', 'to': None}
    entry = {'birth': {'date': '1988', 'place': PORTO, 'until': '2006'}, 'chapters': [holiday, berlin]}
    # "until 2006" and "from 2006" overlap during 2006: the newer stay wins from its start.
    # The holiday inside the Berlin stay pulls the line away and back.
    expected = [
        [1988, PORTO['label']], [2006, PORTO['label']],
        [2006, BERLIN['label']], [2010.496, BERLIN['label']],
        [2010.496, ALGARVE['label']], [2010.534, ALGARVE['label']],
        [2010.534, BERLIN['label']], [NOW, BERLIN['label']],
    ]
    assert await path_of(page, entry) == expected
    # Input order does not matter.
    assert await path_of(page, {**entry, 'chapters': [berlin, holiday]}) == expected

    # A gap between stays becomes a straight travel segment (no stops inside it).
    gap = {'birth': {'date': '1988', 'place': PORTO, 'until': '1990'},
           'chapters': [{'place': BERLIN, 'from': '1995', 'to': None}]}
    assert await path_of(page, gap) == [
        [1988, PORTO['label']], [1991, PORTO['label']], [1995, BERLIN['label']], [NOW, BERLIN['label']]]

    # Equal starts: the shorter stay wins while it lasts.
    tie = {'birth': {'date': '2000', 'place': PORTO, 'until': None},
           'chapters': [{'place': ALGARVE, 'from': '2000', 'to': '2000-01-31'}]}
    assert await path_of(page, tie) == [
        [2000, ALGARVE['label']], [2000.085, ALGARVE['label']], [2000.085, PORTO['label']], [NOW, PORTO['label']]]


async def pick_place(page, field, query, option_text):
    await field.click()
    await field.fill(query)
    option = page.locator('[role=option]', has_text=option_text).first
    await option.wait_for(timeout=5000)
    await option.dispatch_event('mousedown')


async def line_pixel(page):
    """Where the (only) worldline's hotspot is drawn on screen, found in a screenshot by its colour."""
    shot = await page.screenshot()
    return await page.evaluate('''async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      const style = getComputedStyle(document.documentElement);
      const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.trim().slice(i, i + 2), 16));
      // On the light page the present marker's core is the line's opaque colour.
      const colors = [1, 2, 3, 4, 5, 6].map((n) => rgb(style.getPropertyValue(`--line-${n}`)));
      const top = document.getElementById('map').getBoundingClientRect().top + 60;  // below the year
      // Every pixel: the marker is a pinpoint only a few pixels across.
      for (let y = Math.ceil(top) + 5; y < image.height; y++) {
        for (let x = 0; x < image.width; x++) {
          const i = (y * image.width + x) * 4;
          if (colors.some((c) => c.every((v, k) => Math.abs(v - data[i + k]) < 6))) return [x, y];
        }
      }
      return null;
    }''', base64.b64encode(shot).decode())


async def test_add_edit_and_line_page(site, browser):
    # Reduced motion: no rotation and the "now" plane stays at today, so the whole line is solid.
    context = await browser.new_context(accept_downloads=True, reduced_motion='reduce')
    await context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=site.rstrip('/'))
    page = await context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.goto(site)
    await page.get_by_role('button', name='Menu').click()
    await page.get_by_role('link', name='Add my worldline').click()

    # An empty form names the first problem; fixing fields clears the marks.
    await page.get_by_role('button', name='Add my worldline').click()
    await expect(page.locator('#form-error')).to_contain_text('birth')

    await page.get_by_label('Name to show').fill('Ana')
    await page.get_by_label('Birth date').fill('1988')
    await pick_place(page, page.get_by_label('Birth place'), 'Porto', 'Porto, Portugal')
    await page.get_by_label('Moved out').fill('2006')

    # Holiday first, home second: order does not matter.
    first = page.locator('.chapter').nth(0)
    assert await first.get_by_label('From').input_value() == '2006'  # starts where the birth stay ended
    await pick_place(page, first.get_by_label('Address or city'), 'Rocha', 'Praia da Rocha')
    await first.locator('.date-field .link').first.click()
    await first.get_by_label('From').fill('2010-07-01')
    await first.locator('.date-field .link').nth(1).click()
    await first.get_by_label('Until', exact=True).fill('2010-07-14')

    await page.get_by_role('button', name='Add another place').click()
    second = page.locator('.chapter').nth(1)
    await pick_place(page, second.get_by_label('Address or city'), 'Berlin', 'Oranienstraße 25')
    assert await second.get_by_label('From').input_value() == '2010-07-14'  # where the previous place ended
    await second.locator('.date-field .link').first.click()  # back to "year only"
    await second.get_by_label('From').fill('2006')
    await second.get_by_label('Until now').check()

    # An untouched extra row is ignored.
    await page.get_by_role('button', name='Add another place').click()
    assert await page.locator('[aria-invalid=true]').count() == 0
    await expect(page.locator('#form-error')).to_be_hidden()
    assert await page.locator('#preview-empty').is_hidden()

    await page.get_by_role('button', name='Add my worldline').click()
    await expect(page.locator('#done')).to_be_visible()
    code = await page.locator('#claim-code').inner_text()
    public_id = await page.locator('#public-id').inner_text()
    await expect(page.get_by_role('link', name='See your worldline')).to_have_attribute(
        'href', site + 'line/' + public_id)
    await page.get_by_role('button', name='Copy').click()
    await expect(page.locator('#saved-status')).to_have_text('Copied to the clipboard.')
    assert await page.evaluate('navigator.clipboard.readText()') == code
    async with page.expect_download() as download:
        await page.get_by_role('button', name='Download as text file').click()
    saved = open(await (await download.value).path()).read()
    assert code in saved and site + 'line/' + public_id in saved

    # Published right away: the admin page lists it as approved, with nothing waiting.
    await page.goto(site + 'admin/')
    await page.get_by_label('Password').fill('local-test-only')
    await page.get_by_role('button', name='Log in').click()
    await expect(page.locator('.items')).to_contain_text('No pending worldlines.')
    await page.get_by_role('tab', name='Approved').click()
    item = page.locator('.item')
    await expect(item).to_have_count(1)
    await expect(item.locator('.timeline li')).to_have_count(3)
    await expect(item.locator('.timeline li').first).to_contain_text('1988 – 2006')

    [public] = await page.evaluate("fetch('../api/worldlines').then(r => r.json())")
    assert public['birth']['until'] == '2006'
    assert [c['from'] for c in public['chapters']] == ['2006', '2010-07-01']

    # The front-page map picks up the worldline. With reduced motion the plane stays at today.
    await page.goto(site)
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '1')
    await expect(page.locator('#map canvas')).to_have_count(1)  # deck.gl's
    await expect(page.locator('#year')).to_have_text(str(date.today().year))
    await expect(page.locator('#timeline')).to_be_visible()
    await page.locator('#scrub').fill('0')
    await expect(page.locator('#year')).to_have_text('1988')
    await page.locator('#scrub').fill('1000')
    await expect(page.locator('#year')).to_have_text(str(date.today().year))
    await page.wait_for_timeout(500)

    # "Keep the map still" toggles and is remembered.
    toggle = page.get_by_role('button', name='Keep the map still')
    await expect(toggle).to_have_attribute('aria-pressed', 'false')
    await toggle.click()
    await expect(toggle).to_have_attribute('aria-pressed', 'true')
    await page.reload()
    await expect(page.get_by_role('button', name='Keep the map still')).to_have_attribute('aria-pressed', 'true')
    await page.get_by_role('button', name='Keep the map still').click()
    await page.wait_for_timeout(800)

    # Clicking the line opens its own page, which shows it alone; a button leads back.
    point = await line_pixel(page)
    assert point, 'the worldline was not drawn'
    await page.mouse.move(*point)
    await expect(page.locator('#map canvas')).to_have_css('cursor', 'pointer')
    await page.mouse.click(*point)
    await expect(page).to_have_url(site + 'line/' + public_id, timeout=15000)
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '1')
    await expect(page.locator('#missing')).to_be_hidden()
    await expect(page.locator('#line-name')).to_have_text('Ana')
    await expect(page).to_have_title('Ana · The worldlines project')
    await page.get_by_role('link', name='All worldlines').click()
    await expect(page).to_have_url(site, timeout=15000)

    await page.goto(site + 'line/0000000000')
    await expect(page.locator('#missing')).to_have_text('This worldline is not on the map.')
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '0')
    await expect(page.locator('#timeline')).to_be_hidden()

    # Edit with the claim code: the form opens filled in; saved changes stay on the map.
    await page.goto(site)
    await page.get_by_role('button', name='Menu').click()
    await page.get_by_role('link', name='Edit my worldline').click()
    await page.get_by_label('Claim code').fill('wrong')
    await page.get_by_role('button', name='Open my worldline').click()
    await expect(page.locator('#claim-error')).to_have_text('No worldline matches this claim code.')
    await page.get_by_label('Claim code').fill(code)
    await page.get_by_role('button', name='Open my worldline').click()
    await expect(page.locator('#form-lead')).to_contain_text('It is on the map now.')
    assert await page.get_by_label('Birth place').input_value() == PORTO['label']
    assert await page.get_by_label('Name to show').input_value() == 'Ana'
    assert await page.get_by_label('Moved out').input_value() == '2006'
    chapters = page.locator('.chapter')
    await expect(chapters).to_have_count(2)
    assert await chapters.nth(0).get_by_label('Until now').is_checked()  # Berlin, stored first
    await chapters.nth(1).get_by_role('button', name='Remove').click()  # the holiday
    await page.get_by_role('button', name='Save changes').click()
    await expect(page.locator('#edited-title')).to_have_text('Your changes have been saved')
    await expect(page.locator('#edited-lead')).to_have_text('They are on the map now.')
    await expect(page.get_by_role('link', name='See your worldline')).to_have_attribute(
        'href', site + 'line/' + public_id)

    await page.goto(site + 'admin/')
    await page.get_by_role('tab', name='Approved').click()
    item = page.locator('.item')
    await expect(item.locator('header time')).to_contain_text('Edited')
    await expect(item.locator('.timeline li')).to_have_count(2)

    await page.goto(site + 'edit/')
    await page.get_by_label('Claim code').fill(code)
    await page.get_by_role('button', name='Open my worldline').click()
    await expect(page.locator('#form-lead')).to_contain_text('It is on the map now.')
    page.once('dialog', lambda dialog: dialog.accept())
    await page.get_by_role('button', name='Delete my worldline').click()
    await expect(page.locator('#edited-title')).to_have_text('Your worldline has been deleted')
    assert errors == []


async def test_completed_worldline_stops_at_end_date(site, browser):
    context = await browser.new_context(reduced_motion='reduce')
    page = await context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.goto(site)
    created = await page.evaluate('''async ([porto, berlin]) => {
      const response = await fetch('api/worldlines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Joyce',
          birth: { date: '1882-02-02', place: porto, until: '1904-10-08' },
          chapters: [{ place: berlin, from: '1920-07-08', to: '1941-01-13' }],
          website: '',
        }),
      });
      return response.json();
    }''', [PORTO, BERLIN])

    await page.goto(site)
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '1')
    await expect(page.locator('#year-start')).to_have_text('1882')
    await expect(page.locator('#year-end')).to_have_text(str(date.today().year))
    await page.wait_for_timeout(300)
    # At today (long after 1941), the present marker is off, though the past path remains below.
    assert await line_pixel(page) is None
    # Scrubbing into their lifetime lights up the present marker on the plane.
    await page.locator('#scrub').fill('300')
    await page.wait_for_timeout(200)
    assert await line_pixel(page) is not None

    # On the worldline's own page, the timeline frames its actual lifespan (1882 to 1941).
    await page.goto(site + 'line/' + created['id'])
    await expect(page.locator('#year-start')).to_have_text('1882')
    await expect(page.locator('#year-end')).to_have_text('1941')
    await expect(page.locator('#year')).to_have_text('1941')
    await page.wait_for_timeout(300)
    assert await line_pixel(page) is not None
    assert errors == []


async def test_filter_groups_and_anonymous_lines(site, browser):
    context = await browser.new_context(reduced_motion='reduce')
    page = await context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.goto(site)

    ids = await page.evaluate('''async ([porto, berlin, algarve]) => {
      const add = async (name, birthYear, place) => {
        const res = await fetch('api/worldlines', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            birth: { date: birthYear, place, until: null },
            chapters: [],
            website: '',
          }),
        });
        return (await res.json()).id;
      };
      return {
        freddie: await add('Freddie Mercury', '1946', porto),
        melb: await add('Mel B', '1975', berlin),
        anon: await add(null, '1999', algarve),
      };
    }''', [PORTO, BERLIN, ALGARVE])

    # Create two groups in /admin/ and assign their members.
    await page.goto(site + 'admin/')
    await page.get_by_label('Password').fill('local-test-only')
    await page.get_by_role('button', name='Log in').click()
    for group_name in ('Queen', 'Spice Girls'):
        await page.get_by_label('New group name').fill(group_name)
        await page.get_by_role('button', name='Create group').click()
        await expect(page.locator('#groups-bar')).to_contain_text(group_name)
    await page.get_by_role('tab', name='Approved').click()
    await page.locator('.item', has_text='Freddie Mercury').get_by_role('button', name='Queen').click()
    await page.locator('.item', has_text='Mel B').get_by_role('button', name='Spice Girls').click()
    await expect(page.locator('#groups-bar')).to_contain_text('Queen(1)')
    await expect(page.locator('#groups-bar')).to_contain_text('Spice Girls(1)')

    # Open the hamburger menu -> Filter, check anonymous formatting, additive toggles and Clear selection.
    await page.goto(site)
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '3')
    await expect(page.locator('#year-start')).to_have_text('1946')
    await page.get_by_role('button', name='Menu').click()
    await page.get_by_role('button', name='Filter').click()
    await expect(page.locator('#filter')).to_be_visible()
    await expect(page.locator('#filter-list')).to_contain_text(f"{ids['anon']} (anonymous)")

    # Toggle Spice Girls -> narrows to 1 line (born 1975) and updates URL.
    await page.locator('#filter-groups').get_by_role('button', name='Spice Girls').click()
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '1')
    await expect(page.locator('#year-start')).to_have_text('1975')
    await expect(page.locator('#filter-pill')).to_have_text('Spice Girls')
    assert 'group=spice-girls' in page.url

    # Additively toggle Queen -> shows 2 lines (Spice Girls + Queen, earliest 1946).
    await page.locator('#filter-groups').get_by_role('button', name='Queen').click()
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '2')
    await expect(page.locator('#year-start')).to_have_text('1946')

    # Additively check the anonymous line -> shows all 3.
    await page.locator('.filter-item', has_text=f"{ids['anon']} (anonymous)").click()
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '3')

    # Clear selection resets everything cleanly.
    await page.get_by_role('button', name='Clear selection').click()
    await expect(page.locator('#filter-clear')).to_be_hidden()
    await expect(page.locator('#filter-pill')).to_be_hidden()
    assert 'group=' not in page.url and 'lines=' not in page.url
    assert errors == []


async def test_speed_buttons_play_at_chosen_speed(site, browser):
    # Reduced motion: starts paused at today, so choosing a speed visibly starts playback.
    context = await browser.new_context(reduced_motion='reduce')
    page = await context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.goto(site)
    await page.evaluate('''async (porto) => {
      await fetch('api/worldlines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ birth: { date: '1990', place: porto, until: null }, chapters: [], website: '' }),
      });
    }''', PORTO)
    await page.goto(site)
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '1')
    speeds = page.get_by_role('group', name='Animation speed')
    normal, double, triple = (speeds.get_by_role('button', name=n) for n in (
        'Play at normal speed', 'Play at 2× speed', 'Play at 3× speed'))
    await expect(normal).to_have_attribute('aria-pressed', 'true')
    await expect(page.locator('#play-pause')).to_have_attribute('aria-label', 'Play animation')

    await triple.click()
    await expect(triple).to_have_attribute('aria-pressed', 'true')
    await expect(normal).to_have_attribute('aria-pressed', 'false')
    await expect(page.locator('#play-pause')).to_have_attribute('aria-label', 'Pause animation')
    # Playing from today restarts the sweep at the earliest birth.
    await expect(page.locator('#scrub')).not_to_have_value('1000')

    # Pausing keeps the chosen speed; 1× goes back to normal speed and plays again.
    await page.locator('#play-pause').click()
    await expect(page.locator('#play-pause')).to_have_attribute('aria-label', 'Play animation')
    await expect(triple).to_have_attribute('aria-pressed', 'true')
    await normal.click()
    await expect(normal).to_have_attribute('aria-pressed', 'true')
    await expect(double).to_have_attribute('aria-pressed', 'false')
    await expect(page.locator('#play-pause')).to_have_attribute('aria-label', 'Pause animation')
    assert errors == []


async def test_dark_by_default_with_light_mode_in_the_menu(site, browser):
    # Dark even when the device prefers light; the menu's switch picks light and it is remembered.
    context = await browser.new_context(color_scheme='light', reduced_motion='reduce')
    page = await context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.goto(site)
    bg = 'getComputedStyle(document.body).backgroundColor'
    assert await page.locator('html').get_attribute('data-theme') == 'dark'
    assert await page.evaluate(bg) == 'rgb(11, 14, 20)'

    await page.get_by_role('button', name='Menu').click()
    switch = page.get_by_role('button', name='Dark mode')
    await expect(switch).to_have_attribute('aria-pressed', 'true')
    await switch.click()
    await expect(switch).to_have_attribute('aria-pressed', 'false')
    await expect(page.locator('html')).to_have_attribute('data-theme', 'light')
    assert await page.evaluate(bg) == 'rgb(244, 241, 234)'

    await page.reload()
    await expect(page.locator('html')).to_have_attribute('data-theme', 'light')
    await page.goto(site + 'add/')
    await expect(page.locator('html')).to_have_attribute('data-theme', 'light')

    await page.goto(site)
    await page.get_by_role('button', name='Menu').click()
    await page.get_by_role('button', name='Dark mode').click()
    await expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
    assert errors == []


async def test_frosted_glass_prototype_is_opt_in(site, browser):
    # ?glass=1 draws the past on blurred canvases under the map; without it, one canvas as before.
    page = await browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.goto(site)
    await page.evaluate('''async (porto) => {
      await fetch('api/worldlines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ birth: { date: '1950', place: porto, until: null }, chapters: [], website: '' }),
      });
    }''', PORTO)
    await page.goto(site)
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '1')
    assert await page.locator('#map canvas').count() == 1

    await page.goto(site + '?glass=1')
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '1')
    await expect(page.locator('#map canvas.glass')).to_have_count(3)
    await page.wait_for_timeout(500)
    filters = await page.eval_on_selector_all('#map canvas.glass', 'cs => cs.map((c) => c.style.filter)')
    assert filters[0] == '' and all(f.startswith('blur(') for f in filters[1:])
    # The filter keeps the switch in the URL.
    await page.get_by_role('button', name='Menu').click()
    assert 'glass=1' in page.url
    assert errors == []


async def test_trail_prototype_draws_without_errors(site, browser):
    # ?trail=1 only changes the glow's shading, on the one canvas; the filter keeps it in the URL.
    page = await browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.goto(site)
    await page.evaluate('''async (porto) => {
      await fetch('api/worldlines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ birth: { date: '1950', place: porto, until: null }, chapters: [], website: '' }),
      });
    }''', PORTO)
    await page.goto(site + '?trail=1')
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '1')
    await page.wait_for_timeout(500)
    assert await page.locator('#map canvas').count() == 1
    await page.get_by_role('button', name='Menu').click()
    assert 'trail=1' in page.url
    assert errors == []


async def test_land_veil_draws_without_errors(site, browser):
    # The land veil over the past draws on the one canvas, without errors.
    page = await browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.goto(site)
    await page.evaluate('''async (porto) => {
      await fetch('api/worldlines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ birth: { date: '1950', place: porto, until: null }, chapters: [], website: '' }),
      });
    }''', PORTO)
    await page.goto(site)
    await expect(page.locator('#map')).to_have_attribute('data-worldlines', '1')
    await page.wait_for_timeout(500)
    assert await page.locator('#map canvas').count() == 1
    assert errors == []
