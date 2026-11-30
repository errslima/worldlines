// Space-time cube: x/y on the floor, time running upward.
// Worldlines are [t, x, y] keyframes sorted by t: t in 0..1 (bottom to top), x/y in -1..1.
// A repeated position is a stay and draws as a vertical segment.
window.WorldlineCube = (canvas, initialLines = []) => {
  const ctx = canvas.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const darkScheme = matchMedia('(prefers-color-scheme: dark)');
  const cycleMs = 14000;

  let lines = initialLines;

  let colors;
  let yaw = -.6, pitch = .42;
  let width = 0, height = 0, size = 1, cx = 0, cy = 0;
  let now = .6, start = performance.now(), last = start;
  let dragging = null;

  function readColors() {
    const s = getComputedStyle(document.documentElement);
    const v = (name) => s.getPropertyValue(name).trim();
    colors = {
      edge: v('--edge'), grid: v('--grid'), plane: v('--plane'),
      lines: [v('--line-1'), v('--line-2'), v('--line-3')],
    };
  }

  const lineColor = (i) => colors.lines[i % colors.lines.length];

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width; height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    size = Math.min(width / 4, height / 4);
    draw();
  }

  function project(x, y, t) {
    const z = t * 2 - 1;
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
    const rx = x * cosY - y * sinY;
    const ry = x * sinY + y * cosY;
    const cosP = Math.cos(pitch), sinP = Math.sin(pitch);
    const up = z * cosP + ry * sinP;
    const depth = ry * cosP - z * sinP;
    const p = 7 / (7 + depth);
    return [cx + rx * size * p, cy - up * size * p];
  }

  function at(line, t) {
    for (let i = 1; i < line.length; i++) {
      const [t1, x1, y1] = line[i];
      if (t <= t1) {
        const [t0, x0, y0] = line[i - 1];
        const k = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
        return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
      }
    }
    const end = line[line.length - 1];
    return [end[1], end[2]];
  }

  function segment(points) {
    ctx.beginPath();
    points.forEach(([x, y, t], i) => {
      const [px, py] = project(x, y, t);
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    });
  }

  function square(t) {
    segment([[-1, -1, t], [1, -1, t], [1, 1, t], [-1, 1, t], [-1, -1, t]]);
  }

  // Keep the cube's projected outline centred as it turns.
  function centre() {
    cx = cy = 0;
    const corners = [];
    for (const t of [0, 1]) for (const x of [-1, 1]) for (const y of [-1, 1]) corners.push(project(x, y, t));
    const xs = corners.map(([px]) => px), ys = corners.map(([, py]) => py);
    cx = width / 2 - (Math.min(...xs) + Math.max(...xs)) / 2;
    cy = height / 2 - (Math.min(...ys) + Math.max(...ys)) / 2;
  }

  function draw() {
    if (!width) return;
    centre();
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Floor map grid.
    ctx.strokeStyle = colors.grid;
    ctx.globalAlpha = .08;
    ctx.lineWidth = 1;
    for (let g = -1; g <= 1.001; g += .25) {
      segment([[g, -1, 0], [g, 1, 0]]); ctx.stroke();
      segment([[-1, g, 0], [1, g, 0]]); ctx.stroke();
    }

    // Cube edges.
    ctx.strokeStyle = colors.edge;
    ctx.globalAlpha = .35;
    square(0); ctx.stroke();
    square(1); ctx.stroke();
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      segment([[x, y, 0], [x, y, 1]]); ctx.stroke();
    }

    // Footprints: each path's shadow on the map.
    ctx.setLineDash([3, 5]);
    ctx.lineWidth = 1.5;
    lines.forEach((line, i) => {
      ctx.strokeStyle = lineColor(i);
      ctx.globalAlpha = .35;
      segment(line.map(([, x, y]) => [x, y, 0])); ctx.stroke();
    });
    ctx.setLineDash([]);

    // Future part of each worldline, faint.
    ctx.lineWidth = 2;
    lines.forEach((line, i) => {
      ctx.strokeStyle = lineColor(i);
      ctx.globalAlpha = .22;
      segment(line.map(([t, x, y]) => [x, y, t])); ctx.stroke();
    });

    // The present: a plane sweeping up through time.
    ctx.fillStyle = colors.plane;
    ctx.strokeStyle = colors.plane;
    ctx.globalAlpha = .08;
    square(now); ctx.fill();
    ctx.globalAlpha = .5;
    ctx.lineWidth = 1;
    square(now); ctx.stroke();

    // Past part of each worldline, solid, ending in a marker at the present.
    lines.forEach((line, i) => {
      const past = line.filter(([t]) => t < now).map(([t, x, y]) => [x, y, t]);
      const [x, y] = at(line, now);
      past.push([x, y, now]);
      ctx.strokeStyle = lineColor(i);
      ctx.fillStyle = lineColor(i);
      ctx.globalAlpha = 1;
      ctx.lineWidth = 3;
      segment(past); ctx.stroke();

      const [px, py] = project(x, y, now);
      ctx.globalAlpha = .25;
      ctx.beginPath(); ctx.arc(px, py, 9, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI * 2); ctx.fill();
    });
  }

  function frame(time) {
    const dt = time - last;
    last = time;
    if (!reduceMotion.matches) {
      now = ((time - start) % cycleMs) / cycleMs;
      if (!dragging) yaw += dt * .00006;
    }
    draw();
    requestAnimationFrame(frame);
  }

  function turn(dYaw, dPitch) {
    yaw += dYaw;
    pitch = Math.min(1.1, Math.max(.05, pitch + dPitch));
    draw();
  }

  canvas.addEventListener('pointerdown', (e) => {
    dragging = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    turn((e.clientX - dragging.x) * .008, (e.clientY - dragging.y) * .006);
    dragging = { x: e.clientX, y: e.clientY };
  });
  const release = () => { dragging = null; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, -.08], ArrowDown: [0, .08] }[e.key];
    if (!step) return;
    e.preventDefault();
    turn(...step);
  });

  darkScheme.addEventListener('change', () => { readColors(); draw(); });
  new ResizeObserver(resize).observe(canvas);
  readColors();
  resize();
  requestAnimationFrame(frame);

  return {
    setLines(next) { lines = next; draw(); },
  };
};
