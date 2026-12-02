// Front page: approved worldlines rising through time, cut by a moving "now" plane that carries
// the world. deck.gl draws everything in a low-FOV 3D orbit view: x and y are the Mercator
// projection (in km), and time runs upward. The plane is the whole world (Natural Earth,
// assets/world.json): non-overlapping land and ocean fills with a subtle graticule, borders,
// coastlines and outer rim, partly see-through so the past shows softly below it. By default the
// camera stays put and the plane sweeps from the earliest birth to today; "Keep the map still"
// holds the plane at mid-height and slides the worldlines down through it instead.
// Clicking a line opens its own page (line/<id>), where this same script shows that line alone.
(() => {
  const ROOT = new URL('../', document.currentScript.src);
  const single = location.pathname.match(/\/line\/([0-9a-z]{10})$/)?.[1];
  const TILT = 34;
  const FOVY = 20;
  // One cycle: eased sweep up to the end (at least 14.5 s, at most 2 years/s at peak), hold, then glide back.
  const MIN_SWEEP_MS = 14500;
  const MAX_YEARS_PER_SECOND = 2;
  const EASE_PEAK = 1.34; // max derivative of easeSweep (.32 + .68 * 1.5) at u = .5
  const HOLD_MS = 2800;
  const RESET_MS = 1400;
  const INTRO_MS = 450;
  const IDLE_MS = 6500;
  const PULSE_MS = 2800;
  // How far the glow behind the present reaches back along each line, as a share of the timeline.
  const GRADIENT_REACH = .05;
  // Names beside the present points grow with the zoom like everything else: NAME_PX at the fitted
  // zoom (just too small to show), fading in between NAME_SHOWN px, at most NAME_MAX_PX. A hovered
  // line's name shows at any zoom, at least NAME_HOVER_PX.
  const NAME_PX = 5.5;
  const NAME_SHOWN = [7, 9.5];
  const NAME_MAX_PX = 15;
  const NAME_HOVER_PX = 12;
  const NAME_FONT = 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  // Keep enough surrounding region on screen to show nearby coastlines and borders even for one city.
  const MIN_SPAN_KM = 420;
  const HEIGHT_RATIO = .72;
  const STILL_HEIGHT = .5;
  const STILL_KEY = 'worldlines-map-still';
  const DEFAULT_AREA = [[-30, 20], [40, 65]];

  const container = document.getElementById('map');
  const yearLabel = document.getElementById('year');
  const timeline = document.getElementById('timeline');
  const playButton = document.getElementById('play-pause');
  const scrubInput = document.getElementById('scrub');
  const yearStart = document.getElementById('year-start');
  const yearEnd = document.getElementById('year-end');
  const stillToggle = document.getElementById('still');
  const openFilter = document.getElementById('open-filter');
  const filterPill = document.getElementById('filter-pill');
  const filterPanel = document.getElementById('filter');
  const filterSummary = document.getElementById('filter-summary');
  const filterClear = document.getElementById('filter-clear');
  const filterSearch = document.getElementById('filter-search');
  const filterGroups = document.getElementById('filter-groups');
  const filterList = document.getElementById('filter-list');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.trim().slice(i, i + 2), 16));
  const smoothstep = (u) => u * u * (3 - 2 * u);
  // Gentle acceleration and deceleration that never stalls completely at the ends.
  const easeSweep = (u) => .32 * u + .68 * smoothstep(u);

  function invertSweep(target) {
    let low = 0, high = 1;
    for (let i = 0; i < 20; i++) {
      const mid = (low + high) / 2;
      if (easeSweep(mid) < target) low = mid; else high = mid;
    }
    return (low + high) / 2;
  }

  function readTokens() {
    const style = getComputedStyle(document.documentElement);
    const v = (name) => rgb(style.getPropertyValue(name));
    return {
      bg: v('--bg'), ocean: v('--plane-ocean'), land: v('--plane-land'), border: v('--plane-border'),
      coast: v('--plane-coast'), graticule: v('--plane-graticule'),
      lines: [1, 2, 3, 4, 5, 6].map((n) => v(`--line-${n}`)),
    };
  }

  // Star-like bloom sprite where each worldline meets the plane: a bright narrow centre, a softer
  // glow around it and a faint 1/r² tail scattering outwards, fading out before the edge.
  const glowAtlas = (() => {
    const size = 128, half = size / 2;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const r = Math.hypot(x + .5 - half, y + .5 - half) / half;
        const core = Math.exp(-r * r / .008), glow = Math.exp(-r * r / .06), tail = 1 / (1 + (r / .25) ** 2);
        const alpha = r >= 1 ? 0 : (.45 * core + .35 * glow + .2 * tail) * (1 - r * r) ** 2;
        const i = (y * size + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  })();
  const GLOW_MAPPING = { glow: { x: 0, y: 0, width: 128, height: 128, mask: true } };
  // The present point stays a pinpoint at any zoom, and its bloom never grows past GLOW_MAX_PX.
  const POINT_PX = [1.4, 3.6];
  const GLOW_MAX_PX = 84;
  // A worldline's own page draws its line and glowing present point twice as thick.
  const THICK = single ? 2 : 1;
  // Prototype (?floor=1): the world map on the floor too, at the earliest birth under the lines, drawn
  // opaque. The plane's ocean is more see-through so the floor shows below it.
  // The floor slides down with the lines when the map is kept still. A black mist fills the gap
  // between the floor and the plane, so the floor fades away as the plane rises from it.
  const FLOOR = new URLSearchParams(location.search).has('floor');
  // How thick the mist is: the share of the floor's light left after looking straight down through a
  // gap the height of the whole timeline is e^-FLOOR_MIST.
  const FLOOR_MIST = 1.5;

  // Shading by shape: paths and circles are flat, like vector strokes (0), or glowing points (1). A
  // glowing point has a core lifted towards white by `lift`, fading into its colour, and a soft
  // edge. With `glow`, flat strokes below the "now" plane follow half a Gaussian in altitude, a trail
  // behind the present: opaque (and lifted towards white by `lift`) at the present, darker and more
  // transparent towards the past. The future above the plane gets no glow and stays faint, darker
  // like the far past. With a band (bandLow to bandHigh, in km of altitude, with soft edges of
  // bandSoft), flat strokes only show inside it, for the depth bands of the frosted-glass prototype.
  const solidModule = {
    name: 'solid',
    fs: `
layout(std140) uniform solidUniforms {
  float shape;
  float presentZ;
  float reach;
  float glow;
  float lift;
  float farRgb;
  float farAlpha;
  float nearAlpha;
  float bandLow;
  float bandHigh;
  float bandSoft;
} solid;
`,
    uniformTypes: {
      shape: 'f32', presentZ: 'f32', reach: 'f32', glow: 'f32', lift: 'f32',
      farRgb: 'f32', farAlpha: 'f32', nearAlpha: 'f32',
      bandLow: 'f32', bandHigh: 'f32', bandSoft: 'f32',
    },
  };
  const SOLID_INJECT = {
    'vs:#decl': 'out float solid_z;',
    'vs:DECKGL_FILTER_GL_POSITION': 'solid_z = geometry.worldPosition.z;',
    'fs:#decl': 'in float solid_z;',
    'fs:DECKGL_FILTER_COLOR': `
  if (picking.isActive < 0.5) {
    if (solid.shape > 0.5) {
      float r = length(geometry.uv);
      color.rgb = mix(mix(color.rgb, vec3(1.0), solid.lift), color.rgb, smoothstep(0.08, 0.5, r));
      color.a *= 1.0 - smoothstep(0.72, 1.0, r);
    } else {
      color.a *= smoothstep(solid.bandLow - solid.bandSoft, solid.bandLow + solid.bandSoft, solid_z)
        * (1.0 - smoothstep(solid.bandHigh - solid.bandSoft, solid.bandHigh + solid.bandSoft, solid_z));
      float d = (solid_z - solid.presentZ) / solid.reach;
      // The trail stops at the plane (just above it, so the ends of past lines keep their glow).
      float near = exp(-2.3 * d * d) * (1.0 - smoothstep(0.0, 0.02, d));
      vec3 graded = mix(color.rgb * solid.farRgb, mix(color.rgb, vec3(1.0), solid.lift), near);
      color.rgb = mix(color.rgb, graded, solid.glow);
      color.a = min(1.0, color.a * mix(1.0, mix(solid.farAlpha, solid.nearAlpha, near), solid.glow));
    }
  }
`,
  };
  const SHAPES = { flat: 0, point: 1 };
  class SolidShading extends deck.LayerExtension {
    getShaders() {
      return { modules: [solidModule], inject: SOLID_INJECT };
    }

    draw() {
      const {
        solidShape, solidPresentZ, solidReach, solidGlow, solidLift,
        solidFarRgb, solidFarAlpha, solidNearAlpha, solidBandLow, solidBandHigh, solidBandSoft,
      } = this.props;
      this.setShaderModuleProps({
        solid: {
          shape: SHAPES[solidShape], presentZ: solidPresentZ, reach: solidReach, glow: solidGlow, lift: solidLift,
          farRgb: solidFarRgb, farAlpha: solidFarAlpha, nearAlpha: solidNearAlpha,
          bandLow: solidBandLow, bandHigh: solidBandHigh, bandSoft: solidBandSoft,
        },
      });
    }
  }
  SolidShading.extensionName = 'SolidShading';
  SolidShading.defaultProps = {
    solidShape: 'flat', solidPresentZ: 0, solidReach: 1, solidGlow: 0, solidLift: 0,
    solidFarRgb: .82, solidFarAlpha: .92, solidNearAlpha: 4.5,
    solidBandLow: -1e9, solidBandHigh: 1e9, solidBandSoft: 1,
  };
  const solid = new SolidShading();

  // The floor's black mist: each point of the floor is seen through the gap up to the plane along the
  // line to the camera, so slanted views (the far side of the floor) look through more of it. The
  // floor's ocean reaches well past the world, so the mist fills the space around the map too, and
  // fades out from fadeFrom to fadeTo km from the world's centre, so the floor has no edge.
  const mistModule = {
    name: 'mist',
    fs: `
layout(std140) uniform mistUniforms {
  float gap;
  float density;
  float fadeFrom;
  float fadeTo;
  vec3 camera;
  vec2 origin;
} mist;
`,
    uniformTypes: {
      gap: 'f32', density: 'f32', fadeFrom: 'f32', fadeTo: 'f32', camera: 'vec3<f32>', origin: 'vec2<f32>',
    },
  };
  const MIST_INJECT = {
    'vs:#decl': 'out vec3 mist_position;',
    'vs:DECKGL_FILTER_GL_POSITION': 'mist_position = geometry.position.xyz;',
    'fs:#decl': 'in vec3 mist_position;',
    'fs:DECKGL_FILTER_COLOR': `
  if (picking.isActive < 0.5) {
    vec3 ray = mist.camera - mist_position;
    float path = length(ray) / max(ray.z, 1e-3 * length(ray));
    color.rgb *= exp(-mist.density * mist.gap * path);
    color.a *= 1.0 - smoothstep(mist.fadeFrom, mist.fadeTo, length(mist_position.xy - mist.origin));
  }
`,
  };
  class MistShading extends deck.LayerExtension {
    getShaders() {
      return { modules: [mistModule], inject: MIST_INJECT };
    }

    draw() {
      const { mistGap, mistDensity, mistFadeFrom, mistFadeTo, mistOrigin } = this.props;
      this.setShaderModuleProps({
        mist: {
          gap: mistGap, density: mistDensity, fadeFrom: mistFadeFrom, fadeTo: mistFadeTo,
          camera: this.context.viewport.cameraPosition, origin: mistOrigin,
        },
      });
    }
  }
  MistShading.extensionName = 'MistShading';
  MistShading.defaultProps = { mistGap: 0, mistDensity: 0, mistFadeFrom: 1e9, mistFadeTo: 2e9, mistOrigin: [0, 0] };
  const mist = new MistShading();

  // Mercator, in km on a sphere of the Earth's mean radius (true scale at the equator), cut at
  // ±85.05° like web maps, so the world is a square.
  const RADIUS = 6371;
  const MAX_LAT = 85.0511;
  function project(lon, lat) {
    const phi = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI / 180;
    return [RADIUS * lon * Math.PI / 180, RADIUS * Math.log(Math.tan(Math.PI / 4 + phi / 2))];
  }

  // Great-circle interpolation on the sphere; falls back to in-map interpolation across ±180°.
  function slerpGeo(lon1, lat1, lon2, lat2, f) {
    if (Math.abs(lon2 - lon1) > 180) return [lon1 + (lon2 - lon1) * f, lat1 + (lat2 - lat1) * f];
    const rad = Math.PI / 180, deg = 180 / Math.PI;
    const p1 = lat1 * rad, l1 = lon1 * rad, p2 = lat2 * rad, l2 = lon2 * rad;
    const x1 = Math.cos(p1) * Math.cos(l1), y1 = Math.cos(p1) * Math.sin(l1), z1 = Math.sin(p1);
    const x2 = Math.cos(p2) * Math.cos(l2), y2 = Math.cos(p2) * Math.sin(l2), z2 = Math.sin(p2);
    const omega = Math.acos(Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2)));
    if (omega < 1e-5) return [lon1 + (lon2 - lon1) * f, lat1 + (lat2 - lat1) * f];
    const sinO = Math.sin(omega);
    const a = Math.sin((1 - f) * omega) / sinO, b = Math.sin(f * omega) / sinO;
    const x = a * x1 + b * x2, y = a * y1 + b * y2, z = a * z1 + b * z2;
    return [Math.atan2(y, x) * deg, Math.atan2(z, Math.hypot(x, y)) * deg];
  }

  // Turn WorldlinePath stops into a smooth 3D curve: stays remain vertical, while moves ease out of
  // vertical along a great-circle arc and ease back to vertical at the destination.
  function displayCurve(rawStops, t0, t1, centre) {
    const span = t1 - t0;
    const stops = rawStops.map(([t, place, key]) => [t, place, key ?? `${place.lat},${place.lon}`]);

    const point = (t, lon, lat) => {
      const [x, y] = project(lon, lat);
      return { t: (t - t0) / span, x: x - centre[0], y: y - centre[1] };
    };
    if (stops.length === 1) return [point(stops[0][0], stops[0][1].lon, stops[0][1].lat)];

    const maxHalf = Math.min(.22, span * .013);
    const bevels = stops.slice(0, -1).map((a, i) => {
      const b = stops[i + 1];
      if (a[2] === b[2] || b[0] > a[0]) return 0;
      const before = i > 0 && stops[i - 1][2] === a[2] ? (a[0] - stops[i - 1][0]) * .38 : 0;
      const after = i + 2 < stops.length && stops[i + 2][2] === b[2] ? (stops[i + 2][0] - b[0]) * .38 : 0;
      return Math.min(maxHalf, before, after);
    });

    const out = [];
    const push = (p) => {
      const prev = out[out.length - 1];
      if (!prev || prev.t < p.t || Math.hypot(prev.x - p.x, prev.y - p.y) > 1e-4) out.push(p);
    };

    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i], b = stops[i + 1];
      if (a[2] === b[2]) {
        const ta = a[0] + (i > 0 ? bevels[i - 1] : 0);
        const tb = b[0] - (i + 1 < bevels.length ? bevels[i + 1] : 0);
        push(point(ta, a[1].lon, a[1].lat));
        if (tb > ta) push(point(tb, a[1].lon, a[1].lat));
      } else {
        const ta = a[0] - bevels[i], tb = b[0] + bevels[i];
        const [ax, ay] = project(a[1].lon, a[1].lat), [bx, by] = project(b[1].lon, b[1].lat);
        const steps = Math.max(10, Math.min(28, Math.ceil(Math.hypot(bx - ax, by - ay) / 240) + 8));
        for (let k = 0; k <= steps; k++) {
          const u = k / steps;
          const [lon, lat] = slerpGeo(a[1].lon, a[1].lat, b[1].lon, b[1].lat, smoothstep(u));
          push(point(ta + (tb - ta) * u, lon, lat));
        }
      }
    }
    return out;
  }

  function buildScene(worldlines, fitLifespan = false) {
    const clockNow = WorldlinePath.now();
    const shown = worldlines.map((worldline) => ({ ...worldline, path: WorldlinePath.path(worldline, clockNow) })).filter((w) => w.path.length);
    const paths = shown.map((w) => w.path);
    const places = paths.flat().map(([, place]) => project(place.lon, place.lat));
    const points = places.length ? places : DEFAULT_AREA.map(([lon, lat]) => project(lon, lat));
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    const centre = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), MIN_SPAN_KM) * 1.28;
    const heightKm = side * HEIGHT_RATIO;
    const now = fitLifespan && paths.length ? Math.max(...paths.map((path) => path[path.length - 1][0])) : clockNow;
    const t0 = Math.min(now - 1, ...paths.map((path) => path[0][0]));
    const sweepMs = Math.max(MIN_SWEEP_MS, (now - t0) * (EASE_PEAK / MAX_YEARS_PER_SECOND) * 1000);
    const cycleMs = sweepMs + HOLD_MS + RESET_MS;
    const lines = paths.map((path) => displayCurve(path, t0, now, centre));
    const names = shown.map((w) => w.name || '');
    return {
      centre, side, heightKm, lines, t0, now, sweepMs, cycleMs, names,
      ids: shown.map((w) => w.id), colors: shown.map((w) => w.index),
      // Every character the names use, so the font atlas is built once rather than per frame.
      nameChars: [...new Set(names.join('') || ' ')].join(''),
    };
  }

  let tokens = readTokens();
  let scene = buildScene([]);
  let theme = 0;
  // Widths and sizes are in km, so they grow and shrink with the zoom like ink on a real map. They
  // are given in pixels at the fitted zoom (an OrbitView draws 2^zoom pixels per km at its target).
  let kmPerPx = 1;
  const km = (px) => px * kmPerPx;

  // Projected world geometry (absolute km), moved under the view's centre with a modelMatrix.
  const world = { ocean: [], rim: [], graticule: [], land: [], lakes: [], coasts: [], borders: [] };
  const pairs = (flat) => {
    const points = [];
    for (let i = 0; i < flat.length; i += 2) points.push(project(flat[i], flat[i + 1]));
    return points;
  };
  // In Mercator, meridians and parallels are straight, so the world's outline is a rectangle.
  const outline = [[-180, -MAX_LAT], [180, -MAX_LAT], [180, MAX_LAT], [-180, MAX_LAT]].map(([lon, lat]) => project(lon, lat));
  world.ocean = [outline];
  // The floor's ocean, FLOOR_REACH times the world's size, centred on it like the world.
  const FLOOR_REACH = 4;
  world.floorOcean = [outline.map(([x, y]) => [x * FLOOR_REACH, y * FLOOR_REACH])];
  world.rim = [[...outline, outline[0]]];
  for (let lat = -75; lat <= 75; lat += 15) world.graticule.push([project(-180, lat), project(180, lat)]);
  for (let lon = -165; lon <= 165; lon += 15) world.graticule.push([project(lon, -80), project(lon, 80)]);

  let still = false;
  try { still = localStorage.getItem(STILL_KEY) === '1'; } catch { /* storage blocked */ }

  const view = new deck.OrbitView({ orbitAxis: 'Z', fovy: FOVY });
  let viewState = {
    target: [0, 0, 0], zoom: 0, rotationX: TILT, rotationOrbit: still ? 0 : -14,
    minRotationX: 8, maxRotationX: 90, minZoom: -12, maxZoom: 24,
  };

  // deck.gl's pinch inertia divides the last change in scale by the time since the previous pinch
  // event. When the fingers lift, that time is often 0 ms or close to it on phones, which flings the
  // zoom to its limit. Pinches stop where the fingers leave; drags keep their inertia.
  class MapController extends deck.OrbitController {
    _onPinchEnd(event) {
      const { inertia } = this;
      this.inertia = 0;
      try {
        return super._onPinchEnd(event);
      } finally {
        this.inertia = inertia;
      }
    }
  }

  const pickedIndex = (info) => (info?.object && typeof info.object.index === 'number' ? info.object.index : -1);
  const picked = (info) => scene.ids[pickedIndex(info)] || null;
  let hoveredIndex = -1;

  // Prototype (?glass=1): the map as real frosted glass. The past is split by depth below the plane
  // over canvases beneath the main one: the map's fills at the bottom, then the deep past under a
  // strong blur, then the middle past under a light blur, while the past just below the plane stays
  // sharp on the main canvas. The bands fade into each other, and each blur follows the band's depth
  // on screen (so it grows with the zoom): the further below the glass, the blurrier.
  const GLASS = new URLSearchParams(location.search).has('glass');
  const GLASS_EDGES = [.05, .16];  // band edges below the plane, as shares of the time axis
  const GLASS_SOFT = .025;
  const GLASS_DEPTH = { mid: .105, deep: .3 };  // each band's typical depth, for its blur
  const GLASS_BLUR = .018;  // blur in px per px of depth on screen
  const GLASS_MAX_BLUR = 5;
  // Blurring spreads a thin line's light thin, so the blurred bands draw wider lines.
  const GLASS_WIDEN = { mid: 1.6, deep: 2.4 };
  const glass = {};

  // Only land dims the past beneath it, while the sea stays see-through: the land fill is split
  // around the past, part of it under the lines and the rest over them as a veil (not with ?glass=1).
  const LAND = !GLASS;
  // Share of a past line's light the land holds back. Above the land fill's own alpha, the veil
  // carries it all, and the land is a little more opaque than its fill alone.
  const LAND_VEIL = .775;
  if (GLASS) {
    // Blurred canvases need few pixels.
    for (const [name, pixels] of [['fills', true], ['deep', .6], ['mid', 1]]) {
      const canvas = document.createElement('canvas');
      canvas.className = 'glass';
      container.append(canvas);
      glass[name] = { canvas, deck: new deck.Deck({ canvas, views: view, viewState, controller: false, useDevicePixels: pixels, layers: [] }) };
    }
  }
  function showViewState() {
    deckgl.setProps({ viewState });
    for (const { deck: layer } of Object.values(glass)) layer.setProps({ viewState });
  }

  const deckgl = new deck.Deck({
    parent: container,
    views: view,
    viewState,
    controller: { type: MapController, inertia: true },
    onViewStateChange: ({ viewState: next }) => {
      viewState = next;
      showViewState();
      requestRender();
    },
    pickingRadius: 8,
    onHover: (info) => {
      const next = single ? -1 : pickedIndex(info);
      if (next !== hoveredIndex) {
        hoveredIndex = next;
        const canvas = deckgl.getCanvas();
        if (canvas) canvas.style.cursor = hoveredIndex >= 0 ? 'pointer' : 'grab';
        requestRender();
      }
    },
    getCursor: ({ isDragging }) => (hoveredIndex >= 0 ? 'pointer' : isDragging ? 'grabbing' : 'grab'),
    onLoad: () => {
      const canvas = deckgl.getCanvas();
      canvas.tabIndex = 0;
      canvas.setAttribute('aria-hidden', 'true');
    },
    layers: [],
  });

  let pressed = null;
  container.addEventListener('pointerdown', (event) => {
    pressed = { x: event.clientX, y: event.clientY, time: performance.now() };
  });
  container.addEventListener('pointercancel', () => { pressed = null; });
  container.addEventListener('pointerup', (event) => {
    const down = pressed;
    pressed = null;
    if (single || !down || performance.now() - down.time > 500
      || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return;
    const box = container.getBoundingClientRect();
    const id = picked(deckgl.pickObject({ x: event.clientX - box.left, y: event.clientY - box.top, radius: 8 }));
    if (id) location.href = new URL(`line/${id}`, ROOT).href;
  });

  // Fit the worldlines themselves (every point of their curves in space and time, plus a box
  // MIN_SPAN_KM across around them for the region) comfortably between the floating header and
  // controls, at every bearing the auto-orbit turns to. With no lines, the default area's volume.
  function fit() {
    const width = container.clientWidth, height = container.clientHeight;
    if (!width || !height) return;
    const topZ = scene.heightKm;
    const points = scene.lines.flat().map((p) => [p.x, p.y, p.t * topZ]);
    const h = points.length ? MIN_SPAN_KM / 2 : scene.side / 2;
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    const cx = points.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0;
    const cy = points.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0;
    const all = [...points, ...[0, topZ].flatMap((z) => [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => [cx + x, cy + y, z]))];
    // Only points near the edges of the picture matter. The narrow lens is close to orthographic, so
    // at each bearing keep those within 3% of the furthest out sideways and up or down.
    const keep = new Set();
    const sinT = Math.sin(TILT * Math.PI / 180), cosT = Math.cos(TILT * Math.PI / 180);
    for (let i = 0; i < 24; i++) {
      const a = i * Math.PI / 12, cos = Math.cos(a), sin = Math.sin(a);
      for (const f of [([x, y]) => x * cos + y * sin, ([x, y, z]) => (y * cos - x * sin) * sinT + z * cosT]) {
        const values = all.map(f), lo = Math.min(...values), hi = Math.max(...values), tol = (hi - lo) * .03;
        values.forEach((v, j) => (v <= lo + tol || v >= hi - tol) && keep.add(j));
      }
    }
    const corners = [...keep].map((j) => all[j]);
    const target = [cx, cy, topZ * .46];
    const minX = width * .07, maxX = width * .93, minY = height * .15, maxY = height * .9;
    const viewports = (zoom) => Array.from({ length: 24 }, (_, i) => (
      view.makeViewport({ width, height, viewState: { ...viewState, target, zoom, rotationOrbit: i * 15 } })));
    const fits = (zoom) => viewports(zoom).every((viewport) => corners.every((corner) => {
      const [x, y] = viewport.project(corner);
      return x >= minX && x <= maxX && y >= minY && y <= maxY;
    }));
    const fitZoom = () => {
      let low = -12, high = 24;
      for (let i = 0; i < 24; i++) {
        const mid = (low + high) / 2;
        if (fits(mid)) low = mid; else high = mid;
      }
      return low;
    };
    // The camera turns about the target, so raise or lower it until the lines' highest and lowest
    // points (over every bearing) sit centred between the header and controls, and fit again.
    let low = fitZoom();
    for (let pass = 0; pass < 2; pass++) {
      let top = Infinity, bottom = -Infinity;
      for (const viewport of viewports(low)) {
        for (const corner of corners) {
          const y = viewport.project(corner)[1];
          top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
      }
      target[2] += ((minY + maxY) / 2 - (top + bottom) / 2) * 2 ** -low / Math.cos(TILT * Math.PI / 180);
      low = fitZoom();
    }
    kmPerPx = 2 ** -low;
    // Zooming stays between a little wider than the fit and street level.
    viewState = { ...viewState, target, zoom: low, rotationX: TILT, minZoom: low - 3, maxZoom: low + 12 };
    showViewState();
    requestRender();
  }

  function placeAt(line, s) {
    const last = line[line.length - 1];
    if (s < line[0].t || s > last.t + 1e-7) return null;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      if (s <= b.t) {
        const k = b.t === a.t ? 1 : (s - a.t) / (b.t - a.t);
        return { t: s, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      }
    }
    return { t: last.t, x: last.x, y: last.y };
  }

  function stretch(line, from, to) {
    from = Math.max(from, line[0].t);
    to = Math.min(to, line[line.length - 1].t);
    if (from >= to) return null;
    return [placeAt(line, from), ...line.filter((p) => p.t > from && p.t < to), placeAt(line, to)];
  }

  const NO_DEPTH = { depthWriteEnabled: false, depthCompare: 'always' };

  function layers(s, h, opacity, time) {
    const { lines, heightKm } = scene;
    const dark = WorldlineTheme.dark;
    const lift = h - s;
    const planeZ = h * heightKm;
    const at = (p) => [p.x, p.y, (p.t + lift) * heightKm];
    const base = (index) => tokens.lines[scene.colors[index] % tokens.lines.length];
    const focus = (index) => (hoveredIndex < 0 ? 0 : hoveredIndex === index ? 1 : -1);
    const alphaScale = (index, normal, focused, dimmed) => {
      const f = focus(index);
      return f > 0 ? focused : f < 0 ? dimmed : normal;
    };
    // Worldlines are flat strokes facing the camera; the map's lines lie flat on the plane like ink.
    const gradient = {
      extensions: [solid], solidPresentZ: planeZ, solidReach: GRADIENT_REACH * heightKm, solidGlow: 1,
      solidLift: dark ? .75 : .04,
      solidFarRgb: dark ? .82 : .65,
      solidFarAlpha: dark ? .92 : 1.45,
      solidNearAlpha: 4.5,
    };
    const strokes = {
      widthUnits: 'common', widthMinPixels: .15 * THICK, widthMaxPixels: 3.5 * THICK, capRounded: true, jointRounded: true, billboard: true,
      ...gradient,
    };
    const ink = { widthUnits: 'common', widthMinPixels: .15, widthMaxPixels: 3.6, capRounded: true, jointRounded: true, billboard: false };
    const triggers = {
      getColor: `${theme}:${hoveredIndex}`,
      getFillColor: `${theme}:${hoveredIndex}`,
      getLineColor: `${theme}:${hoveredIndex}`,
      getWidth: `${hoveredIndex}:${kmPerPx}`,
      getRadius: `${hoveredIndex}:${kmPerPx}`,
    };
    const common = { opacity, pickable: !single, parameters: NO_DEPTH, updateTriggers: triggers };
    const modelMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -scene.centre[0], -scene.centre[1], planeZ, 1];
    const planeStatic = { opacity, pickable: false, modelMatrix, updateTriggers: { getColor: theme, getFillColor: theme } };

    const past = [], present = [], unborn = [], futures = [], labels = [];

    lines.forEach((line, index) => {
      const first = line[0], last = line[line.length - 1];
      const fut = stretch(line, s, 1);
      if (fut) futures.push({ index, path: fut.map(at) });

      if (s < first.t) {
        unborn.push({ index, anchor: [first.x, first.y, planeZ] });
        if (index === hoveredIndex) labels.push({ index, marker: at(first), active: 0 });
        return;
      }
      const point = placeAt(line, s);
      if (!point) {
        past.push({
          index,
          birth: at(first),
          past: line.length > 1 ? line.map(at) : [at(first), at(last)],
        });
        labels.push({ index, marker: at(last), active: 0 });
        return;
      }
      const pastStretch = stretch(line, first.t, s);
      const phase = reduceMotion.matches ? .5 : (1 + Math.sin(time / PULSE_MS * 2 * Math.PI + index * 1.15)) / 2;
      const marker = at(point);
      past.push({
        index,
        birth: at(first),
        past: pastStretch ? pastStretch.map(at) : [at(first), marker],
      });
      present.push({ index, pulse: phase, marker });
      labels.push({ index, marker, active: 1 });
    });

    // Names follow the zoom, measured in pixels: the fitted zoom draws km(1) as one pixel.
    const namePx = Math.min(NAME_MAX_PX, km(NAME_PX) * 2 ** viewState.zoom);
    const nameFade = smoothstep(Math.min(1, Math.max(0, (namePx - NAME_SHOWN[0]) / (NAME_SHOWN[1] - NAME_SHOWN[0]))));
    const hovered = (d) => d.index === hoveredIndex;
    const nameSize = (d) => (hovered(d) ? Math.max(namePx, NAME_HOVER_PX) : namePx);
    // Clear of the glowing point's bright centre (when active).
    const nameOffset = (d) => (d.active ? 7 * THICK + nameSize(d) * .35 : 4 * THICK + nameSize(d) * .25);
    const named = placeNames(labels.filter((d) => scene.names[d.index] && (nameFade > 0 || hovered(d))));
    const nameTriggers = `${theme}:${hoveredIndex}:${namePx}`;

    // Names never overlap: the hovered line's name goes first, then active present lines, then ended
    // lines, each skipped if its box on screen (estimated from its characters) would cover one placed.
    function placeNames(candidates) {
      if (candidates.length < 2) return candidates;
      const viewport = view.makeViewport({ width: container.clientWidth, height: container.clientHeight, viewState });
      const boxes = [];
      return candidates.sort((a, b) => hovered(b) - hovered(a) || b.active - a.active).filter((d) => {
        const [x, y] = viewport.project(d.marker);
        const size = nameSize(d), left = x + nameOffset(d);
        const width = [...scene.names[d.index]].reduce((sum, c) => sum + (c.codePointAt(0) > 0x2e80 ? 1 : .62), 0) * size;
        const box = [left, y - size * .7, left + width, y + size * .7];
        if (boxes.some((b) => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3])) return false;
        boxes.push(box);
        return true;
      });
    }

    const landAlpha = dark ? 192 : 182;
    // The floor lies at h - s, so it is s of the timeline below the plane.
    const floorStatic = {
      ...planeStatic, modelMatrix: [...modelMatrix.slice(0, 14), lift * heightKm, 1], parameters: NO_DEPTH,
      extensions: [mist], mistGap: s * heightKm, mistDensity: FLOOR_MIST / heightKm,
      mistFadeFrom: 1.5 * Math.PI * RADIUS, mistFadeTo: FLOOR_REACH * Math.PI * RADIUS,
      mistOrigin: [-scene.centre[0], -scene.centre[1]],
    };
    const fills = [
      ...(FLOOR ? [
        new deck.SolidPolygonLayer({
          id: 'floor-ocean', data: world.floorOcean, getPolygon: (d) => d,
          getFillColor: [...tokens.ocean, 255], ...floorStatic,
        }),
        new deck.SolidPolygonLayer({
          id: 'floor-land', data: world.land, getPolygon: (d) => d,
          getFillColor: [...tokens.land, 255], ...floorStatic,
        }),
        new deck.PathLayer({
          id: 'floor-borders', data: world.borders, getPath: (d) => d,
          getColor: [...tokens.border, 255], getWidth: km(.105), ...ink, ...floorStatic,
        }),
        new deck.PathLayer({
          id: 'floor-coasts', data: world.coasts, getPath: (d) => d,
          getColor: [...tokens.coast, 255], getWidth: km(.3), ...ink, ...floorStatic,
        }),
      ] : []),
      // The "now" plane: land writes depth first, and ocean uses depthBias so it never paints
      // over land (preventing double-alpha occlusion over continents while filling lake holes).
      new deck.SolidPolygonLayer({
        id: 'land', data: world.land, getPolygon: (d) => d,
        getFillColor: [...tokens.land, LAND ? Math.max(0, Math.round(255 * (1 - (1 - landAlpha / 255) / (1 - LAND_VEIL)))) : landAlpha],
        ...planeStatic,
        parameters: { depthWriteEnabled: true, depthCompare: 'less' },
      }),
      new deck.SolidPolygonLayer({
        id: 'ocean', data: world.ocean, getPolygon: (d) => d,
        getFillColor: [...tokens.ocean, FLOOR ? 70 : dark ? 160 : 148],
        ...planeStatic,
        parameters: { depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2 },
      }),
      ...(world.lakes.length ? [new deck.SolidPolygonLayer({
        id: 'lakes', data: world.lakes, getPolygon: (d) => d,
        getFillColor: [...tokens.ocean, dark ? 185 : 175],
        ...planeStatic,
        parameters: NO_DEPTH,
      })] : []),
    ];

    // Past worldlines and birth dots are bright beneath the plane, so each line seems to grow as the
    // plane rises; they darken away from the present. They are drawn after the ocean, under the
    // land's veil and under the map's graticule, borders and coastlines. `band` limits them to
    // a range of depth (picking ignores it), and `widen` thickens them.
    const pastLayers = (suffix, band, pickable, widen = 1) => [
      new deck.ScatterplotLayer({
        id: `birth-dots${suffix}`, data: past, getPosition: (d) => d.birth,
        radiusUnits: 'common', billboard: true, ...gradient, solidShape: 'flat', ...band,
        getRadius: (d) => km(focus(d.index) > 0 ? 1.7 : 1.3), radiusMinPixels: .6, radiusMaxPixels: 9,
        getFillColor: (d) => [...base(d.index), alphaScale(d.index, 235, 255, 50)],
        ...common, pickable: pickable && common.pickable,
      }),
      new deck.PathLayer({
        id: `past${suffix}`, data: past, getPath: (d) => d.past,
        getColor: (d) => [...base(d.index), alphaScale(d.index, 245, 255, 55)],
        getWidth: (d) => km((focus(d.index) > 0 ? .3 : .23) * widen * THICK),
        ...strokes, widthMaxPixels: strokes.widthMaxPixels * widen, ...band, ...common, pickable: pickable && common.pickable,
      }),
    ];

    const rest = [
      new deck.PathLayer({
        id: 'graticule', data: world.graticule, getPath: (d) => d,
        getColor: [...tokens.graticule, dark ? 65 : 58], getWidth: km(.3),
        ...ink, ...planeStatic, parameters: NO_DEPTH,
      }),
      new deck.PathLayer({
        id: 'borders', data: world.borders, getPath: (d) => d,
        getColor: [...tokens.border, dark ? 200 : 210], getWidth: km(.105),
        ...ink, ...planeStatic, parameters: NO_DEPTH,
      }),
      new deck.PathLayer({
        id: 'coasts', data: world.coasts, getPath: (d) => d,
        getColor: [...tokens.coast, dark ? 225 : 235], getWidth: km(.14),
        ...ink, ...planeStatic, parameters: NO_DEPTH,
      }),
      new deck.PathLayer({
        id: 'rim', data: world.rim, getPath: (d) => d,
        getColor: [...tokens.coast, dark ? 185 : 200], getWidth: km(.15),
        ...ink, ...planeStatic, parameters: NO_DEPTH,
      }),

      // Subtle birth-place rings on the plane for lines not yet born, then faint future paths.
      new deck.ScatterplotLayer({
        id: 'unborn-anchors', data: unborn, getPosition: (d) => d.anchor,
        radiusUnits: 'common', billboard: false, stroked: true, filled: false,
        lineWidthUnits: 'common', getLineWidth: km(1), lineWidthMinPixels: .5,
        getRadius: km(3.5), radiusMinPixels: 1.5, radiusMaxPixels: 24,
        getLineColor: (d) => [...base(d.index), alphaScale(d.index, 85, 160, 30)],
        ...common, pickable: false,
      }),
      new deck.PathLayer({
        id: 'future', data: futures, getPath: (d) => d.path,
        getColor: (d) => [...base(d.index), alphaScale(d.index, 62, 150, 26)],
        getWidth: (d) => km((focus(d.index) > 0 ? .24 : .17) * THICK),
        ...strokes, ...common,
      }),

      // A pinpoint in a star-like bloom where each line meets the plane.
      new deck.IconLayer({
        id: 'glow', data: present,
        iconAtlas: glowAtlas, iconMapping: GLOW_MAPPING, getIcon: () => 'glow',
        getPosition: (d) => d.marker, sizeUnits: 'common', billboard: true, alphaCutoff: .001,
        getSize: (d) => km(((focus(d.index) > 0 ? 40 : 32) + 4 * d.pulse) * THICK), sizeMinPixels: 14 * THICK, sizeMaxPixels: GLOW_MAX_PX * THICK,
        getColor: (d) => [...base(d.index), alphaScale(d.index, dark ? 238 : 169, dark ? 255 : 219, 50)],
        opacity, pickable: false, parameters: NO_DEPTH,
        updateTriggers: { getColor: `${theme}:${hoveredIndex}`, getSize: `${hoveredIndex}:${time}:${kmPerPx}` },
      }),
      new deck.ScatterplotLayer({
        id: 'markers', data: present, getPosition: (d) => d.marker,
        radiusUnits: 'common', billboard: true, extensions: [solid], solidShape: 'point', solidLift: dark ? 1 : .15,
        getRadius: (d) => km((focus(d.index) > 0 ? 2.2 : 1.8) * THICK), radiusMinPixels: POINT_PX[0] * THICK, radiusMaxPixels: POINT_PX[1] * THICK,
        getFillColor: (d) => [...base(d.index), alphaScale(d.index, 255, 255, 130)],
        ...common,
      }),

      // Names beside the present points, outlined in the background colour.
      new deck.TextLayer({
        id: 'names', data: named, getPosition: (d) => d.marker, getText: (d) => scene.names[d.index],
        sizeUnits: 'pixels', billboard: true, getSize: nameSize,
        getPixelOffset: (d) => [nameOffset(d), 0], getTextAnchor: 'start', getAlignmentBaseline: 'center',
        getColor: (d) => [...base(d.index), Math.round(255 * (hovered(d)
          ? 1
          : nameFade * alphaScale(d.index, d.active ? 1 : .65, 1, d.active ? .35 : .25)))],
        fontFamily: NAME_FONT, fontWeight: 600, characterSet: scene.nameChars,
        fontSettings: { sdf: true, fontSize: 48, buffer: 8 }, outlineWidth: 5, outlineColor: [...tokens.bg, 225],
        opacity, pickable: !single, parameters: NO_DEPTH,
        updateTriggers: {
          getSize: nameTriggers, getPixelOffset: nameTriggers,
          getColor: `${nameTriggers}:${nameFade}`,
        },
      }),
    ];

    const veil = LAND ? [new deck.SolidPolygonLayer({
      id: 'land-veil', data: world.land, getPolygon: (d) => d,
      getFillColor: [...tokens.land, Math.round(255 * LAND_VEIL)],
      ...planeStatic, parameters: NO_DEPTH,
    })] : [];
    if (!GLASS) return { main: [...fills, ...pastLayers('', {}, true), ...veil, ...rest] };
    const [near, far] = GLASS_EDGES.map((edge) => planeZ - edge * heightKm);
    const soft = GLASS_SOFT * heightKm;
    return {
      fills,
      deep: pastLayers('-deep', { solidBandHigh: far, solidBandSoft: soft }, false, GLASS_WIDEN.deep),
      mid: pastLayers('-mid', { solidBandLow: far, solidBandHigh: near, solidBandSoft: soft }, false, GLASS_WIDEN.mid),
      main: [...pastLayers('', { solidBandLow: near, solidBandSoft: soft }, true), ...rest],
    };
  }

  // Smooth auto-orbit that pauses during interaction, line hover or "Keep the map still".
  let idleUntil = 0, orbitRate = 0, aligningNorth = false;
  const busy = (event) => {
    if (event?.type === 'pointerdown' || event?.type === 'touchstart' || event?.type === 'keydown') {
      aligningNorth = false;
    }
    idleUntil = performance.now() + IDLE_MS;
    requestRender();
  };
  for (const type of ['pointerdown', 'wheel', 'touchstart', 'keydown']) container.addEventListener(type, busy, { passive: true });
  container.addEventListener('pointermove', (event) => event.buttons && busy(event), { passive: true });

  // "Keep the map still", remembered per browser: holds the plane at mid-height, aligns North
  // upwards (rotationOrbit = 0) and stops auto-rotation.
  let stillness = still ? 1 : 0;
  const showToggle = () => stillToggle.setAttribute('aria-pressed', String(still));
  showToggle();
  stillToggle.addEventListener('click', () => {
    still = !still;
    if (still) {
      orbitRate = 0;
      if (reduceMotion.matches) viewState = { ...viewState, rotationOrbit: 0 };
      else aligningNorth = true;
    } else {
      aligningNorth = false;
    }
    showToggle();
    try { localStorage.setItem(STILL_KEY, still ? '1' : '0'); } catch { /* storage blocked */ }
    requestRender();
  });

  // Timeline play/pause, playback speed (1×, 2× or 3× for the whole cycle) and manual year scrubbing.
  let paused = reduceMotion.matches;
  let elapsed = 0;
  let manualS = reduceMotion.matches ? 1 : null;
  let speed = 1;
  const speedButtons = [...document.querySelectorAll('.speeds [data-speed]')];

  function syncPlayButton() {
    if (!playButton) return;
    playButton.dataset.paused = String(paused);
    const label = paused ? 'Play animation' : 'Pause animation';
    playButton.setAttribute('aria-label', label);
    playButton.title = label;
  }
  syncPlayButton();

  function syncScrubber(s, yearText) {
    if (!scrubInput) return;
    const raw = String(Math.round(s * 1000));
    if (document.activeElement !== scrubInput) scrubInput.value = raw;
    scrubInput.style.setProperty('--attr-min', scrubInput.min || '0');
    scrubInput.style.setProperty('--attr-max', scrubInput.max || '1000');
    scrubInput.style.setProperty('--control-value', scrubInput.value);
    scrubInput.setAttribute('aria-valuetext', yearText);
  }

  function play() {
    paused = false;
    if (manualS !== null) {
      // Resume sweeping cleanly from the scrubbed moment (or restart if already at today).
      elapsed = manualS >= .995 ? 0 : invertSweep(manualS) * scene.sweepMs;
      manualS = null;
    }
  }

  playButton?.addEventListener('click', () => {
    if (paused) play(); else paused = true;
    syncPlayButton();
    requestRender();
  });

  // Choosing a speed also plays, so "2×" always means "play at twice the speed".
  for (const button of speedButtons) {
    button.addEventListener('click', () => {
      speed = Number(button.dataset.speed);
      for (const other of speedButtons) other.setAttribute('aria-pressed', String(other === button));
      if (paused) play();
      syncPlayButton();
      requestRender();
    });
  }

  scrubInput?.addEventListener('input', () => {
    paused = true;
    manualS = Number(scrubInput.value) / 1000;
    syncPlayButton();
    requestRender();
  });

  reduceMotion.addEventListener('change', () => {
    paused = reduceMotion.matches;
    if (paused) manualS = 1;
    else { manualS = null; elapsed = 0; }
    syncPlayButton();
    requestRender();
  });

  let ready = false, intro = 1, lastTime = 0, rafId = 0, shownYear = '';

  function progressAt(ms) {
    const cycle = ms % scene.cycleMs;
    if (cycle < scene.sweepMs) return easeSweep(cycle / scene.sweepMs);
    if (cycle < scene.sweepMs + HOLD_MS) return 1;
    return 1 - smoothstep((cycle - scene.sweepMs - HOLD_MS) / RESET_MS);
  }

  function requestRender() {
    if (ready && !rafId) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  }

  function frame(time) {
    rafId = 0;
    const dt = Math.min(64, Math.max(0, time - lastTime));
    lastTime = time;

    if (intro < 1) intro = Math.min(1, intro + dt / INTRO_MS);
    const introOpacity = 1 - Math.pow(1 - intro, 3);

    const animating = !paused && scene.lines.length > 0;
    if (animating) elapsed = (elapsed + dt * speed) % scene.cycleMs;
    const s = scene.lines.length === 0 ? 1 : (manualS !== null ? manualS : progressAt(elapsed));

    if (aligningNorth) {
      const diff = ((((0 - viewState.rotationOrbit) % 360) + 540) % 360) - 180;
      if (Math.abs(diff) < .08 || reduceMotion.matches) {
        viewState = { ...viewState, rotationOrbit: 0 };
        aligningNorth = false;
      } else {
        viewState = { ...viewState, rotationOrbit: viewState.rotationOrbit + diff * Math.min(1, dt / 150) };
      }
    } else {
      const canOrbit = !still && !reduceMotion.matches && !paused && hoveredIndex < 0 && time > idleUntil;
      const targetOrbit = canOrbit ? 1 : 0;
      orbitRate += (targetOrbit - orbitRate) * Math.min(1, dt / 700);
      if (orbitRate > .001) {
        viewState = { ...viewState, rotationOrbit: viewState.rotationOrbit + dt * .0032 * orbitRate };
      }
    }

    const targetStill = still ? 1 : 0;
    stillness += (targetStill - stillness) * Math.min(1, dt / 240);
    const h = s + (STILL_HEIGHT - s) * stillness;

    const currentYear = Math.floor(Math.min(scene.now, scene.t0 + s * (scene.now - scene.t0)));
    const yearText = String(currentYear);
    if (yearText !== shownYear) yearLabel.textContent = shownYear = yearText;
    syncScrubber(s, yearText);

    const drawn = layers(s, h, introOpacity, time);
    deckgl.setProps({ viewState, layers: drawn.main });
    if (GLASS) {
      for (const name of ['fills', 'deep', 'mid']) glass[name].deck.setProps({ viewState, layers: drawn[name] });
      for (const name of ['deep', 'mid']) {
        const blur = Math.min(GLASS_MAX_BLUR, GLASS_BLUR * GLASS_DEPTH[name] * scene.heightKm * 2 ** viewState.zoom);
        const filter = `blur(${blur.toFixed(1)}px)`;
        if (glass[name].canvas.style.filter !== filter) glass[name].canvas.style.filter = filter;
      }
    }

    if (animating || intro < 1 || aligningNorth || orbitRate > .002 || Math.abs(targetStill - stillness) > .002) {
      rafId = requestAnimationFrame(frame);
    }
  }

  WorldlineTheme.onChange(() => {
    tokens = readTokens();
    theme += 1;
    requestRender();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) requestRender();
  });
  new ResizeObserver(fit).observe(container);

  // Additive filter over groups and individual worldlines (empty selection shows all).
  let allWorldlines = [], allGroups = [];
  const selected = new Set();
  const groupButtons = new Map();
  const lineBoxes = new Map();

  const lineLabel = (w) => w.name || `${w.id} (anonymous)`;

  function syncFilterUI() {
    if (!filterPanel) return;
    const active = selected.size > 0;
    for (const group of allGroups) {
      const btn = groupButtons.get(group.id);
      if (btn) btn.setAttribute('aria-pressed', String(group.worldlines.every((id) => selected.has(id))));
    }
    for (const [id, box] of lineBoxes) box.checked = selected.has(id);

    filterClear.hidden = !active;
    filterSummary.textContent = active
      ? `${selected.size} of ${allWorldlines.length} selected`
      : `All worldlines (${allWorldlines.length})`;
    if (openFilter) openFilter.textContent = active ? `Filter (${selected.size})` : 'Filter';
    if (filterPill) {
      filterPill.hidden = !active;
      if (active) {
        const activeGroups = allGroups.filter((g) => g.worldlines.every((id) => selected.has(id)));
        const covered = new Set(activeGroups.flatMap((g) => g.worldlines));
        const extra = [...selected].filter((id) => !covered.has(id));
        if (activeGroups.length && !extra.length) {
          filterPill.textContent = activeGroups.map((g) => g.name).join(' + ');
        } else if (selected.size === 1) {
          const only = allWorldlines.find((w) => selected.has(w.id));
          filterPill.textContent = only ? (only.name || only.id) : '1 worldline';
        } else {
          filterPill.textContent = `${selected.size} worldlines`;
        }
      }
    }
  }

  function syncFilterUrl() {
    const url = new URL(location.href);
    url.searchParams.delete('group');
    url.searchParams.delete('lines');
    if (selected.size > 0) {
      const activeGroups = allGroups.filter((g) => g.worldlines.every((id) => selected.has(id)));
      const covered = new Set(activeGroups.flatMap((g) => g.worldlines));
      const extra = [...selected].filter((id) => !covered.has(id));
      if (activeGroups.length) url.searchParams.set('group', activeGroups.map((g) => g.id).join(','));
      if (extra.length) url.searchParams.set('lines', extra.join(','));
    }
    history.replaceState(null, '', url);
  }

  function applyScene(worldlines, fitLifespan) {
    hoveredIndex = -1;
    scene = buildScene(worldlines, fitLifespan);
    shownYear = '';
    container.dataset.worldlines = String(scene.lines.length);
    if (timeline) {
      timeline.hidden = scene.lines.length === 0;
      if (yearStart) yearStart.textContent = String(Math.floor(scene.t0));
      if (yearEnd) yearEnd.textContent = String(Math.floor(scene.now));
    }
  }

  function applyFilter(userInitiated = false) {
    const active = selected.size > 0;
    const shownLines = active ? allWorldlines.filter((w) => selected.has(w.id)) : allWorldlines;
    applyScene(shownLines, active);
    if (reduceMotion.matches) {
      elapsed = scene.sweepMs;
      manualS = 1;
    } else if (userInitiated) {
      elapsed = 0;
      if (!paused) manualS = null;
    }
    syncFilterUI();
    if (userInitiated) syncFilterUrl();
    fit();
  }

  function buildFilter() {
    if (!filterPanel) return;
    groupButtons.clear();
    lineBoxes.clear();

    filterGroups.hidden = allGroups.length === 0;
    filterGroups.replaceChildren(...allGroups.map((group) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.setAttribute('aria-pressed', 'false');
      const title = document.createElement('span');
      title.textContent = group.name;
      const count = document.createElement('span');
      count.className = 'count';
      count.textContent = String(group.worldlines.length);
      btn.append(title, count);
      btn.addEventListener('click', () => {
        const allIn = group.worldlines.every((id) => selected.has(id));
        for (const id of group.worldlines) {
          if (allIn) selected.delete(id);
          else selected.add(id);
        }
        applyFilter(true);
      });
      groupButtons.set(group.id, btn);
      return btn;
    }));

    const memberGroups = new Map();
    for (const group of allGroups) {
      for (const id of group.worldlines) {
        const list = memberGroups.get(id) || [];
        list.push(group.name.toLowerCase());
        memberGroups.set(id, list);
      }
    }

    filterList.replaceChildren(...allWorldlines.map((w) => {
      const row = document.createElement('label');
      row.className = 'filter-item';
      const box = document.createElement('input');
      box.type = 'checkbox';
      const dot = document.createElement('span');
      dot.className = 'filter-dot';
      dot.style.setProperty('--dot', `var(--line-${(w.index % 6) + 1})`);
      const label = document.createElement('span');
      label.className = 'filter-label';
      if (w.name) {
        label.textContent = w.name;
      } else {
        const idText = document.createElement('code');
        idText.textContent = w.id;
        const anon = document.createElement('span');
        anon.className = 'filter-anon';
        anon.textContent = ' (anonymous)';
        label.append(idText, anon);
      }
      row.dataset.search = [lineLabel(w).toLowerCase(), w.id, ...(memberGroups.get(w.id) || [])].join(' ');
      box.addEventListener('change', () => {
        if (box.checked) selected.add(w.id);
        else selected.delete(w.id);
        applyFilter(true);
      });
      lineBoxes.set(w.id, box);
      row.append(box, dot, label);
      return row;
    }));

    filterClear?.addEventListener('click', () => {
      selected.clear();
      applyFilter(true);
    });

    filterSearch?.addEventListener('input', () => {
      const q = filterSearch.value.trim().toLowerCase();
      for (const row of filterList.children) {
        row.hidden = q !== '' && !row.dataset.search.includes(q);
      }
    });
  }

  const worldReady = fetch(new URL('assets/world.json', ROOT))
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
  const linesReady = fetch(new URL(single ? `api/worldlines/${single}` : 'api/worldlines', ROOT))
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
  const groupsReady = single
    ? Promise.resolve([])
    : fetch(new URL('api/groups', ROOT))
      .then((response) => (response.ok ? response.json() : []))
      .catch(() => []);

  Promise.all([worldReady, linesReady, groupsReady]).then(([worldData, lineData, groupData]) => {
    if (worldData) {
      world.land = worldData.land.map((polygon) => polygon.map(pairs));
      world.lakes = (worldData.lakes || []).map((polygon) => polygon.map(pairs));
      world.coasts = world.land.flat();
      world.borders = worldData.borders.map(pairs);
    }
    if (single && !lineData) document.getElementById('missing').hidden = false;
    if (single && lineData?.name) {
      const name = document.getElementById('line-name');
      name.textContent = lineData.name;
      name.style.setProperty('--name-color', `var(--line-${(lineData.index % 6) + 1})`);
      name.hidden = false;
      document.title = `${lineData.name} · The worldlines project`;
    }
    if (single) {
      applyScene([lineData].filter(Boolean), true);
      if (reduceMotion.matches) elapsed = scene.sweepMs;
    } else {
      allWorldlines = lineData || [];
      const validIds = new Set(allWorldlines.map((w) => w.id));
      allGroups = (groupData || [])
        .map((g) => ({ ...g, worldlines: (g.worldlines || []).filter((id) => validIds.has(id)) }))
        .filter((g) => g.worldlines.length > 0);
      const params = new URLSearchParams(location.search);
      for (const slug of (params.get('group') || '').split(',').filter(Boolean)) {
        const group = allGroups.find((g) => g.id === slug);
        if (group) group.worldlines.forEach((id) => selected.add(id));
      }
      for (const id of (params.get('lines') || '').split(',').filter(Boolean)) {
        if (validIds.has(id)) selected.add(id);
      }
      buildFilter();
      const active = selected.size > 0;
      applyScene(active ? allWorldlines.filter((w) => selected.has(w.id)) : allWorldlines, active);
      if (reduceMotion.matches) elapsed = scene.sweepMs;
      syncFilterUI();
    }
    intro = reduceMotion.matches ? 1 : 0;
    ready = true;
    fit();
  });
})();
