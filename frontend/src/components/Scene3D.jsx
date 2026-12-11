import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const GREEN = 0xf57c00;
const GREEN_DEEP = 0xe06900;
const MINT = 0xffd8a8;
const WHITE = 0xffffff;

/* ---------- shared textures ---------- */

/** Parcel texture: off-white carton with green tape and a barcode label. */
function parcelTexture(renderer) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#fafafa';
  g.fillRect(0, 0, 512, 512);
  // subtle fibre noise
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(160, 120, 80,${Math.random() * 0.05})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // tape
  g.fillStyle = '#f57c00';
  g.fillRect(0, 214, 512, 84);
  g.fillStyle = 'rgba(255, 255, 255,.18)';
  g.fillRect(0, 222, 512, 8);
  // label + barcode
  g.fillStyle = '#ffffff';
  g.fillRect(300, 340, 170, 120);
  g.fillStyle = '#2b2b2b';
  let x = 314;
  while (x < 456) {
    const w = 2 + Math.floor(Math.random() * 5);
    g.fillRect(x, 352, w, 62);
    x += w + 2 + Math.floor(Math.random() * 4);
  }
  g.fillRect(314, 424, 90, 8);
  g.fillRect(314, 438, 60, 8);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

/* ---------- login scene: floating parcels ---------- */

function buildLogin(scene, camera, renderer, disposables) {
  camera.fov = 34;
  camera.position.set(0, 5.5, 24);

  const tex = parcelTexture(renderer);
  disposables.push(tex);
  const mats = [
    new THREE.MeshPhysicalMaterial({ color: GREEN, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.2 }),
    new THREE.MeshPhysicalMaterial({ color: WHITE, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.15 }),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }),
    new THREE.MeshPhysicalMaterial({ color: MINT, roughness: 0.4, clearcoat: 0.6 }),
    new THREE.MeshPhysicalMaterial({ color: GREEN_DEEP, roughness: 0.35, metalness: 0.1, clearcoat: 0.6 }),
  ];
  const geo = new RoundedBoxGeometry(1, 1, 1, 5, 0.08);
  disposables.push(geo, ...mats);

  // Seeded RNG so the layout is the same on every visit.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const boxes = [];
  const COUNT = 46;
  for (let i = 0; i < COUNT; i++) {
    const s = 0.7 + rnd() * 1.9;
    const mesh = new THREE.Mesh(geo, mats[i % 7 === 0 ? 4 : i % 3 === 0 ? 2 : i % 4 === 0 ? 1 : i % 5 === 0 ? 3 : i % 2 ? 0 : 1]);
    mesh.scale.set(s * (0.9 + rnd() * 0.5), s * (0.7 + rnd() * 0.5), s);
    const angle = rnd() * Math.PI * 2;
    const radius = 5 + rnd() * 15;
    mesh.position.set(Math.cos(angle) * radius * 1.25, 0.8 + rnd() * 9, -Math.abs(Math.sin(angle) * radius) + 4);
    // Keep the headline area (left side) clear: push those boxes far back into the fog.
    if (mesh.position.x < 3) {
      mesh.position.z = -12 - rnd() * 12;
      mesh.position.x -= 4;
    }
    mesh.rotation.set(rnd() * Math.PI, rnd() * Math.PI, rnd() * Math.PI);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = {
      baseY: mesh.position.y,
      amp: 0.25 + rnd() * 0.6,
      speed: 0.35 + rnd() * 0.6,
      phase: rnd() * Math.PI * 2,
      rx: (rnd() - 0.5) * 0.25,
      ry: (rnd() - 0.5) * 0.35,
    };
    scene.add(mesh);
    boxes.push(mesh);
  }

  // Pallet stack: neat cluster of parcels on a pallet, centre-right.
  const stack = new THREE.Group();
  const palletMat = new THREE.MeshStandardMaterial({ color: 0xc89b6d, roughness: 0.9 });
  disposables.push(palletMat);
  const pallet = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.35, 3.4), palletMat);
  disposables.push(pallet.geometry);
  pallet.position.y = 0.18;
  pallet.castShadow = pallet.receiveShadow = true;
  stack.add(pallet);
  for (let x = 0; x < 3; x++)
    for (let z = 0; z < 2; z++)
      for (let y = 0; y < 2 + ((x + z) % 2); y++) {
        const b = new THREE.Mesh(geo, y === 2 ? mats[0] : mats[2]);
        b.scale.set(1.36, 1.1, 1.6);
        b.position.set(-1.45 + x * 1.45, 0.92 + y * 1.13, -0.82 + z * 1.65);
        b.castShadow = b.receiveShadow = true;
        stack.add(b);
      }
  stack.position.set(6.5, 0, -3);
  stack.rotation.y = -0.55;
  scene.add(stack);

  // Floating spark particles.
  const pCount = 160;
  const pGeo = new THREE.BufferGeometry();
  const pos = new Float32Array(pCount * 3);
  for (let i = 0; i < pCount; i++) {
    pos[i * 3] = (rnd() - 0.5) * 44;
    pos[i * 3 + 1] = rnd() * 14;
    pos[i * 3 + 2] = (rnd() - 0.5) * 24 - 4;
  }
  pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pMat = new THREE.PointsMaterial({ color: GREEN, size: 0.09, transparent: true, opacity: 0.7, depthWrite: false });
  const points = new THREE.Points(pGeo, pMat);
  scene.add(points);
  disposables.push(pGeo, pMat);

  return (t, mouse) => {
    for (const b of boxes) {
      const u = b.userData;
      b.position.y = u.baseY + Math.sin(t * u.speed + u.phase) * u.amp;
      b.rotation.x += u.rx * 0.01;
      b.rotation.y += u.ry * 0.01;
    }
    stack.rotation.y = -0.55 + Math.sin(t * 0.25) * 0.12;
    const arr = pGeo.attributes.position.array;
    for (let i = 0; i < pCount; i++) {
      arr[i * 3 + 1] += 0.006 + (i % 5) * 0.002;
      if (arr[i * 3 + 1] > 14) arr[i * 3 + 1] = 0;
    }
    pGeo.attributes.position.needsUpdate = true;

    // Framed on the pallet stack (right) so the hero text on the left stays clear.
    camera.position.x += (4.5 + mouse.x * 2.4 - camera.position.x) * 0.04;
    camera.position.y += (5.5 + mouse.y * 1.4 - camera.position.y) * 0.04;
    camera.lookAt(4.5, 3, 0);
  };
}

const smooth = (x) => x * x * (3 - 2 * x);

/* ---------- processing scene: Excel sheet -> data cubes -> 3D bar chart ---------- */

/** Spreadsheet texture: green header row, grid lines and filled cells. */
function sheetTexture(renderer) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 640;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 512, 640);
  g.fillStyle = '#f57c00';
  g.fillRect(0, 0, 512, 70);
  g.fillStyle = '#ffffff';
  g.font = 'bold 34px Inter, Arial, sans-serif';
  g.fillText('Summary.xlsx', 24, 47);
  const rows = 14;
  const cols = 4;
  const ch = (640 - 90) / rows;
  const cw = 512 / cols;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const x = col * cw;
      const y = 90 + r * ch;
      if (col === 0) g.fillStyle = '#fff6eb';
      else g.fillStyle = (r + col) % 3 === 0 ? '#ffd8a8' : '#ffffff';
      g.fillRect(x + 2, y + 2, cw - 4, ch - 4);
      g.fillStyle = col === 0 ? '#e06900' : '#5f5955';
      g.fillRect(x + 12, y + ch / 2 - 4, col === 0 ? 60 : 30 + ((r * 7 + col * 13) % 60), 8);
    }
  }
  g.strokeStyle = '#ffd8a8';
  g.lineWidth = 2;
  for (let r = 0; r <= rows; r++) {
    g.beginPath();
    g.moveTo(0, 90 + r * ch);
    g.lineTo(512, 90 + r * ch);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

function buildProcessing(scene, camera, renderer, disposables) {
  camera.fov = 32;
  camera.position.set(0.6, 4.2, 13.5);
  const keep = (x) => (disposables.push(x), x);

  const world = new THREE.Group();
  scene.add(world);

  // Spreadsheet panel (left)
  const sheetTex = keep(sheetTexture(renderer));
  const sheet = new THREE.Group();
  const panel = new THREE.Mesh(
    keep(new RoundedBoxGeometry(2.6, 3.25, 0.16, 4, 0.06)),
    [
      keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 1 })),
      keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 1 })),
      keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 1 })),
      keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 1 })),
      keep(new THREE.MeshStandardMaterial({ map: sheetTex, roughness: 0.6 })),
      keep(new THREE.MeshPhysicalMaterial({ color: GREEN, roughness: 0.3, clearcoat: 1 })),
    ]
  );
  panel.castShadow = true;
  sheet.add(panel);
  // scan line sweeping over the sheet
  const scanMat = keep(new THREE.MeshBasicMaterial({ color: 0xff9800, transparent: true, opacity: 0.55 }));
  const scan = new THREE.Mesh(keep(new THREE.BoxGeometry(2.7, 0.05, 0.05)), scanMat);
  scan.position.z = 0.12;
  sheet.add(scan);
  sheet.position.set(-3.6, 2.3, 0);
  sheet.rotation.y = 0.42;
  world.add(sheet);

  // Base platform for the chart (right)
  const base = new THREE.Mesh(
    keep(new THREE.CylinderGeometry(2.7, 2.9, 0.28, 64)),
    keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.35, clearcoat: 0.8 }))
  );
  base.position.set(2.6, 0.14, 0);
  base.receiveShadow = true;
  base.castShadow = true;
  world.add(base);
  const rimRing = new THREE.Mesh(
    keep(new THREE.TorusGeometry(2.8, 0.04, 12, 96)),
    keep(new THREE.MeshStandardMaterial({ color: GREEN, emissive: GREEN, emissiveIntensity: 0.6 }))
  );
  rimRing.rotation.x = Math.PI / 2;
  rimRing.position.set(2.6, 0.3, 0);
  world.add(rimRing);

  // 3D bar chart
  const barGeo = keep(new RoundedBoxGeometry(0.62, 1, 0.62, 3, 0.07).translate(0, 0.5, 0));
  const shades = [0xe06900, 0xf57c00, 0xff9800, 0xffb74d, 0xffcc80, 0x475569];
  const bars = shades.map((color, i) => {
    const m = new THREE.Mesh(barGeo, keep(new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 0.8 })));
    const a = (i / shades.length) * Math.PI * 2;
    m.position.set(2.6 + Math.cos(a) * 1.45, 0.28, Math.sin(a) * 1.15);
    m.castShadow = true;
    m.userData = { target: 0.9 + ((i * 37) % 10) / 4, phase: i * 0.9 };
    world.add(m);
    return m;
  });

  // Orbiting scan ring above the chart
  const ring = new THREE.Mesh(
    keep(new THREE.TorusGeometry(2.1, 0.03, 10, 96)),
    keep(new THREE.MeshStandardMaterial({ color: 0xff9800, emissive: 0xff9800, emissiveIntensity: 1.1, transparent: true, opacity: 0.8 }))
  );
  ring.position.set(2.6, 1.6, 0);
  world.add(ring);

  // Data cubes flying from the sheet to the chart
  const cubeGeo = keep(new RoundedBoxGeometry(0.2, 0.2, 0.2, 2, 0.04));
  const cubeMats = [
    keep(new THREE.MeshPhysicalMaterial({ color: GREEN, roughness: 0.3, clearcoat: 1, emissive: GREEN, emissiveIntensity: 0.2 })),
    keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.25, clearcoat: 1 })),
    keep(new THREE.MeshPhysicalMaterial({ color: 0xffcc80, roughness: 0.3, clearcoat: 1 })),
  ];
  const from = new THREE.Vector3(-2.9, 2.6, 0.5);
  const mid = new THREE.Vector3(-0.2, 4.6, 1.2);
  const to = new THREE.Vector3(2.6, 1.9, 0);
  const curve = new THREE.QuadraticBezierCurve3(from, mid, to);
  const cubes = Array.from({ length: 22 }, (_, i) => {
    const m = new THREE.Mesh(cubeGeo, cubeMats[i % 3]);
    m.userData.offset = i / 22;
    m.castShadow = true;
    world.add(m);
    return m;
  });

  // Sparkles
  const pCount = 90;
  const pGeo = keep(new THREE.BufferGeometry());
  const pos = new Float32Array(pCount * 3);
  for (let i = 0; i < pCount; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 14;
    pos[i * 3 + 1] = Math.random() * 6;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 6;
  }
  pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const points = new THREE.Points(pGeo, keep(new THREE.PointsMaterial({ color: GREEN, size: 0.06, transparent: true, opacity: 0.6, depthWrite: false })));
  world.add(points);

  const p = new THREE.Vector3();
  return (t, mouse) => {
    sheet.position.y = 2.3 + Math.sin(t * 1.2) * 0.12;
    sheet.rotation.y = 0.42 + Math.sin(t * 0.6) * 0.06;
    scan.position.y = 1.45 - ((t * 0.9) % 1) * 2.9;

    cubes.forEach((c) => {
      const u = (t * 0.32 + c.userData.offset) % 1;
      curve.getPoint(u, p);
      c.position.copy(p);
      const s = u < 0.1 ? u / 0.1 : u > 0.9 ? (1 - u) / 0.1 : 1;
      c.scale.setScalar(Math.max(0.01, s));
      c.rotation.set(t * 2 + c.userData.offset * 6, t * 1.6, 0);
    });

    bars.forEach((b) => {
      const { target, phase } = b.userData;
      const grow = Math.min(1, t / 1.6);
      b.scale.y = Math.max(0.05, target * smooth(grow) * (0.82 + 0.18 * Math.sin(t * 1.8 + phase)));
    });

    ring.position.y = 0.6 + ((Math.sin(t * 1.3) + 1) / 2) * 2.4;
    ring.rotation.x = Math.PI / 2 + Math.sin(t * 0.8) * 0.15;
    ring.material.opacity = 0.45 + 0.4 * Math.abs(Math.sin(t * 1.3));
    rimRing.material.emissiveIntensity = 0.4 + 0.4 * Math.abs(Math.sin(t * 2));

    const arr = pGeo.attributes.position.array;
    for (let i = 0; i < pCount; i++) {
      arr[i * 3 + 1] += 0.008;
      if (arr[i * 3 + 1] > 6) arr[i * 3 + 1] = 0;
    }
    pGeo.attributes.position.needsUpdate = true;

    world.rotation.y = Math.sin(t * 0.3) * 0.08 + mouse.x * 0.12;
    camera.lookAt(0, 1.8, 0);
  };
}

/* ---------- network scene: live logistics network across the 4 countries ---------- */

const HUBS = [
  { key: 'india', name: 'India', pos: [-3.6, -2.6] },
  { key: 'srilanka', name: 'Sri Lanka', pos: [-2.2, 2.0] },
  { key: 'malaysia', name: 'Malaysia', pos: [2.4, -0.4] },
  { key: 'indonesia', name: 'Indonesia', pos: [4.4, 2.6] },
];
const ROUTES = [
  ['srilanka', 'india'],
  ['srilanka', 'malaysia'],
  ['india', 'malaysia'],
  ['malaysia', 'indonesia'],
  ['srilanka', 'indonesia'],
];

function buildNetwork(scene, camera, renderer, disposables, dataRef) {
  camera.fov = 30;
  camera.position.set(0.6, 12.5, 19);
  const keep = (x) => (disposables.push(x), x);
  const world = new THREE.Group();
  scene.add(world);

  /* --- hex tile ground (instanced) with a live ripple --- */
  const R = 0.52;
  const hexGeo = keep(new THREE.CylinderGeometry(R * 0.94, R * 0.94, 0.22, 6));
  const hexMat = keep(new THREE.MeshPhysicalMaterial({ roughness: 0.45, clearcoat: 0.6 }));
  const cells = [];
  const W = R * Math.sqrt(3);
  for (let q = -11; q <= 11; q++) {
    for (let r = -8; r <= 8; r++) {
      const x = q * W + (r % 2 ? W / 2 : 0);
      const z = r * R * 1.5;
      if ((x * x) / 110 + (z * z) / 52 > 1) continue; // oval island
      cells.push({ x, z, d: Math.hypot(x, z) });
    }
  }
  const tiles = new THREE.InstancedMesh(hexGeo, hexMat, cells.length);
  tiles.receiveShadow = true;
  const col = new THREE.Color();
  const hubXZ = HUBS.map((h) => h.pos);
  cells.forEach((c, i) => {
    const near = Math.min(...hubXZ.map(([hx, hz]) => Math.hypot(c.x - hx, c.z - hz)));
    c.near = near;
    col.set(near < 1.3 ? 0xffd8a8 : (i * 7) % 11 === 0 ? 0xfff6eb : 0xffffff);
    tiles.setColorAt(i, col);
  });
  world.add(tiles);
  const dummy = new THREE.Object3D();
  const placeTiles = (t) => {
    cells.forEach((c, i) => {
      const wave = Math.sin(c.d * 0.9 - t * 1.6) * 0.5 + 0.5;
      const lift = c.near < 1.3 ? 0.12 : wave * wave * 0.16;
      dummy.position.set(c.x, lift - 0.11, c.z);
      dummy.updateMatrix();
      tiles.setMatrixAt(i, dummy.matrix);
    });
    tiles.instanceMatrix.needsUpdate = true;
  };
  placeTiles(0);

  /* --- radar sweep --- */
  const sweepMat = keep(new THREE.MeshBasicMaterial({ color: 0xff9800, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
  const sweep = new THREE.Mesh(keep(new THREE.CircleGeometry(9, 48, 0, 0.55)), sweepMat);
  sweep.rotation.x = -Math.PI / 2;
  sweep.position.y = 0.16;
  world.add(sweep);
  const radarRing = new THREE.Mesh(keep(new THREE.RingGeometry(8.9, 9.0, 96)), keep(new THREE.MeshBasicMaterial({ color: 0xf57c00, transparent: true, opacity: 0.35, side: THREE.DoubleSide })));
  radarRing.rotation.x = -Math.PI / 2;
  radarRing.position.y = 0.15;
  world.add(radarRing);

  /* --- hubs: platform, container stack (fill level), pulse ring, live label --- */
  const contGeo = keep(new RoundedBoxGeometry(0.46, 0.3, 0.86, 2, 0.03));
  const contMats = [
    keep(new THREE.MeshPhysicalMaterial({ color: 0xf57c00, roughness: 0.4, clearcoat: 0.7 })),
    keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.35, clearcoat: 0.8 })),
    keep(new THREE.MeshPhysicalMaterial({ color: 0xe06900, roughness: 0.4, clearcoat: 0.7 })),
  ];
  const hotMat = keep(new THREE.MeshPhysicalMaterial({ color: 0x475569, roughness: 0.4, clearcoat: 0.7 }));
  const platGeo = keep(new THREE.CylinderGeometry(1.05, 1.15, 0.22, 48));
  const platMat = keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 1 }));
  const glowMat = keep(new THREE.MeshStandardMaterial({ color: 0xff9800, emissive: 0xff9800, emissiveIntensity: 0.8 }));
  const ringGeo = keep(new THREE.TorusGeometry(1.12, 0.035, 10, 64));
  const pulseGeo = keep(new THREE.RingGeometry(0.95, 1.05, 64));

  const MAX_STACK = 12; // 3 columns x 2 rows x 2 levels
  const hubs = HUBS.map((h, hi) => {
    const g = new THREE.Group();
    g.position.set(h.pos[0], 0.12, h.pos[1]);
    const plat = new THREE.Mesh(platGeo, platMat);
    plat.position.y = 0.11;
    plat.castShadow = plat.receiveShadow = true;
    g.add(plat);
    const ring = new THREE.Mesh(ringGeo, glowMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.22;
    g.add(ring);
    const pulseMat = keep(new THREE.MeshBasicMaterial({ color: 0xff9800, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
    const pulse = new THREE.Mesh(pulseGeo, pulseMat);
    pulse.rotation.x = -Math.PI / 2;
    pulse.position.y = 0.05;
    g.add(pulse);
    const stack = [];
    for (let s = 0; s < MAX_STACK; s++) {
      const level = Math.floor(s / 6);
      const slot = s % 6;
      const c = new THREE.Mesh(contGeo, contMats[(s + hi) % 3]);
      c.position.set(-0.5 + (slot % 3) * 0.5, 0.38 + level * 0.32, slot < 3 ? -0.46 : 0.46);
      c.castShadow = true;
      c.scale.setScalar(0.001);
      g.add(c);
      stack.push(c);
    }
    const cv = document.createElement('canvas');
    cv.width = 340;
    cv.height = 150;
    const tex = keep(new THREE.CanvasTexture(cv));
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })));
    sprite.scale.set(3.0, 1.33, 1);
    sprite.position.set(0, 2.5, 0);
    g.add(sprite);
    world.add(g);
    return { ...h, g, stack, pulse, pulseMat, cv, tex, sprite, shown: null, fill: 0 };
  });

  const drawHubLabel = (hub, d) => {
    const g = hub.cv.getContext('2d');
    g.clearRect(0, 0, 340, 150);
    const used = d?.used;
    const hot = used != null && used >= 0.95;
    g.fillStyle = 'rgba(255, 255, 255,0.95)';
    g.beginPath();
    g.roundRect(6, 8, 328, 118, 28);
    g.fill();
    g.strokeStyle = hot ? '#475569' : '#f57c00';
    g.lineWidth = 5;
    g.stroke();
    g.fillStyle = '#c25e00';
    g.font = '800 34px Inter, Arial, sans-serif';
    g.fillText(hub.name, 28, 52);
    g.font = '600 24px Inter, Arial, sans-serif';
    g.fillStyle = '#6b6560';
    g.fillText(used == null ? 'No data yet' : 'Sellable space used', 28, 98);
    if (used != null) {
      g.fillStyle = hot ? '#334155' : '#f57c00';
      g.font = '800 40px Inter, Arial, sans-serif';
      const txt = `${Math.round(used * 100)}%`;
      g.fillText(txt, 312 - g.measureText(txt).width, 52);
    }
    // pointer
    g.fillStyle = 'rgba(255, 255, 255,0.95)';
    g.beginPath();
    g.moveTo(155, 126);
    g.lineTo(185, 126);
    g.lineTo(170, 146);
    g.fill();
    hub.tex.needsUpdate = true;
  };

  /* --- routes: glowing arcs with containers travelling on them --- */
  const byKey = Object.fromEntries(hubs.map((h) => [h.key, h]));
  const routeMat = keep(new THREE.MeshBasicMaterial({ color: 0xff9800, transparent: true, opacity: 0.55 }));
  const shipGeo = keep(new RoundedBoxGeometry(0.2, 0.16, 0.38, 2, 0.03));
  const shipMat = keep(new THREE.MeshStandardMaterial({ color: 0xf57c00, emissive: 0xff9800, emissiveIntensity: 0.45, roughness: 0.4 }));
  const shipMat2 = keep(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffd8a8, emissiveIntensity: 0.25, roughness: 0.4 }));
  const ships = [];
  ROUTES.forEach(([a, b], ri) => {
    const A = new THREE.Vector3(byKey[a].pos[0], 0.5, byKey[a].pos[1]);
    const B = new THREE.Vector3(byKey[b].pos[0], 0.5, byKey[b].pos[1]);
    const M = A.clone().lerp(B, 0.5);
    M.y = 1.6 + A.distanceTo(B) * 0.28;
    const curve = new THREE.QuadraticBezierCurve3(A, M, B);
    world.add(new THREE.Mesh(keep(new THREE.TubeGeometry(curve, 64, 0.025, 6, false)), routeMat));
    for (let k = 0; k < 2; k++) {
      const s = new THREE.Mesh(shipGeo, k ? shipMat2 : shipMat);
      s.castShadow = true;
      s.userData = { curve, offset: k / 2 + ri * 0.17, speed: 0.07 + (ri % 3) * 0.015, dir: k ? -1 : 1 };
      world.add(s);
      ships.push(s);
    }
  });

  /* --- rising data particles --- */
  const pCount = 140;
  const pGeo = keep(new THREE.BufferGeometry());
  const pos = new Float32Array(pCount * 3);
  for (let i = 0; i < pCount; i++) {
    const h = HUBS[i % HUBS.length].pos;
    pos[i * 3] = h[0] + (Math.random() - 0.5) * 2.4;
    pos[i * 3 + 1] = Math.random() * 3.5;
    pos[i * 3 + 2] = h[1] + (Math.random() - 0.5) * 2.4;
  }
  pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  world.add(new THREE.Points(pGeo, keep(new THREE.PointsMaterial({ color: 0xf57c00, size: 0.05, transparent: true, opacity: 0.55, depthWrite: false }))));

  const p = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  let lastTiles = -1;
  return (t, mouse) => {
    const data = dataRef?.current || {};

    if (t - lastTiles > 1 / 30) {
      placeTiles(t);
      lastTiles = t;
    }
    sweep.rotation.z = -t * 0.6;

    hubs.forEach((hub, hi) => {
      const d = data[hub.key];
      const used = d?.used ?? null;
      const key = used == null ? 'none' : Math.round(used * 100);
      if (key !== hub.shown) {
        hub.shown = key;
        drawHubLabel(hub, d);
      }
      // containers fill up to the "used" share, easing toward the target
      const target = used == null ? 0.25 : Math.max(0.04, Math.min(1, used));
      hub.fill += (target - hub.fill) * 0.04;
      const n = hub.fill * MAX_STACK;
      const hot = used != null && used >= 0.95;
      hub.stack.forEach((c, s) => {
        const k = Math.max(0, Math.min(1, n - s));
        c.scale.setScalar(Math.max(0.001, smooth(k)));
        if (hot && s >= MAX_STACK - 2) c.material = hotMat;
      });
      const u = (t * 0.5 + hi * 0.25) % 1;
      hub.pulse.scale.setScalar(1 + u * 1.6);
      hub.pulseMat.opacity = 0.5 * (1 - u);
      hub.sprite.position.y = 2.5 + Math.sin(t * 1.3 + hi) * 0.06;
    });

    ships.forEach((s) => {
      const { curve, offset, speed, dir } = s.userData;
      let u = (t * speed + offset) % 1;
      if (dir < 0) u = 1 - u;
      curve.getPoint(u, p);
      curve.getPoint(Math.min(1, Math.max(0, u + 0.01 * dir)), ahead);
      s.position.copy(p);
      s.lookAt(ahead);
      const fade = Math.min(1, Math.min(u, 1 - u) * 12);
      s.scale.setScalar(Math.max(0.01, fade));
    });

    const arr = pGeo.attributes.position.array;
    for (let i = 0; i < pCount; i++) {
      arr[i * 3 + 1] += 0.006 + (i % 4) * 0.002;
      if (arr[i * 3 + 1] > 3.5) arr[i * 3 + 1] = 0.2;
    }
    pGeo.attributes.position.needsUpdate = true;

    world.rotation.y = Math.sin(t * 0.15) * 0.1 + mouse.x * 0.15;
    camera.position.x = 0.6 + mouse.x * 0.8;
    camera.lookAt(0.4, 0.9, -0.2);
  };
}

/* ---------- component ---------- */

export default function Scene3D({ variant = 'login', className = '', data = null }) {
  const ref = useRef(null);
  // Live data for scenes that show figures (read every frame, so no rebuild on change).
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      return undefined; // no WebGL: the CSS background remains
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    if (variant === 'login') scene.fog = new THREE.Fog(0xc25e00, 20, 48);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 200);
    const disposables = [];

    // Lighting: soft sky + warm key light with soft shadows + cool rim.
    scene.add(new THREE.HemisphereLight(0xffffff, 0xffe9cc, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(8, 16, 10);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -22;
    key.shadow.camera.right = 22;
    key.shadow.camera.top = 22;
    key.shadow.camera.bottom = -22;
    key.shadow.radius = 6;
    key.shadow.bias = -0.0004;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffe9cc, 0.9);
    rim.position.set(-12, 6, -8);
    scene.add(rim);

    // Shadow catcher floor.
    const floorGeo = new THREE.PlaneGeometry(200, 200);
    const floorMat = new THREE.ShadowMaterial({ opacity: variant === 'login' ? 0.12 : 0.16 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = variant === 'login' ? 0 : -0.3;
    floor.receiveShadow = true;
    scene.add(floor);
    disposables.push(floorGeo, floorMat);

    const builders = { login: buildLogin, processing: buildProcessing, network: buildNetwork };
    const update = (builders[variant] || buildLogin)(scene, camera, renderer, disposables, dataRef);

    const resize = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // keep the composition framed on narrow screens
      camera.zoom =
        variant === 'login'
          ? Math.min(1, Math.max(0.6, w / h / 1.4))
          : variant === 'processing'
            ? Math.min(1, Math.max(0.5, w / h / 1.9))
            : Math.min(1, Math.max(0.55, w / h / 1.6)); // network
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    const mouse = { x: 0, y: 0 };
    const target = { x: 0, y: 0 };
    const onMove = (e) => {
      target.x = (e.clientX / window.innerWidth) * 2 - 1;
      target.y = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener('pointermove', onMove, { passive: true });

    let visible = true;
    const io = new IntersectionObserver(([entry]) => (visible = entry.isIntersecting));
    io.observe(el);

    const clock = new THREE.Clock();
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden) return;
      mouse.x += (target.x - mouse.x) * 0.06;
      mouse.y += (target.y - mouse.y) * 0.06;
      update(clock.getElapsedTime(), mouse);
      renderer.render(scene, camera);
    };
    if (reduceMotion) {
      update(1.5, mouse);
      renderer.render(scene, camera);
    } else {
      frame();
    }
    el.classList.add('ready');

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener('pointermove', onMove);
      disposables.forEach((d) => d.dispose?.());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [variant]);

  return <div ref={ref} className={`scene3d ${className}`} aria-hidden="true" />;
}
