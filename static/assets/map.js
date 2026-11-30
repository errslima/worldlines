// Front page: approved worldlines over a world map, drawn as a slowly rotating space-time cube.
// The map (MapLibre with OpenFreeMap vector tiles) is the cube's floor and time runs upward as
// altitude (deck.gl). The view fits all worldlines. As on the add-page preview, a plane sweeps
// up through time: the past is solid, the future faint, and markers show where everyone is.
(() => {
  const TILES = 'https://tiles.openfreemap.org/planet';
  const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
  const ATTRIBUTION = '<a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://www.openmaptiles.org/">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  const FONT = ['Noto Sans Regular'];
  const PITCH = 55;
  const CYCLE_MS = 14000;
  const IDLE_MS = 8000;
  const EARTH = 6378137;
  // Shown until worldlines load, or if there are none: Europe and the Atlantic.
  const DEFAULT_AREA = [[-30, 20], [40, 65]];

  const container = document.getElementById('map');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const darkScheme = matchMedia('(prefers-color-scheme: dark)');

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.trim().slice(i, i + 2), 16));

  function readTokens() {
    const style = getComputedStyle(document.documentElement);
    const v = (name) => style.getPropertyValue(name).trim();
    return {
      map: {
        land: v('--map-land'), water: v('--map-water'), green: v('--map-green'), road: v('--map-road'),
        border: v('--map-border'), label: v('--map-label'), building: v('--map-building'),
      },
      edge: rgb(v('--edge')),
      plane: rgb(v('--plane')),
      lines: [1, 2, 3, 4, 5, 6].map((n) => rgb(v(`--line-${n}`))),
    };
  }

  // The base map, styled entirely from the --map-* tokens in style.css.
  function mapStyle(c) {
    const source = { source: 'omt' };
    const name = ['coalesce', ['get', 'name:en'], ['get', 'name']];
    const classIn = (...classes) => ['in', ['get', 'class'], ['literal', classes]];
    const width = (low, high) => ['interpolate', ['exponential', 1.5], ['zoom'], 5, low, 16, high];
    const label = (size) => ({ 'text-field': name, 'text-font': FONT, 'text-size': size });
    const labelPaint = { 'text-color': c.label, 'text-halo-color': c.land, 'text-halo-width': 1.2 };
    return {
      version: 8,
      glyphs: GLYPHS,
      sources: { omt: { type: 'vector', url: TILES, attribution: ATTRIBUTION } },
      layers: [
        { id: 'land', type: 'background', paint: { 'background-color': c.land } },
        { id: 'landcover', type: 'fill', ...source, 'source-layer': 'landcover', filter: classIn('wood', 'grass', 'wetland'), paint: { 'fill-color': c.green, 'fill-opacity': .5 } },
        { id: 'park', type: 'fill', ...source, 'source-layer': 'park', paint: { 'fill-color': c.green, 'fill-opacity': .5 } },
        { id: 'water', type: 'fill', ...source, 'source-layer': 'water', paint: { 'fill-color': c.water } },
        { id: 'waterway', type: 'line', ...source, 'source-layer': 'waterway', minzoom: 8, paint: { 'line-color': c.water, 'line-width': width(.5, 3) } },
        { id: 'building', type: 'fill', ...source, 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': c.building } },
        { id: 'roads-minor', type: 'line', ...source, 'source-layer': 'transportation', minzoom: 12, filter: classIn('tertiary', 'minor', 'service'), paint: { 'line-color': c.road, 'line-width': width(.3, 6) } },
        { id: 'roads-major', type: 'line', ...source, 'source-layer': 'transportation', minzoom: 5, filter: classIn('motorway', 'trunk', 'primary', 'secondary'), paint: { 'line-color': c.road, 'line-width': width(.6, 10) } },
        { id: 'borders', type: 'line', ...source, 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': c.border, 'line-width': 1 } },
        { id: 'cities', type: 'symbol', ...source, 'source-layer': 'place', minzoom: 4, filter: classIn('city', 'town'), layout: label(12), paint: labelPaint },
        { id: 'countries', type: 'symbol', ...source, 'source-layer': 'place', maxzoom: 7, filter: classIn('country'), layout: { ...label(11), 'text-transform': 'uppercase', 'text-letter-spacing': .1 }, paint: labelPaint },
      ],
    };
  }

  const toMercator = ([lon, lat]) => [lon * Math.PI / 180 * EARTH, Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * EARTH];
  const toLngLat = ([x, y]) => [x / EARTH * 180 / Math.PI, (2 * Math.atan(Math.exp(y / EARTH)) - Math.PI / 2) * 180 / Math.PI];

  // The cube: a square floor (in Web Mercator metres) around all places, as tall as it is wide.
  function buildScene(worldlines) {
    const paths = worldlines.map((worldline) => WorldlinePath.path(worldline)).filter((path) => path.length);
    const places = paths.flat().map(([, place]) => [place.lon, place.lat]);
    const points = (places.length ? places : DEFAULT_AREA).map(toMercator);
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    const centre = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 2000) * 1.25;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
      .map(([dx, dy]) => toLngLat([centre[0] + dx * side / 2, centre[1] + dy * side / 2]));
    const centreLngLat = toLngLat(centre);
    // deck.gl altitudes are real metres; Mercator stretches distances by 1/cos(latitude).
    const height = side * Math.cos(centreLngLat[1] * Math.PI / 180);
    const now = WorldlinePath.now();
    const t0 = Math.min(now - 1, ...paths.map((path) => path[0][0]));
    const lines = paths.map((path) => path.map(([t, place]) => ({ t: (t - t0) / (now - t0), lon: place.lon, lat: place.lat })));
    return { centre: centreLngLat, side, corners, height, lines };
  }

  let tokens = readTokens();
  let scene = buildScene([]);
  let theme = 0;

  maplibregl.setWorkerUrl(new URL('assets/vendor/maplibre-gl-csp-worker.js', location.href).href);
  const map = new maplibregl.Map({
    container,
    style: mapStyle(tokens.map),
    center: scene.centre,
    zoom: 2,
    pitch: PITCH,
    maxPitch: 70,
    attributionControl: { compact: true },
  });
  const overlay = new deck.MapboxOverlay({ interleaved: false, layers: [] });
  map.addControl(overlay);

  // Zoom so the cube fits at any bearing, and lift it so its middle, not its floor, is centred.
  function fit() {
    const pitch = PITCH * Math.PI / 180;
    const width = container.clientWidth, height = container.clientHeight;
    const pixelsPerMetre = Math.min(
      width * .75 / (Math.SQRT2 * scene.side),
      height * .6 / ((Math.SQRT2 * Math.cos(pitch) + Math.sin(pitch)) * scene.side));
    map.jumpTo({
      center: scene.centre,
      zoom: Math.max(0, Math.log2(pixelsPerMetre * 2 * Math.PI * EARTH / 512)),
      pitch: PITCH,
      padding: { top: scene.side * pixelsPerMetre * Math.sin(pitch), bottom: 0, left: 0, right: 0 },
    });
  }

  function position(line, s) {
    if (s < line[0].t) return null;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      if (s <= b.t) {
        const k = b.t === a.t ? 1 : (s - a.t) / (b.t - a.t);
        return [a.lon + (b.lon - a.lon) * k, a.lat + (b.lat - a.lat) * k, s * scene.height];
      }
    }
    const last = line[line.length - 1];
    return [last.lon, last.lat, s * scene.height];
  }

  // s is how far the present has swept up the cube, 0 (bottom) to 1 (top, today).
  function layers(s) {
    const { corners, height, lines } = scene;
    const at = (p) => [p.lon, p.lat, p.t * height];
    const square = (z) => [...corners, corners[0]].map(([lon, lat]) => [lon, lat, z]);
    const color = (index, alpha) => [...tokens.lines[index % tokens.lines.length], alpha];
    // billboard: face the camera, so vertical stretches (staying in one place) stay visible.
    const pixels = { widthUnits: 'pixels', capRounded: true, jointRounded: true, billboard: true };
    const triggers = { getColor: theme, getFillColor: theme };
    const past = lines.map((line, index) => {
      const marker = position(line, s);
      return marker && { index, marker, path: [...line.filter((p) => p.t < s).map(at), marker] };
    }).filter(Boolean);
    return [
      new deck.PathLayer({
        id: 'cube', data: [square(0), square(height), ...corners.map(([lon, lat]) => [[lon, lat, 0], [lon, lat, height]])],
        getPath: (d) => d, getColor: [...tokens.edge, 90], getWidth: 1, ...pixels, updateTriggers: triggers,
      }),
      new deck.PathLayer({
        id: 'footprints', data: lines, getPath: (line) => line.map((p) => [p.lon, p.lat, 0]),
        getColor: (_, { index }) => color(index, 110), getWidth: 1.5, ...pixels, updateTriggers: triggers,
      }),
      new deck.PathLayer({
        id: 'future', data: lines, getPath: (line) => line.map(at),
        getColor: (_, { index }) => color(index, 70), getWidth: 2, ...pixels, updateTriggers: triggers,
      }),
      new deck.SolidPolygonLayer({
        id: 'now-plane', data: [square(s * height)], getPolygon: (d) => d, _full3d: true,
        getFillColor: [...tokens.plane, 26], updateTriggers: triggers,
      }),
      new deck.PathLayer({
        id: 'now-edge', data: [square(s * height)], getPath: (d) => d,
        getColor: [...tokens.plane, 150], getWidth: 1, ...pixels, updateTriggers: triggers,
      }),
      new deck.PathLayer({
        id: 'past', data: past, getPath: (d) => d.path,
        getColor: (d) => color(d.index, 255), getWidth: 3, ...pixels, updateTriggers: triggers,
      }),
      new deck.ScatterplotLayer({
        id: 'halos', data: past, getPosition: (d) => d.marker, radiusUnits: 'pixels', getRadius: 9,
        getFillColor: (d) => color(d.index, 70), updateTriggers: triggers,
      }),
      new deck.ScatterplotLayer({
        id: 'markers', data: past, getPosition: (d) => d.marker, radiusUnits: 'pixels', getRadius: 4.5,
        getFillColor: (d) => color(d.index, 255), updateTriggers: triggers,
      }),
    ];
  }

  // Rotate slowly, except for a while after the visitor moves the map themselves.
  let idleUntil = 0, start = performance.now(), last = start;
  const busy = () => { idleUntil = performance.now() + IDLE_MS; };
  for (const type of ['pointerdown', 'wheel', 'touchstart', 'keydown']) container.addEventListener(type, busy, { passive: true });
  container.addEventListener('pointermove', (event) => event.buttons && busy(), { passive: true });

  function frame(time) {
    const dt = time - last;
    last = time;
    let s = 1;
    if (!reduceMotion.matches) {
      s = ((time - start) % CYCLE_MS) / CYCLE_MS;
      if (time > idleUntil) map.setBearing(map.getBearing() + dt * .0035);
    }
    overlay.setProps({ layers: layers(s) });
    requestAnimationFrame(frame);
  }

  darkScheme.addEventListener('change', () => {
    tokens = readTokens();
    theme += 1;
    map.setStyle(mapStyle(tokens.map));
  });
  map.on('resize', fit);

  fetch('api/worldlines')
    .then((response) => (response.ok ? response.json() : []))
    .catch(() => [])
    .then((worldlines) => {
      scene = buildScene(worldlines);
      container.dataset.worldlines = String(scene.lines.length);
      fit();
      requestAnimationFrame(frame);
    });
})();
