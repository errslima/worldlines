// Front page: approved worldlines over a world map in a slowly rotating space-time cube.
// The map (MapLibre with OpenFreeMap vector tiles) is the floor and time runs upward as
// altitude (deck.gl). The view fits all worldlines. The cube itself isn't drawn: only a
// transparent "now" plane, showing just the country borders, sweeps up through time. The past
// is solid, the future faint, and markers on the plane show where everyone is.
// Clicking a line opens its own page (line/<id>), where this same script shows that line alone.
(() => {
  // The site root, from this script's own URL (assets/map.js), so it works from any page depth.
  const ROOT = new URL('../', document.currentScript.src);
  const single = location.pathname.match(/\/line\/([0-9a-z]{10})$/)?.[1];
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
      planeBorder: rgb(v('--map-plane-border')),
      ink: rgb(v('--ink')),
      bg: rgb(v('--bg')),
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

  // Altitude at time t (0 bottom, 1 top) above a point. deck.gl altitudes are real metres, which
  // Mercator enlarges by 1/cos(latitude) at each point; scaling by cos(latitude) keeps the cube a
  // box even when its floor spans the world.
  const altitude = (t, lat) => t * scene.side * Math.cos(lat * Math.PI / 180);

  let tokens = readTokens();
  let scene = buildScene([]);
  let theme = 0;

  // MapLibre normally won't zoom out past the world filling the screen vertically (worse when
  // pitched), which leaves a world-sized cube too big to fit. Only keep the centre on the map.
  const looseConstrain = (center, zoom) => ({
    center: new maplibregl.LngLat(Math.max(-180, Math.min(180, center.lng)), Math.max(-80, Math.min(80, center.lat))),
    zoom: Math.max(-2, Math.min(22, zoom)),
  });

  maplibregl.setWorkerUrl(new URL('assets/vendor/maplibre-gl-csp-worker.js', ROOT).href);
  const map = new maplibregl.Map({
    container,
    style: mapStyle(tokens.map),
    center: scene.centre,
    zoom: 2,
    // Worldlines can span continents: allow zooming out past one world width, and draw a
    // single world so deck.gl doesn't repeat the cube on every copy.
    minZoom: -2,
    renderWorldCopies: false,
    transformConstrain: looseConstrain,
    pitch: PITCH,
    maxPitch: 70,
    attributionControl: { compact: true },
  });
  // On the front page every line, its marker and halo open that line's own page.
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

  // The now-plane is transparent apart from country borders and coastlines, drawn as lines at the
  // plane's height in --map-plane-border at half the worldlines' opacity, so every border on the
  // plane sits right above the same border on the ground. Their geometry comes from the base
  // map's loaded tiles, clipped to the floor.
  const BORDER_FILTER = ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]];
  let planeBorders = [];
  let bordersTimer = 0;

  // Liang–Barsky clipping of a polyline to a longitude/latitude box; returns the inside runs.
  function clip(line, west, south, east, north) {
    const runs = [];
    let run = [];
    for (let i = 1; i < line.length; i++) {
      const [x0, y0] = line[i - 1], [x1, y1] = line[i];
      const dx = x1 - x0, dy = y1 - y0;
      let t0 = 0, t1 = 1, inside = true;
      for (const [p, q] of [[-dx, x0 - west], [dx, east - x0], [-dy, y0 - south], [dy, north - y0]]) {
        if (p === 0) {
          if (q < 0) inside = false;
        } else if (p < 0) {
          t0 = Math.max(t0, q / p);
        } else {
          t1 = Math.min(t1, q / p);
        }
      }
      if (!inside || t0 > t1) {
        if (run.length > 1) runs.push(run);
        run = [];
        continue;
      }
      if (!run.length || t0 > 0) {
        if (run.length > 1) runs.push(run);
        run = [[x0 + t0 * dx, y0 + t0 * dy]];
      }
      run.push([x0 + t1 * dx, y0 + t1 * dy]);
      if (t1 < 1) {
        runs.push(run);
        run = [];
      }
    }
    if (run.length > 1) runs.push(run);
    return runs;
  }

  const OCEAN_FILTER = ['==', ['get', 'class'], 'ocean'];

  // A tile's longitude/latitude box: west, south, east, north.
  function tileBox(z, x, y) {
    const n = 2 ** z;
    const lon = (i) => i / n * 360 - 180;
    const lat = (j) => 360 / Math.PI * Math.atan(Math.exp((1 - 2 * j / n) * Math.PI)) - 90;
    return [lon(x), lat(y + 1), lon(x + 1), lat(y)];
  }

  // Country borders and coastlines (the outlines of the ocean) inside the floor square.
  function loadBorders() {
    const [[west, south], , [east, north]] = scene.corners;
    const lines = (sourceLayer, filter, toLines) => map.querySourceFeatures('omt', { sourceLayer, filter })
      .flatMap((feature) => {
        // Tiles overlap a little, so keep each piece's lines inside its own tile (MapLibre keeps
        // the tile in _z/_x/_y). For the ocean this also drops the edges where tiles cut it up,
        // leaving only the coast.
        const [w, s, e, n] = tileBox(feature._z, feature._x, feature._y);
        const box = [Math.max(w, west), Math.max(s, south), Math.min(e, east), Math.min(n, north)];
        if (box[0] >= box[2] || box[1] >= box[3]) return [];
        return toLines(feature.geometry).flatMap((line) => clip(line, ...box));
      });
    planeBorders = [
      ...lines('boundary', BORDER_FILTER, (g) => (g.type === 'LineString' ? [g.coordinates]
        : g.type === 'MultiLineString' ? g.coordinates : [])),
      ...lines('water', OCEAN_FILTER, (g) => (g.type === 'Polygon' ? g.coordinates
        : g.type === 'MultiPolygon' ? g.coordinates.flat() : [])),
    ];
  }

  // Tiles keep arriving as the view settles and rotates; collect borders shortly after each batch.
  map.on('sourcedata', (event) => {
    if (event.sourceId !== 'omt' || !map.isSourceLoaded('omt')) return;
    clearTimeout(bordersTimer);
    bordersTimer = setTimeout(loadBorders, 200);
  });

  // The cube's screen extent at a zoom and bearing, measured with deck.gl's projection
  // (perspective makes a tall cube's top loom large, so it can't be computed from the floor).
  function extent(zoom, bearing, width, height) {
    const viewport = new deck.WebMercatorViewport({
      width, height, zoom, bearing, pitch: PITCH, longitude: scene.centre[0], latitude: scene.centre[1],
    });
    const points = [0, 1].flatMap((t) => scene.corners.map(([lon, lat]) => viewport.project([lon, lat, altitude(t, lat)])));
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    return { width: Math.max(...xs) - Math.min(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }

  // Zoom in as far as the cube still fits at every bearing, then centre its middle, not its floor.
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

  function position(line, s) {
    if (s < line[0].t) return null;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      if (s <= b.t) {
        const k = b.t === a.t ? 1 : (s - a.t) / (b.t - a.t);
        const lat = a.lat + (b.lat - a.lat) * k;
        return [a.lon + (b.lon - a.lon) * k, lat, altitude(s, lat)];
      }
    }
    const last = line[line.length - 1];
    return [last.lon, last.lat, altitude(s, last.lat)];
  }

  // s is how far the present has swept up the cube, 0 (bottom) to 1 (top, today).
  function layers(s) {
    const { corners, lines } = scene;
    const at = (p) => [p.lon, p.lat, altitude(p.t, p.lat)];
    const square = (t) => [...corners, corners[0]].map(([lon, lat]) => [lon, lat, altitude(t, lat)]);
    const color = (index, alpha) => [...tokens.lines[scene.colors[index] % tokens.lines.length], alpha];
    // billboard: face the camera, so vertical stretches (staying in one place) stay visible.
    const pixels = { widthUnits: 'pixels', capRounded: true, jointRounded: true, billboard: true };
    const pickable = !single;
    const triggers = { getColor: theme, getFillColor: theme };
    const past = lines.map((line, index) => {
      const marker = position(line, s);
      return marker && { index, marker, path: [...line.filter((p) => p.t < s).map(at), marker] };
    }).filter(Boolean);
    return [
      new deck.PathLayer({
        id: 'past', data: past, getPath: (d) => d.path,
        getColor: (d) => color(d.index, 255), getWidth: 3, ...pixels, pickable, updateTriggers: triggers,
      }),
      new deck.PathLayer({
        id: 'now-borders', data: planeBorders,
        getPath: (line) => line.map(([lon, lat]) => [lon, lat, altitude(s, lat)]),
        getColor: [...tokens.planeBorder, 128], getWidth: 1.2, ...pixels,
        updateTriggers: { getPath: s, getColor: theme },
      }),
      new deck.PathLayer({
        id: 'now-edge', data: [square(s)], getPath: (d) => d,
        getColor: [...tokens.plane, 150], getWidth: 1, ...pixels, updateTriggers: triggers,
      }),
      new deck.PathLayer({
        id: 'future', data: lines, getPath: (line) => line.map(at),
        getColor: (_, { index }) => color(index, 70), getWidth: 2, ...pixels, pickable, updateTriggers: triggers,
      }),
      // The year the plane is at, riding along at its south-west corner.
      new deck.TextLayer({
        id: 'now-year', data: [{ position: square(s)[0], text: String(Math.floor(scene.t0 + s * (scene.now - scene.t0))) }],
        getPosition: (d) => d.position, getText: (d) => d.text,
        getSize: 13, sizeUnits: 'pixels', getTextAnchor: 'end', getAlignmentBaseline: 'center', getPixelOffset: [-10, 0],
        fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', fontWeight: 600, characterSet: '0123456789',
        fontSettings: { sdf: true }, outlineWidth: 3, outlineColor: [...tokens.bg, 230],
        getColor: [...tokens.ink, 230], updateTriggers: { getColor: theme },
      }),
      new deck.ScatterplotLayer({
        id: 'halos', data: past, getPosition: (d) => d.marker, radiusUnits: 'pixels', getRadius: 9,
        getFillColor: (d) => color(d.index, 70), pickable, updateTriggers: triggers,
      }),
      new deck.ScatterplotLayer({
        id: 'markers', data: past, getPosition: (d) => d.marker, radiusUnits: 'pixels', getRadius: 4.5,
        getFillColor: (d) => color(d.index, 255), pickable, updateTriggers: triggers,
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
      bordersTimer = setTimeout(loadBorders, 500);
      requestAnimationFrame(frame);
    });
})();
