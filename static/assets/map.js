// Front page: approved worldlines rising through time, cut by a moving "now" plane that carries
// the world. deck.gl draws everything in its own 3D orbit view: x and y are the Equal Earth
// projection (in km), and time runs upward. The plane is the whole world (Natural Earth,
// assets/world.json): ocean and land fills with muted borders, slightly see-through so the past
// shows faintly below it. By default the camera stays put and the plane rises from the earliest
// birth to today; "Keep the map still" holds the plane at mid-height and slides the worldlines
// down through it instead. The past is solid, the future faint, and where each line meets the
// plane (the present) glows as a hotspot.
// Clicking a line opens its own page (line/<id>), where this same script shows that line alone.
(() => {
  // The site root, from this script's own URL (assets/map.js), so it works from any page depth.
  const ROOT = new URL('../', document.currentScript.src);
  const single = location.pathname.match(/\/line\/([0-9a-z]{10})$/)?.[1];
  // The camera looks down 35° from the horizon (55° from straight down).
  const TILT = 35;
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
    const v = (name) => rgb(style.getPropertyValue(name));
    return {
      ocean: v('--plane-ocean'), land: v('--plane-land'), border: v('--plane-border'), coast: v('--plane-coast'),
      lines: [1, 2, 3, 4, 5, 6].map((n) => v(`--line-${n}`)),
    };
  }

  // Equal Earth (Šavrič, Patterson and Jenny, 2018), in km on a sphere of the Earth's mean radius.
  const RADIUS = 6371;
  const [A1, A2, A3, A4, M] = [1.340264, -0.081106, 0.000893, 0.003796, Math.sqrt(3) / 2];
  function project(lon, lat) {
    const l = lon * Math.PI / 180;
    const t = Math.asin(M * Math.sin(lat * Math.PI / 180)), t2 = t * t, t6 = t2 * t2 * t2;
    return [
      RADIUS * 2 * Math.sqrt(3) * l * Math.cos(t) / (3 * (9 * A4 * t6 * t2 + 7 * A3 * t6 + 3 * A2 * t2 + A1)),
      RADIUS * t * (A4 * t6 * t2 + A3 * t6 + A2 * t2 + A1),
    ];
  }

  // The view fits an invisible box: a square floor around all places, as tall as it is wide, with
  // time from the earliest birth (bottom) to today (top). Positions are km from the floor's centre.
  function buildScene(worldlines) {
    const shown = worldlines.map((worldline) => ({ ...worldline, path: WorldlinePath.path(worldline) })).filter((w) => w.path.length);
    const paths = shown.map((w) => w.path);
    const places = paths.flat().map(([, place]) => project(place.lon, place.lat));
    const points = places.length ? places : DEFAULT_AREA.map(([lon, lat]) => project(lon, lat));
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    const centre = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 2) * 1.25;
    const now = WorldlinePath.now();
    const t0 = Math.min(now - 1, ...paths.map((path) => path[0][0]));
    const lines = paths.map((path) => path.map(([t, place]) => {
      const [x, y] = project(place.lon, place.lat);
      return { t: (t - t0) / (now - t0), x: x - centre[0], y: y - centre[1] };
    }));
    // A line's colour follows its place among all worldlines (index, oldest first), so it keeps it
    // on its own page and as others are added.
    return { centre, side, lines, ids: shown.map((w) => w.id), colors: shown.map((w) => w.index), t0, now };
  }

  let tokens = readTokens();
  let scene = buildScene([]);
  let theme = 0;

  // The world, projected once (absolute km). The plane layers move it into place with a
  // modelMatrix, so its points aren't rebuilt every frame.
  const world = { ocean: [], land: [], coasts: [], borders: [] };
  const pairs = (flat) => {
    const points = [];
    for (let i = 0; i < flat.length; i += 2) points.push(project(flat[i], flat[i + 1]));
    return points;
  };
  // The ocean is the projection's outline: the antimeridian on both sides, poles flattened to lines.
  const meridian = (lon) => Array.from({ length: 181 }, (_, i) => project(lon, i - 90));
  world.ocean = [[...meridian(-180), ...meridian(180).reverse()]];
  fetch(new URL('assets/world.json', ROOT))
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null)
    .then((data) => {
      if (!data) return;
      world.land = data.land.map((polygon) => polygon.map(pairs));
      world.coasts = world.land.flat();
      world.borders = data.borders.map(pairs);
    });

  const view = new deck.OrbitView({ orbitAxis: 'Z' });
  let viewState = { target: [0, 0, 0], zoom: 0, rotationX: TILT, rotationOrbit: 0, minRotationX: 5, maxRotationX: 90, minZoom: -12, maxZoom: 24 };

  // On the front page every line, its hotspot, marker and halo open that line's own page.
  const picked = (info) => info?.object && scene.ids[info.layer.id === 'future' ? info.index : info.object.index];
  let hovering = false;
  const deckgl = new deck.Deck({
    parent: container,
    views: view,
    viewState,
    controller: { inertia: true },
    onViewStateChange: ({ viewState: next }) => {
      viewState = next;
      deckgl.setProps({ viewState });
    },
    pickingRadius: 8,
    // deck.gl doesn't reapply getCursor when the hover changes here, so onHover sets it.
    onHover: (info) => {
      hovering = !single && Boolean(picked(info));
      deckgl.getCanvas().style.cursor = hovering ? 'pointer' : 'grab';
    },
    getCursor: ({ isDragging }) => (hovering ? 'pointer' : isDragging ? 'grabbing' : 'grab'),
    onLoad: () => {
      const canvas = deckgl.getCanvas();
      canvas.tabIndex = 0;  // for the controller's keyboard support
      canvas.setAttribute('aria-hidden', 'true');
    },
    layers: [],
  });

  // A click or tap (pointer down and up close together, quickly) opens the line under it. deck.gl's
  // own onClick never fired here, though picking at the same point works.
  let pressed = null;
  container.addEventListener('pointerdown', (event) => {
    pressed = { x: event.clientX, y: event.clientY, time: performance.now() };
  });
  container.addEventListener('pointerup', (event) => {
    if (single || !pressed || performance.now() - pressed.time > 500
      || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 5) return;
    const box = container.getBoundingClientRect();
    const id = picked(deckgl.pickObject({ x: event.clientX - box.left, y: event.clientY - box.top, radius: 8 }));
    if (id) location.href = new URL(`line/${id}`, ROOT).href;
  });

  // Zoom in as far as the box (8 corners, at every bearing) fits, centred on its middle.
  function fit() {
    const width = container.clientWidth, height = container.clientHeight;
    if (!width || !height) return;
    const h = scene.side / 2;
    const corners = [0, scene.side].flatMap((z) => [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => [x, y, z]));
    const target = [0, 0, scene.side / 2];
    const fits = (zoom) => [0, 15, 30, 45, 60, 75].every((rotationOrbit) => {
      const viewport = view.makeViewport({ width, height, viewState: { ...viewState, target, zoom, rotationOrbit } });
      return corners.every((corner) => {
        const [x, y] = viewport.project(corner);
        return Math.abs(x - width / 2) <= width * .45 && Math.abs(y - height / 2) <= height * .425;
      });
    });
    let low = -12, high = 24;
    for (let i = 0; i < 30; i++) {
      const mid = (low + high) / 2;
      if (fits(mid)) low = mid; else high = mid;
    }
    viewState = { ...viewState, target, zoom: low, rotationX: TILT };
    deckgl.setProps({ viewState });
  }

  // Where a line is at time s, or null before its birth. After its last stop it stays there.
  function placeAt(line, s) {
    if (s < line[0].t) return null;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      if (s <= b.t) {
        const k = b.t === a.t ? 1 : (s - a.t) / (b.t - a.t);
        return { t: s, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      }
    }
    const last = line[line.length - 1];
    return { t: s, x: last.x, y: last.y };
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
    const at = (p) => [p.x, p.y, (p.t + lift) * scene.side];
    const base = (index) => tokens.lines[scene.colors[index] % tokens.lines.length];
    const color = (index, alpha) => [...base(index), alpha];
    // The hotspot is brighter than the line: lighter in dark mode, deeper on the light page.
    const hot = (index, alpha) => [...mix(base(index), dark ? [255, 255, 255] : [0, 0, 0], dark ? .45 : .15), alpha];
    // billboard: face the camera, so vertical stretches (staying in one place) stay visible.
    const pixels = { widthUnits: 'pixels', capRounded: true, jointRounded: true, billboard: true };
    const triggers = { getColor: theme, getFillColor: theme, getLineColor: theme };
    const common = { opacity: fade, pickable: !single, updateTriggers: triggers };
    // The plane: the world moved under the box's centre and lifted to height h. It neither writes
    // nor tests depth, so it dims the past drawn before it and never hides the future or hotspots.
    const plane = {
      opacity: fade, updateTriggers: triggers,
      modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -scene.centre[0], -scene.centre[1], h * scene.side, 1],
      parameters: { depthWriteEnabled: false, depthCompare: 'always' },
    };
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
        getColor: (d) => color(d.index, 235), getWidth: 3, ...pixels, ...common,
      }),
      new deck.SolidPolygonLayer({
        id: 'ocean', data: world.ocean, getPolygon: (d) => d, getFillColor: [...tokens.ocean, 150], ...plane,
      }),
      new deck.SolidPolygonLayer({
        id: 'land', data: world.land, getPolygon: (d) => d, getFillColor: [...tokens.land, 180], ...plane,
      }),
      new deck.PathLayer({
        id: 'coasts', data: world.coasts, getPath: (d) => d, getColor: [...tokens.coast, 255], getWidth: 1,
        ...pixels, ...plane,
      }),
      new deck.PathLayer({
        id: 'borders', data: world.borders, getPath: (d) => d, getColor: [...tokens.border, 255], getWidth: .8,
        ...pixels, ...plane,
      }),
      new deck.PathLayer({
        id: 'future', data: lines, getPath: (line) => line.map(at),
        getColor: (_, { index }) => color(index, 80), getWidth: 2, ...pixels, ...common,
      }),
      new deck.PathLayer({
        id: 'hotspot-glow', data: hotspots, getPath: (d) => d.hot,
        getColor: (d) => color(d.index, dark ? 90 : 70), getWidth: 12, ...pixels, ...common,
      }),
      new deck.PathLayer({
        id: 'hotspot', data: hotspots, getPath: (d) => d.hot,
        getColor: (d) => hot(d.index, 255), getWidth: 5, ...pixels, ...common,
      }),
      // A soft halo in dark mode and a ring on the light page, lying on the plane and breathing.
      new deck.ScatterplotLayer({
        id: 'halos', data: present, getPosition: (d) => d.marker, radiusUnits: 'pixels', getRadius: 11 + 4 * pulse,
        stroked: !dark, filled: dark, lineWidthUnits: 'pixels', getLineWidth: 1.5,
        getFillColor: (d) => color(d.index, 90), getLineColor: (d) => color(d.index, 220), ...common,
        updateTriggers: { ...triggers, getRadius: pulse },
      }),
      new deck.ScatterplotLayer({
        id: 'markers', data: present, getPosition: (d) => d.marker, radiusUnits: 'pixels', getRadius: 5,
        getFillColor: (d) => hot(d.index, 255), ...common,
      }),
    ];
  }

  // Rotate slowly, except for a while after the visitor moves the view themselves.
  let idleUntil = 0, start = performance.now(), last = start;
  const busy = () => { idleUntil = performance.now() + IDLE_MS; };
  for (const type of ['pointerdown', 'wheel', 'touchstart', 'keydown']) container.addEventListener(type, busy, { passive: true });
  container.addEventListener('pointermove', (event) => event.buttons && busy(), { passive: true });

  // "Keep the map still", remembered per browser. stillness eases between 0 (plane moves) and 1.
  let still = false;
  try { still = localStorage.getItem(STILL_KEY) === '1'; } catch { /* storage blocked */ }
  let stillness = still ? 1 : 0;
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
      if (time > idleUntil) viewState = { ...viewState, rotationOrbit: viewState.rotationOrbit + dt * .0035 };
    }
    stillness += ((still ? 1 : 0) - stillness) * Math.min(1, dt / 250);
    const h = s + (STILL_HEIGHT - s) * stillness;
    const year = String(Math.floor(scene.t0 + s * (scene.now - scene.t0)));
    if (year !== shownYear) yearLabel.textContent = shownYear = year;
    yearLabel.style.opacity = fade;
    deckgl.setProps({ viewState, layers: layers(s, h, fade, pulse) });
    requestAnimationFrame(frame);
  }

  darkScheme.addEventListener('change', () => {
    tokens = readTokens();
    theme += 1;
  });
  new ResizeObserver(fit).observe(container);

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
