// Module 1.3 sign-in page: animated background: shaded 3D boxes (cartons) drifting and turning slowly.
// Plain canvas 2D with a small perspective projection, no libraries.
// Respects "reduce motion" (draws one still frame) and pauses when the tab is hidden.
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  const FACES = [ // vertex indexes, outward normal
    [[0, 1, 2, 3], [0, 0, -1]], [[5, 4, 7, 6], [0, 0, 1]],
    [[4, 0, 3, 7], [-1, 0, 0]], [[1, 5, 6, 2], [1, 0, 0]],
    [[4, 5, 1, 0], [0, -1, 0]], [[3, 2, 6, 7], [0, 1, 0]],
  ];
  const VERTS = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
  const LIGHT = norm([-0.45, -0.7, -0.55]);
  const PALETTE = [[244, 123, 32], [244, 123, 32], [109, 110, 113], [205, 209, 207], [255, 192, 0]];

  function norm(v) { const l = Math.hypot(...v); return v.map(x => x / l); }
  function rotate([x, y, z], [ax, ay, az]) {
    let c = Math.cos(ax), s = Math.sin(ax);
    [y, z] = [y * c - z * s, y * s + z * c];
    c = Math.cos(ay); s = Math.sin(ay);
    [x, z] = [x * c + z * s, -x * s + z * c];
    c = Math.cos(az); s = Math.sin(az);
    [x, y] = [x * c - y * s, x * s + y * c];
    return [x, y, z];
  }

  function start(canvas, opts = {}) {
    const ctx = canvas.getContext('2d');
    const count = opts.count || 18;
    const speed = opts.speed || 1;
    let w = 0, h = 0, dpr = 1, raf = 0, last = 0, mouseX = 0, mouseY = 0;

    const rand = (a, b) => a + Math.random() * (b - a);
    const boxes = Array.from({ length: count }, (_, i) => spawn(true, i));
    function spawn(anywhere, i = 0) {
      const z = rand(6, 22);
      return {
        x: rand(-1.1, 1.1), y: anywhere ? rand(-1.2, 1.2) : 1.35, z,
        sx: rand(0.35, 0.75), sy: rand(0.25, 0.5), sz: rand(0.3, 0.6),   // carton proportions
        rot: [rand(0, 6.28), rand(0, 6.28), rand(0, 6.28)],
        spin: [rand(-0.25, 0.25), rand(-0.35, 0.35), rand(-0.15, 0.15)],
        rise: rand(0.025, 0.06),
        color: PALETTE[(i + Math.floor(rand(0, 5))) % PALETTE.length],
        tape: Math.random() < 0.6,
      };
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function draw(dt) {
      ctx.clearRect(0, 0, w, h);
      const f = Math.min(w, h) * 1.15;
      const camX = mouseX * 0.6, camY = mouseY * 0.4; // gentle parallax
      const order = boxes.slice().sort((a, b) => b.z - a.z);
      for (const b of order) {
        if (dt) {
          b.y -= b.rise * dt * speed;
          for (let k = 0; k < 3; k++) b.rot[k] += b.spin[k] * dt * speed;
          if (b.y < -1.4) Object.assign(b, spawn(false));
        }
        const cx = b.x * (w * 0.5) / f * b.z, cy = b.y * (h * 0.5) / f * b.z; // world position from screen fraction
        const pts = VERTS.map(v => {
          const r = rotate([v[0] * b.sx, v[1] * b.sy, v[2] * b.sz], b.rot);
          const X = r[0] + cx - camX, Y = r[1] + cy - camY, Z = r[2] + b.z;
          return [w / 2 + (X * f) / Z, h / 2 + (Y * f) / Z, Z];
        });
        const fog = Math.max(0.25, 1 - (b.z - 6) / 22);
        for (const [idx, n] of FACES) {
          const rn = rotate(n, b.rot);
          // back-face cull using the face centre as the view direction
          const c = idx.reduce((s, i) => [s[0] + pts[i][0], s[1] + pts[i][1]], [0, 0]);
          const a = pts[idx[0]], p1 = pts[idx[1]], p2 = pts[idx[2]];
          const cross = (p1[0] - a[0]) * (p2[1] - a[1]) - (p1[1] - a[1]) * (p2[0] - a[0]);
          if (cross <= 0) continue;
          const lit = 0.62 + 0.45 * Math.max(0, rn[0] * LIGHT[0] + rn[1] * LIGHT[1] + rn[2] * LIGHT[2]);
          const [r, g, bl] = b.color.map(ch => Math.min(255, Math.round(ch * lit)));
          ctx.beginPath();
          idx.forEach((i, k) => (k ? ctx.lineTo(pts[i][0], pts[i][1]) : ctx.moveTo(pts[i][0], pts[i][1])));
          ctx.closePath();
          ctx.fillStyle = `rgba(${r},${g},${bl},${0.92 * fog})`;
          ctx.fill();
          ctx.strokeStyle = `rgba(255,255,255,${0.35 * fog})`;
          ctx.lineWidth = 1;
          ctx.stroke();
          if (b.tape && (n[1] !== 0)) { // packing tape across top and bottom faces
            const m1 = mid(pts[idx[0]], pts[idx[1]]), m2 = mid(pts[idx[3]], pts[idx[2]]);
            ctx.beginPath(); ctx.moveTo(m1[0], m1[1]); ctx.lineTo(m2[0], m2[1]);
            ctx.strokeStyle = `rgba(255,255,255,${0.5 * fog})`;
            ctx.lineWidth = Math.max(1.5, 5 * (1 / (pts[idx[0]][2] / 8)));
            ctx.stroke();
          }
          void c;
        }
      }
    }
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];

    function frame(t) {
      const dt = last ? Math.min((t - last) / 1000, 0.05) : 0;
      last = t;
      draw(dt);
      raf = requestAnimationFrame(frame);
    }
    function play() {
      cancelAnimationFrame(raf); last = 0;
      if (reduce.matches) { draw(0); return; }
      raf = requestAnimationFrame(frame);
    }

    let stopped = false;
    const onResize = () => { resize(); if (reduce.matches) draw(0); };
    const onMove = (e) => {
      mouseX = (e.clientX / window.innerWidth - 0.5);
      mouseY = (e.clientY / window.innerHeight - 0.5);
    };
    const onVisible = () => { if (!stopped) (document.hidden ? cancelAnimationFrame(raf) : play()); };
    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('visibilitychange', onVisible);
    reduce.addEventListener?.('change', play);
    resize();
    play();
    // stop() removes everything, so the page can unmount cleanly (React).
    return {
      stop: () => {
        stopped = true;
        cancelAnimationFrame(raf);
        window.removeEventListener('resize', onResize);
        window.removeEventListener('pointermove', onMove);
        document.removeEventListener('visibilitychange', onVisible);
        reduce.removeEventListener?.('change', play);
      },
    };
  }

export default start;
