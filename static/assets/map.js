// Front page: approved worldlines rising through time, cut by a moving "now" plane that carries
// the world. Time runs upward as altitude (deck.gl). There's no ground map: MapLibre only hosts
// the camera, and the plane is the whole world drawn as see-through country borders and
// coastlines (Natural Earth, assets/world.json). By default the camera stays put and the plane
// rises from the earliest birth to today; "Keep the map still" holds the plane at mid-height and
// slides the worldlines down through it instead. The past is solid, the future faint, and where
// each line meets the plane (the present) glows as a hotspot.
// Clicking a line opens its own page (line/<id>), where this same script shows that line alone.
(() => {
  // The site root, from this script's own URL (assets/map.js), so it works from any page depth.
  const ROOT = new URL('../', document.currentScript.src);
  const single = location.pathname.match(/\/line\/([0-9a-z]{10})$/)?.[1];
  const ATTRIBUTION = 'Borders and coastlines: <a href="https://www.naturalearthdata.com/">Natural Earth</a>';
  const PITCH = 55;
  // One cycle: the plane sweeps up to today, holds there, then fades out and back in at the start.
  const SWEEP_MS = 14000;
  const HOLD_MS = 3000;
  const FADE_MS = 600;
  const IDLE_MS = 8000;
  const PULSE_MS = 2400;
  // The hotspot: how far either side of the present a line glows.
  const HOTSPOT_YEARS = 1;
  // With the map kept still, the plane sits halfway up the (invisible) box the view fits.
  const STILL_HEIGHT = .5;
  const STILL_KEY = 'worldlines-map-still';
  const EARTH = 6378137;
  // Shown until worldlines load, or if there are none: Europe and the Atlantic.
  const DEFAULT_AREA = [[-30, 20], [40, 65]];

  const container = document.getElementById('map');
  const yearLabel = document.getElementById('year');
  const stillToggle = document.getElementById('still');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const darkScheme = matchMedia('(prefers-color-scheme: dark)');

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.trim().slice(i, i + 2), 16));
  const mix = (color, other, k) => color.map((v, i) => Math.round(v + (other[i] - v) * k));

  function readTokens() {
    const style = getComputedStyle(document.documentElement);
    const v = (name) => style.getPropertyValue(name).trim();
    return {
      background: v('--bg'),
      planeBorder: rgb(v('--map-plane-border')),
      lines: [1, 2, 3, 4, 5, 6].map((n) => rgb(v(`--line-${n}`))),
    };
  }

  const toMercator = ([lon, lat]) => [lon * Math.PI / 180 * EARTH, Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * EARTH];
  const toLngLat = ([x, y]) => [x / EARTH * 180 / Math.PI, (2 * Math.atan(Math.exp(y / EARTH)) - Math.PI / 2) * 180 / Math.PI];

  // The view fits an invisible box: a square floor (in Web Mercator metres) around all places,
  // as tall as it is wide, with time from the earliest birth (bottom) to today (top).
  function buildScene(worldlines) {
    const shown = worldlines.map((worldline) => ({ ...worldline, path: WorldlinePath.path(worldline) })).filter((w) => w.path.length);
    const paths = shown.map((w) => w.path);
    const places = paths.flat().map(([, place]) => [place.lon, place.lat]);
    const points = (places.length ? places : DEFAULT_AREA).map(toMercator);
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    const centre = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 2000) * 1.25;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
      .map(([dx, dy]) => toLngLat([centre[0] + dx * side / 2, centre[1] + dy * side / 2]));
    const now = WorldlinePath.now();
    const t0 = Math.min(now - 1, ...paths.map((path) => path[0][0]));
    const lines = paths.map((path) => path.map(([t, place]) => ({ t: (t - t0) / (now - t0), lon: place.lon, lat: place.lat })));
    // A line's colour follows its place among all worldlines (index, oldest first), so it keeps it
    // on its own page and as others are added.
    return { centre: toLngLat(centre), side, corners, lines, ids: shown.map((w) => w.id), colors: shown.map((w) => w.index), t0, now };
  }

  // Altitude at height h (0 is the box's floor, 1 its top) above a point. deck.gl altitudes are
  // real metres, which Mercator enlarges by 1/cos(latitude) at each point; scaling by
  // cos(latitude) keeps the plane flat even when it spans the world.
  const altitude = (h, lat) => h * scene.side * Math.cos(lat * Math.PI / 180);

  let tokens = readTokens();
  let scene = buildScene([]);
  let theme = 0;

  // MapLibre normally won't zoom out past the world filling the screen vertically (worse when
  // pitched), which leaves a world-sized box too big to fit. Only keep the centre on the map.
  const looseConstrain = (center, zoom) => ({
    center: new maplibregl.LngLat(Math.max(-180, Math.min(180, center.lng)), Math.max(-80, Math.min(80, center.lat))),
    zoom: Math.max(-2, Math.min(22, zoom)),
  });

  // No ground map: an empty style with just the page background.
  const mapStyle = () => ({
    version: 8,
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': tokens.background } }],
  });

  maplibregl.setWorkerUrl(new URL('assets/vendor/maplibre-gl-csp-worker.js', ROOT).href);
  const map = new maplibregl.Map({
    container,
    style: mapStyle(),
    center: scene.centre,
    zoom: 2,
    // Worldlines can span continents: allow zooming out past one world width, and draw a
    // single world so deck.gl doesn't repeat it.
    minZoom: -2,
    renderWorldCopies: false,
    transformConstrain: looseConstrain,
    pitch: PITCH,
    maxPitch: 70,
    attributionControl: { compact: true, customAttribution: ATTRIBUTION },
  });

  // On the front page every line, its hotspot, marker and halo open that line's own page.
  const picked = (info) => info.object && scene.ids[info.layer.id === 'future' ? info.index : info.object.index];
  const overlay = new deck.MapboxOverlay({
    interleaved: false,
    layers: [],
    pickingRadius: 8,
    onHover: (info) => { map.getCanvas().style.cursor = picked(info) ? 'pointer' : ''; },
    onClick: (info) => {
      const id = picked(info);
      if (id) location.href = new URL(`line/${id}`, ROOT).href;
    },
  });
  map.addControl(overlay);

  // The world on the plane: borders and coastlines, loaded once. Each point's z is cos(latitude),
  // so the layer's modelMatrix (a z scale) lifts the whole world to the plane's height without
  // rebuilding 100,000 points every frame.
  let world = [];
  fetch(new URL('assets/world.json', ROOT))
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null)
    .then((data) => {
      if (!data) return;
      const path = (flat) => {
        const points = [];
        for (let i = 0; i < flat.length; i += 2) points.push([flat[i], flat[i + 1], Math.cos(flat[i + 1] * Math.PI / 180)]);
        return points;
      };
      world = [...data.borders, ...data.coasts].map(path);
    });

  // The box's screen extent at a zoom and bearing, measured with deck.gl's projection
  // (perspective makes a tall box's top loom large, so it can't be computed from the floor).
  function extent(zoom, bearing, width, height) {
    const viewport = new deck.WebMercatorViewport({
      width, height, zoom, bearing, pitch: PITCH, longitude: scene.centre[0], latitude: scene.centre[1],
    });
    const points = [0, 1].flatMap((t) => scene.corners.map(([lon, lat]) => viewport.project([lon, lat, altitude(t, lat)])));
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    return { width: Math.max(...xs) - Math.min(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }

  // Zoom in as far as the box still fits at every bearing, then centre its middle, not its floor.
  function fit() {
    const width = container.clientWidth, height = container.clientHeight;
    const fits = (zoom) => [0, 15, 30, 45, 60, 75].every((bearing) => {
      const e = extent(zoom, bearing, width, height);
      return e.width <= width * .9 && e.bottom - e.top <= height * .85;
    });
    let low = -2, high = 20;
    for (let i = 0; i < 30; i++) {
      const mid = (low + high) / 2;
      if (fits(mid)) low = mid; else high = mid;
    }
    const e = extent(low, 0, width, height);
    map.jumpTo({
      center: scene.centre,
      zoom: low,
      pitch: PITCH,
      padding: { top: Math.max(0, height - e.top - e.bottom), bottom: 0, left: 0, right: 0 },
    });
  }

  // Where a line is at time s, or null before its birth. After its last stop it stays there.
  function placeAt(line, s) {
    if (s < line[0].t) return null;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      if (s <= b.t) {
        const k = b.t === a.t ? 1 : (s - a.t) / (b.t - a.t);
        return { t: s, lon: a.lon + (b.lon - a.lon) * k, lat: a.lat + (b.lat - a.lat) * k };
      }
    }
    const last = line[line.length - 1];
    return { t: s, lon: last.lon, lat: last.lat };
  }

  // The stretch of a line between two times, or null if it doesn't exist then.
  function stretch(line, from, to) {
    from = Math.max(from, line[0].t);
    to = Math.min(to, line[line.length - 1].t);
    if (from >= to) return null;
    return [placeAt(line, from), ...line.filter((p) => p.t > from && p.t < to), placeAt(line, to)];
  }

  // s: the present, 0 (earliest birth) to 1 (today). h: the plane's height in the box; equal to s
  // when the plane moves, STILL_HEIGHT when it is still and the lines slide down by s - h instead.
  function layers(s, h, fade, pulse) {
    const { lines } = scene;
    const dark = darkScheme.matches;
    const lift = h - s;
    const at = (p) => [p.lon, p.lat, altitude(p.t + lift, p.lat)];
    const base = (index) => tokens.lines[scene.colors[index] % tokens.lines.length];
    const color = (index, alpha) => [...base(index), alpha];
    // The hotspot is brighter than the line: lighter in dark mode, deeper on the light page.
    const hot = (index, alpha) => [...mix(base(index), dark ? [255, 255, 255] : [0, 0, 0], dark ? .45 : .15), alpha];
    // billboard: face the camera, so vertical stretches (staying in one place) stay visible.
    const pixels = { widthUnits: 'pixels', capRounded: true, jointRounded: true, billboard: true };
    const common = { opacity: fade, pickable: !single, updateTriggers: { getColor: theme, getFillColor: theme, getLineColor: theme } };
    const span = HOTSPOT_YEARS / (scene.now - scene.t0);
    const present = lines.map((line, index) => {
      const point = placeAt(line, s);
      if (!point) return null;
      const near = stretch(line, s - span, s + span);
      return { index, marker: at(point), path: [...line.filter((p) => p.t < s).map(at), at(point)], hot: near && near.map(at) };
    }).filter(Boolean);
    const hotspots = present.filter((d) => d.hot);
    return [
      new deck.PathLayer({
        id: 'past', data: present, getPath: (d) => d.path,
        getColor: (d) => color(d.index, 190), getWidth: 3, ...pixels, ...common,
      }),
      // The plane: the world's borders and coastlines at half the worldlines' opacity.
      new deck.PathLayer({
        id: 'plane', data: world, getPath: (d) => d,
        modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, h * scene.side, 0, 0, 0, 0, 1],
        getColor: [...tokens.planeBorder, 128], getWidth: 1, ...pixels, ...common, pickable: false,
      }),
      new deck.PathLayer({
        id: 'future', data: lines, getPath: (line) => line.map(at),
        getColor: (_, { index }) => color(index, 70), getWidth: 2, ...pixels, ...common,
      }),
      new deck.PathLayer({
        id: 'hotspot-glow', data: hotspots, getPath: (d) => d.hot,
        getColor: (d) => color(d.index, dark ? 90 : 60), getWidth: 12, ...pixels, ...common,
      }),
      new deck.PathLayer({
        id: 'hotspot', data: hotspots, getPath: (d) => d.hot,
        getColor: (d) => hot(d.index, 255), getWidth: 5, ...pixels, ...common,
      }),
      // A soft halo in dark mode and a ring on the light page, both breathing slowly.
      new deck.ScatterplotLayer({
        id: 'halos', data: present, getPosition: (d) => d.marker, radiusUnits: 'pixels', getRadius: 11 + 4 * pulse,
        stroked: !dark, filled: dark, lineWidthUnits: 'pixels', getLineWidth: 1.5,
        getFillColor: (d) => color(d.index, 80), getLineColor: (d) => color(d.index, 200), ...common,
        updateTriggers: { ...common.updateTriggers, getRadius: pulse },
      }),
      new deck.ScatterplotLayer({
        id: 'markers', data: present, getPosition: (d) => d.marker, radiusUnits: 'pixels', getRadius: 5,
        getFillColor: (d) => hot(d.index, 255), ...common,
      }),
    ];
  }

  // Rotate slowly, except for a while after the visitor moves the map themselves.
  let idleUntil = 0, start = performance.now(), last = start;
  const busy = () => { idleUntil = performance.now() + IDLE_MS; };
  for (const type of ['pointerdown', 'wheel', 'touchstart', 'keydown']) container.addEventListener(type, busy, { passive: true });
  container.addEventListener('pointermove', (event) => event.buttons && busy(), { passive: true });

  // "Keep the map still", remembered per browser. stillness eases between 0 (plane moves) and 1.
  let still = false, stillness = 0;
  try { still = localStorage.getItem(STILL_KEY) === '1'; } catch { /* storage blocked */ }
  stillness = still ? 1 : 0;
  const showToggle = () => stillToggle.setAttribute('aria-pressed', String(still));
  showToggle();
  stillToggle.addEventListener('click', () => {
    still = !still;
    showToggle();
    try { localStorage.setItem(STILL_KEY, still ? '1' : '0'); } catch { /* storage blocked */ }
  });

  let shownYear = '';
  function frame(time) {
    const dt = time - last;
    last = time;
    let s = 1, fade = 1, pulse = 0;
    if (!reduceMotion.matches) {
      const elapsed = (time - start) % (SWEEP_MS + HOLD_MS);
      s = Math.min(1, elapsed / SWEEP_MS);
      fade = Math.min(1, elapsed / FADE_MS, (SWEEP_MS + HOLD_MS - elapsed) / FADE_MS);
      pulse = (1 + Math.sin(time / PULSE_MS * 2 * Math.PI)) / 2;
      if (time > idleUntil) map.setBearing(map.getBearing() + dt * .0035);
    }
    stillness += ((still ? 1 : 0) - stillness) * Math.min(1, dt / 250);
    const h = s + (STILL_HEIGHT - s) * stillness;
    const year = String(Math.floor(scene.t0 + s * (scene.now - scene.t0)));
    if (year !== shownYear) yearLabel.textContent = shownYear = year;
    yearLabel.style.opacity = fade;
    overlay.setProps({ layers: layers(s, h, fade, pulse) });
    requestAnimationFrame(frame);
  }

  darkScheme.addEventListener('change', () => {
    tokens = readTokens();
    theme += 1;
    map.setPaintProperty('background', 'background-color', tokens.background);
  });
  map.on('resize', fit);

  // The front page shows every approved worldline; a line's own page shows just that one.
  fetch(new URL(single ? `api/worldlines/${single}` : 'api/worldlines', ROOT))
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null)
    .then((data) => {
      if (single && !data) document.getElementById('missing').hidden = false;
      const worldlines = single ? [data].filter(Boolean) : data || [];
      scene = buildScene(worldlines);
      container.dataset.worldlines = String(scene.lines.length);
      fit();
      requestAnimationFrame(frame);
    });
})();
