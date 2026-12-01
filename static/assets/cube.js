// Space-time preview cube: x/y on the floor, time running upward.
// Worldlines are [t, x, y] stops sorted by t: t in 0..1 (bottom to top), x/y in -1..1.
// Matches the main map's palette, smooth move bevels, luminous intersection and eased sweep cycle.
window.WorldlineCube = (canvas, initialLines = []) => {
  const ctx = canvas.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const darkScheme = matchMedia('(prefers-color-scheme: dark)');
  const MIN_SWEEP_MS = 12000, HOLD_MS = 2400, RESET_MS = 1200;
  const MAX_YEARS_PER_SECOND = 2, EASE_PEAK = 1.34;
  const IDLE_MS = 2500;
  let sweepMs = MIN_SWEEP_MS, cycleMs = MIN_SWEEP_MS + HOLD_MS + RESET_MS;

  const smoothstep = (u) => u * u * (3 - 2 * u);
  const easeSweep = (u) => .32 * u + .68 * smoothstep(u);

  function curveLine(raw) {
    if (!raw.length) return [];
    const stops = raw.map(([t, x, y]) => [t, x, y]);
    if (stops.length === 1) return stops;

    const samePlace = (a, b) => Math.hypot(a[1] - b[1], a[2] - b[2]) < 1e-5;
    const bevels = stops.slice(0, -1).map((a, i) => {
      const b = stops[i + 1];
      if (samePlace(a, b) || b[0] > a[0]) return 0;
      const before = i > 0 && samePlace(stops[i - 1], a) ? (a[0] - stops[i - 1][0]) * .38 : 0;
      const after = i + 2 < stops.length && samePlace(b, stops[i + 2]) ? (stops[i + 2][0] - b[0]) * .38 : 0;
      return Math.min(.022, before, after);
    });

    const out = [];
    const push = (pt) => {
      const prev = out[out.length - 1];
      if (!prev || prev[0] < pt[0] || Math.hypot(prev[1] - pt[1], prev[2] - pt[2]) > 1e-5) out.push(pt);
    };

    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i], b = stops[i + 1];
      if (samePlace(a, b)) {
        const ta = a[0] + (i > 0 ? bevels[i - 1] : 0);
        const tb = b[0] - (i + 1 < bevels.length ? bevels[i + 1] : 0);
        push([ta, a[1], a[2]]);
        if (tb > ta) push([tb, a[1], a[2]]);
      } else {
        const ta = a[0] - bevels[i], tb = b[0] + bevels[i];
        const steps = 16;
        for (let k = 0; k <= steps; k++) {
          const u = k / steps, s = smoothstep(u);
          push([ta + (tb - ta) * u, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s]);
        }
      }
    }
    return out;
  }

  let lines = initialLines.map(curveLine);
  let meta = null;
  let colors;
  let yaw = -.58, pitch = .46;
  let width = 0, height = 0, size = 1, cx = 0, cy = 0;
  let now = reduceMotion.matches ? 1 : 0;
  let elapsed = 0, lastTime = 0, rafId = 0, idleUntil = 0, yawRate = 0;
  let dragging = null;

  function readColors() {
    const s = getComputedStyle(document.documentElement);
    const v = (name) => s.getPropertyValue(name).trim();
    colors = {
      edge: v('--edge'), grid: v('--grid'), muted: v('--muted'),
      planeFill: v('--plane-land'), planeStroke: v('--plane-coast'),
      lines: [v('--line-1'), v('--line-2'), v('--line-3')],
    };
  }

  const lineColor = (i) => colors.lines[i % colors.lines.length];

  function project3d(x, y, t) {
    const z = (t * 2 - 1) * .85;
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
    const rx = x * cosY - y * sinY;
    const ry = x * sinY + y * cosY;
    const cosP = Math.cos(pitch), sinP = Math.sin(pitch);
    const up = z * cosP + ry * sinP;
    const depth = ry * cosP - z * sinP;
    const p = 11 / (11 + depth);
    return [cx + rx * size * p, cy - up * size * p, depth];
  }

  function at(line, t) {
    if (t <= line[0][0]) return [line[0][1], line[0][2]];
    for (let i = 1; i < line.length; i++) {
      const [t1, x1, y1] = line[i];
      if (t <= t1) {
        const [t0, x0, y0] = line[i - 1];
        const k = t1 === t0 ? 1 : (t - t0) / (t1 - t0);
        return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
      }
    }
    const end = line[line.length - 1];
    return [end[1], end[2]];
  }

  function stretch(line, from, to) {
    from = Math.max(from, line[0][0]);
    to = Math.min(to, line[line.length - 1][0]);
    if (from >= to) return null;
    const [fx, fy] = at(line, from), [tx, ty] = at(line, to);
    return [[fx, fy, from], ...line.filter(([t]) => t > from && t < to).map(([t, x, y]) => [x, y, t]), [tx, ty, to]];
  }

  function segment(points) {
    ctx.beginPath();
    points.forEach(([x, y, t], i) => {
      const [px, py] = project3d(x, y, t);
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    });
  }

  function square(t) {
    segment([[-1, -1, t], [1, -1, t], [1, 1, t], [-1, 1, t], [-1, -1, t]]);
  }

  function centre() {
    cx = cy = 0;
    const corners = [];
    for (const t of [0, 1]) for (const x of [-1, 1]) for (const y of [-1, 1]) corners.push(project3d(x, y, t));
    const xs = corners.map(([px]) => px), ys = corners.map(([, py]) => py);
    cx = width / 2 - (Math.min(...xs) + Math.max(...xs)) / 2;
    cy = height / 2 - (Math.min(...ys) + Math.max(...ys)) / 2;
  }

  function draw() {
    if (!width) return;
    const dark = darkScheme.matches;
    centre();
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Subtle floor graticule.
    ctx.strokeStyle = colors.grid;
    ctx.globalAlpha = dark ? .07 : .06;
    ctx.lineWidth = 1;
    for (let g = -1; g <= 1.001; g += .5) {
      segment([[g, -1, 0], [g, 1, 0]]); ctx.stroke();
      segment([[-1, g, 0], [1, g, 0]]); ctx.stroke();
    }

    // Depth-cued cube edges: farther edges recede so spatial orientation never flips.
    const cubeEdges = [
      [[-1, -1, 0], [1, -1, 0]], [[1, -1, 0], [1, 1, 0]], [[1, 1, 0], [-1, 1, 0]], [[-1, 1, 0], [-1, -1, 0]],
      [[-1, -1, 1], [1, -1, 1]], [[1, -1, 1], [1, 1, 1]], [[1, 1, 1], [-1, 1, 1]], [[-1, 1, 1], [-1, -1, 1]],
      [[-1, -1, 0], [-1, -1, 1]], [[1, -1, 0], [1, -1, 1]], [[1, 1, 0], [1, 1, 1]], [[-1, 1, 0], [-1, 1, 1]],
    ];
    ctx.strokeStyle = colors.edge;
    ctx.lineWidth = 1;
    for (const [a, b] of cubeEdges) {
      const [, , da] = project3d(...a), [, , db] = project3d(...b);
      const nearness = 1 - Math.max(0, Math.min(1, ((da + db) / 2 + 1.4) / 2.8));
      ctx.globalAlpha = .08 + nearness * .18;
      segment([a, b]);
      ctx.stroke();
    }

    // Quiet floor shadow of each trajectory.
    ctx.setLineDash([2, 5]);
    ctx.lineWidth = 1.1;
    lines.forEach((line, i) => {
      ctx.strokeStyle = lineColor(i);
      ctx.globalAlpha = .22;
      segment(line.map(([, x, y]) => [x, y, 0]));
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // Past stretches and birth origin dots sit softly beneath the plane (~50% quieter so focus
    // stays on the present and future).
    lines.forEach((line, i) => {
      if (now < line[0][0]) return;
      const col = lineColor(i);
      const [bx, by] = project3d(line[0][1], line[0][2], line[0][0]);
      ctx.fillStyle = col;
      ctx.globalAlpha = .42;
      ctx.beginPath(); ctx.arc(bx, by, 2.3, 0, Math.PI * 2); ctx.fill();

      const past = stretch(line, line[0][0], now);
      if (past) {
        ctx.strokeStyle = col;
        ctx.globalAlpha = .46;
        ctx.lineWidth = 2.3;
        segment(past);
        ctx.stroke();
      }
    });

    // The sweeping "now" plane, using the same quiet surface tones as the world map.
    ctx.fillStyle = colors.planeFill;
    ctx.globalAlpha = dark ? .52 : .56;
    square(now);
    ctx.fill();
    ctx.strokeStyle = colors.planeStroke;
    ctx.globalAlpha = dark ? .55 : .65;
    ctx.lineWidth = .85;
    square(now);
    ctx.stroke();

    // Future stretches above the plane, then luminous intersection bloom and collared marker.
    lines.forEach((line, i) => {
      const col = lineColor(i);
      const fut = stretch(line, now, 1);
      if (fut) {
        ctx.strokeStyle = col;
        ctx.globalAlpha = .62;
        ctx.lineWidth = 2.4;
        segment(fut);
        ctx.stroke();
      }
      if (now < line[0][0] || now > line[line.length - 1][0] + 1e-7) return;

      const wake = stretch(line, now - .06, now);
      if (wake && Math.hypot(wake[wake.length - 1][0] - wake[0][0], wake[wake.length - 1][1] - wake[0][1]) > 1e-3) {
        ctx.strokeStyle = col;
        ctx.globalAlpha = .95;
        ctx.lineWidth = 3.4;
        segment(wake);
        ctx.stroke();
      }

      const [x, y] = at(line, now);
      const [px, py] = project3d(x, y, now);

      // Elliptical halo lying on the tilted plane.
      ctx.strokeStyle = col;
      ctx.globalAlpha = .45;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(px, py, 9.5, Math.max(3.5, 9.5 * Math.sin(pitch)), 0, 0, Math.PI * 2);
      ctx.stroke();

      // Soft radial optical glow.
      const grad = ctx.createRadialGradient(px, py, 0, px, py, 18);
      grad.addColorStop(0, col);
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      ctx.globalAlpha = dark ? .42 : .28;
      ctx.beginPath(); ctx.arc(px, py, 18, 0, Math.PI * 2); ctx.fill();

      // Crisp white-collared present marker.
      ctx.globalAlpha = 1;
      ctx.fillStyle = col;
      ctx.strokeStyle = dark ? 'rgba(255,255,255,0.88)' : 'rgba(255,255,255,0.96)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });

    // Subtle start/now year annotations anchored to the outer silhouette pillars at any rotation.
    if (lines.length && meta && Number.isFinite(meta.startYear) && Number.isFinite(meta.endYear)) {
      const pillars = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      const leftPillar = pillars.reduce((best, c) => (project3d(c[0], c[1], .5)[0] < project3d(best[0], best[1], .5)[0] ? c : best));
      const rightPillar = pillars.reduce((best, c) => (project3d(c[0], c[1], .5)[0] > project3d(best[0], best[1], .5)[0] ? c : best));
      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = colors.muted;
      ctx.globalAlpha = .72;
      ctx.textBaseline = 'middle';
      const [bx, by] = project3d(leftPillar[0], leftPillar[1], 0);
      const [tx, ty] = project3d(leftPillar[0], leftPillar[1], 1);
      ctx.textAlign = 'right';
      ctx.fillText(String(meta.startYear), bx - 8, by);
      ctx.fillText(String(meta.endYear), tx - 8, ty);
      if (!reduceMotion.matches) {
        const [mx, my] = project3d(rightPillar[0], rightPillar[1], now);
        const curYear = Math.floor(Math.min(meta.endYear, meta.startYear + now * (meta.endYear - meta.startYear)));
        ctx.globalAlpha = .9;
        ctx.textAlign = 'left';
        ctx.fillText(String(curYear), mx + 8, my);
      }
    }
    ctx.globalAlpha = 1;
  }

  function progressAt(ms) {
    const c = ms % cycleMs;
    if (c < sweepMs) return easeSweep(c / sweepMs);
    if (c < sweepMs + HOLD_MS) return 1;
    return 1 - smoothstep((c - sweepMs - HOLD_MS) / RESET_MS);
  }

  function requestRender() {
    if (!rafId) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width; height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    size = Math.min(width / 3.85, height / 3.85);
    draw();
  }

  function frame(time) {
    rafId = 0;
    const dt = Math.min(64, Math.max(0, time - lastTime));
    lastTime = time;

    const animating = !reduceMotion.matches;
    if (animating) {
      elapsed = (elapsed + dt) % cycleMs;
      now = progressAt(elapsed);
    } else {
      now = 1;
    }

    const canSpin = animating && !dragging && time > idleUntil;
    yawRate += ((canSpin ? 1 : 0) - yawRate) * Math.min(1, dt / 600);
    if (yawRate > .001) yaw += dt * .000055 * yawRate;

    draw();
    if (animating || yawRate > .002) rafId = requestAnimationFrame(frame);
  }

  function turn(dYaw, dPitch) {
    yaw += dYaw;
    pitch = Math.min(1.1, Math.max(.12, pitch + dPitch));
    idleUntil = performance.now() + IDLE_MS;
    draw();
    requestRender();
  }

  canvas.addEventListener('pointerdown', (e) => {
    dragging = { x: e.clientX, y: e.clientY };
    idleUntil = performance.now() + IDLE_MS;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    turn((e.clientX - dragging.x) * .008, (e.clientY - dragging.y) * .006);
    dragging = { x: e.clientX, y: e.clientY };
  });
  const release = () => {
    dragging = null;
    idleUntil = performance.now() + IDLE_MS;
    requestRender();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, -.08], ArrowDown: [0, .08] }[e.key];
    if (!step) return;
    e.preventDefault();
    turn(...step);
  });

  darkScheme.addEventListener('change', () => { readColors(); draw(); });
  reduceMotion.addEventListener('change', () => {
    now = reduceMotion.matches ? 1 : progressAt(elapsed);
    draw();
    requestRender();
  });
  new ResizeObserver(resize).observe(canvas);
  readColors();
  resize();
  requestRender();

  return {
    setLines(next, nextMeta = null) {
      lines = next.map(curveLine);
      meta = nextMeta;
      const years = meta ? (meta.years ?? (meta.endYear - meta.startYear)) : 0;
      const nextSweep = Number.isFinite(years) && years > 0
        ? Math.max(MIN_SWEEP_MS, years * (EASE_PEAK / MAX_YEARS_PER_SECOND) * 1000)
        : MIN_SWEEP_MS;
      const nextCycle = nextSweep + HOLD_MS + RESET_MS;
      if (nextCycle !== cycleMs) elapsed = (elapsed / cycleMs) * nextCycle;
      sweepMs = nextSweep;
      cycleMs = nextCycle;
      draw();
      requestRender();
    },
  };
};
