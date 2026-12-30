// Interactive procedural car: click a part to filter the shop, or focus() a category to highlight it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const KEYS = ['bearing', 'brake', 'susp', 'clutch', 'gear', 'piston', 'metal', 'valve', 'elec', 'cool', 'seal', 'body'];
const ACCENT = 0x5b45f0;
const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);
const HALF_PI = Math.PI / 2;

const AXLES = [1.35, -1.32];
const WHEEL_R = 0.37;
const WHEEL_Z = 0.82;
const ARCH_R = 0.445;
const SIDES = [1, -1];
const VIEW = { az: 0.66, el: 0.24 };
const CENTRE = V(0, 0.74, 0);

// Body stations: x, floor, beltline, top, half width, half width at roof edge
const STATIONS = [
  [-2.14, 0.48, 0.84, 0.93, 0.66, 0.52],
  [-2.08, 0.37, 0.95, 1.12, 0.80, 0.62],
  [-1.94, 0.30, 1.02, 1.36, 0.87, 0.64],
  [-1.68, 0.27, 1.04, 1.55, 0.90, 0.65],
  [-1.15, 0.26, 1.02, 1.63, 0.91, 0.68],
  [-0.45, 0.26, 1.00, 1.66, 0.91, 0.70],
  [0.10, 0.26, 0.99, 1.61, 0.91, 0.69],
  [0.50, 0.26, 0.99, 1.39, 0.91, 0.72],
  [0.90, 0.26, 0.98, 1.10, 0.91, 0.76],
  [1.35, 0.26, 0.93, 1.02, 0.91, 0.75],
  [1.80, 0.26, 0.85, 0.94, 0.89, 0.72],
  [2.06, 0.30, 0.76, 0.85, 0.82, 0.66],
  [2.18, 0.42, 0.68, 0.74, 0.66, 0.54],
];
const X_REAR = STATIONS[0][0];
const X_FRONT = STATIONS.at(-1)[0];

// Catmull-Rom through unevenly spaced stations
function station(x) {
  const last = STATIONS.length - 1;
  let i = 0;
  while (i < last - 1 && x > STATIONS[i + 1][0]) i++;
  const [a, b, c, d] = [i - 1, i, i + 1, i + 2].map((n) => STATIONS[THREE.MathUtils.clamp(n, 0, last)]);
  const h = c[0] - b[0];
  const t = (x - b[0]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return [1, 2, 3, 4, 5].map((k) => {
    const m1 = ((c[k] - a[k]) / (c[0] - a[0])) * h;
    const m2 = ((d[k] - b[k]) / (d[0] - b[0])) * h;
    return (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m1 + (3 * t2 - 2 * t3) * c[k] + (t3 - t2) * m2;
  });
}

// Body surface: u runs 0 (floor centre) → 4 (beltline) → 7 (roof centre); side is ±1
function surface(x, u, side = 1, lift = 0) {
  const [floor, belt, top, w, wr] = station(x);
  const ring = [
    [0, floor], [0.8 * w, floor], [0.98 * w, floor + 0.13], [w, (floor + belt) / 2 + 0.07],
    [0.95 * w, belt], [wr, Math.max(belt + 0.02, top - 0.09)], [0.62 * wr, top - 0.012], [0, top],
  ];
  const i = Math.min(Math.floor(u), 6);
  const t = u - i;
  const at = (n) => ring[THREE.MathUtils.clamp(n, 0, 7)];
  const [z, y] = [0, 1].map((k) => {
    const [a, b, c, d] = [at(i - 1)[k], at(i)[k], at(i + 1)[k], at(i + 2)[k]];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  });
  let cut = y;
  if (u > 0.5 && u < 4) {
    for (const axle of AXLES) {
      const dx = Math.abs(x - axle);
      if (dx < ARCH_R) cut = Math.max(cut, WHEEL_R + Math.sqrt(ARCH_R ** 2 - dx ** 2));
    }
  }
  return V(x, cut + (u > 4.5 ? lift : 0), side * (Math.max(z, 0) + lift));
}

// Grid mesh over a patch of the body surface
function patch([x0, x1], [u0, u1], side, lift = 0, nx = 24, nu = 8) {
  const pos = [];
  const index = [];
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nu; j++) {
      pos.push(...surface(x0 + ((x1 - x0) * i) / nx, u0 + ((u1 - u0) * j) / nu, side, lift));
    }
  }
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nu; j++) {
      const a = i * (nu + 1) + j;
      const b = a + nu + 1;
      if (side > 0) index.push(a, b, a + 1, b, b + 1, a + 1);
      else index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

// Flat cap closing the nose or tail of the loft
function cap(x, facing) {
  const pts = [];
  for (let u = 0; u <= 7; u += 0.25) pts.push(surface(x, u, 1));
  for (let u = 7; u >= 0; u -= 0.25) pts.push(surface(x, u, -1));
  const [floor, , top] = station(x);
  const mid = V(x + facing * 0.025, (floor + top) / 2);
  const pos = pts.flatMap((p, i) => {
    const q = pts[(i + 1) % pts.length];
    return (facing > 0 ? [mid, q, p] : [mid, p, q]).flatMap((v) => v.toArray());
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function mesh(parent, geo, mat, pos, rot) {
  const m = new THREE.Mesh(geo, mat);
  if (pos) m.position.set(...pos);
  if (rot) m.rotation.set(...rot);
  parent.add(m);
  return m;
}

function instances(parent, geo, mat, count, place) {
  const inst = new THREE.InstancedMesh(geo, mat, count);
  const o = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    o.rotation.set(0, 0, 0);
    place(o, i);
    o.updateMatrix();
    inst.setMatrixAt(i, o.matrix);
  }
  parent.add(inst);
  return inst;
}

const geoCache = new Map();
function cached(key, make) {
  if (!geoCache.has(key)) geoCache.set(key, make());
  return geoCache.get(key);
}
const box = (x, y, z) => cached(`b${x},${y},${z}`, () => new THREE.BoxGeometry(x, y, z));
const cyl = (r, h, seg = 20) => cached(`c${r},${h},${seg}`, () => new THREE.CylinderGeometry(r, r, h, seg));
const torus = (r, t, seg = 32) => cached(`t${r},${t},${seg}`, () => new THREE.TorusGeometry(r, t, 10, seg));
const sphere = (r) => cached(`s${r}`, () => new THREE.SphereGeometry(r, 14, 10));
const tube = (points, r, seg = 40) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), seg, r, 6);

// Cylinder spanning two points
function rod(parent, a, b, r, mat) {
  const dir = b.clone().sub(a);
  const m = mesh(parent, cyl(r, 1, 10), mat);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.scale.y = dir.length();
  m.quaternion.setFromUnitVectors(V(0, 1), dir.normalize());
  return m;
}

const ALONG_X = [0, 0, HALF_PI];
const ALONG_Z = [HALF_PI, 0, 0];
const FACE_X = [0, HALF_PI, 0];

const FINISH = {
  steel: { color: 0xaeb4c2, metalness: 0.9, roughness: 0.3 },
  dark: { color: 0x555a6b, metalness: 0.7, roughness: 0.45 },
  alloy: { color: 0xd4d7e0, metalness: 0.75, roughness: 0.4 },
  red: { color: 0xd9363e, metalness: 0.35, roughness: 0.4 },
  blue: { color: 0x2f6fd0, metalness: 0.3, roughness: 0.45 },
  gold: { color: 0xd9a441, metalness: 0.85, roughness: 0.3 },
  rubber: { color: 0x24242c, metalness: 0, roughness: 0.75 },
  brown: { color: 0x8a4b22, metalness: 0.15, roughness: 0.55 },
};

// Mechanical parts, one group per shop category. Returns label anchors.
function buildParts(groups, paint) {
  const g = (k) => groups[k];
  const m = (k, finish) => paint(k, finish);
  const cylinders = [1.22, 1.37, 1.52, 1.67];
  const liner = cached('liner', () => new THREE.CylinderGeometry(0.066, 0.066, 0.24, 20, 1, true, HALF_PI, Math.PI));

  // Cutaway block with pistons and con rods (open towards +z)
  mesh(g('piston'), box(0.62, 0.3, 0.1), m('piston', 'dark'), [1.445, 0.64, -0.11]);
  mesh(g('piston'), box(0.62, 0.05, 0.22), m('piston', 'dark'), [1.445, 0.51, -0.05]);
  [0.62, 0.69, 0.57, 0.66].forEach((y, i) => {
    const x = cylinders[i];
    mesh(g('piston'), liner, m('piston', 'dark'), [x, 0.65, 0]);
    mesh(g('piston'), cyl(0.06, 0.09), m('piston', 'alloy'), [x, y, 0.015]);
    for (const dy of [0.028, 0.008]) {
      mesh(g('piston'), torus(0.061, 0.005, 20), m('piston', 'rubber'), [x, y + dy, 0.015], ALONG_Z);
    }
    const throwY = 0.42 + (i === 1 || i === 2 ? -0.03 : 0.03);
    rod(g('piston'), V(x, y - 0.02, 0.05), V(x, throwY, 0.05), 0.017, m('piston', 'steel'));

    // Crankshaft throw
    for (const dx of [-0.038, 0.038]) {
      mesh(g('metal'), box(0.022, 0.11, 0.055), m('metal', 'gold'), [x + dx, (throwY + 0.42) / 2, 0.05]);
    }
    mesh(g('metal'), cyl(0.026, 0.07), m('metal', 'gold'), [x, throwY, 0.05], ALONG_X);
  });
  rod(g('metal'), V(1.09, 0.42, 0.05), V(1.82, 0.42, 0.05), 0.022, m('metal', 'gold'));
  for (const x of [1.145, 1.295, 1.445, 1.595, 1.745]) {
    mesh(g('metal'), cyl(0.04, 0.035), m('metal', 'steel'), [x, 0.42, 0.05], ALONG_X);
  }

  // Cylinder head, cam cover, valves and timing chain
  mesh(g('valve'), box(0.62, 0.065, 0.24), m('valve', 'alloy'), [1.445, 0.805, -0.04]);
  mesh(g('valve'), cyl(0.07, 0.58), m('valve', 'red'), [1.445, 0.87, -0.075], ALONG_X);
  rod(g('valve'), V(1.14, 0.89, 0.06), V(1.78, 0.89, 0.06), 0.015, m('valve', 'steel'));
  instances(g('valve'), cyl(0.009, 0.1, 8), m('valve', 'steel'), 8, (o, i) =>
    o.position.set(cylinders[i >> 1] + (i % 2 ? 0.028 : -0.028), 0.825, 0.085));
  instances(g('valve'), cyl(0.024, 0.012, 12), m('valve', 'gold'), 8, (o, i) =>
    o.position.set(cylinders[i >> 1] + (i % 2 ? 0.028 : -0.028), 0.775, 0.085));
  instances(g('valve'), sphere(0.022), m('valve', 'gold'), 8, (o, i) =>
    o.position.set(cylinders[i >> 1] + (i % 2 ? 0.028 : -0.028), 0.89, 0.06));
  mesh(g('valve'), torus(0.062, 0.012), m('valve', 'steel'), [1.8, 0.87, 0.05], FACE_X);
  mesh(g('valve'), torus(0.042, 0.012), m('valve', 'steel'), [1.8, 0.42, 0.05], FACE_X);
  for (const dz of SIDES) {
    rod(g('valve'), V(1.8, 0.87, 0.05 + dz * 0.062), V(1.8, 0.42, 0.05 + dz * 0.042), 0.009, m('valve', 'dark'));
  }

  // Cooling: radiator, fan, pulleys, belt, hoses
  mesh(g('cool'), box(0.05, 0.28, 0.82), m('cool', 'dark'), [2.04, 0.57, 0]);
  for (const y of [0.42, 0.725]) mesh(g('cool'), box(0.08, 0.045, 0.86), m('cool', 'blue'), [2.04, y, 0]);
  instances(g('cool'), box(0.056, 0.27, 0.008), m('cool', 'alloy'), 19, (o, i) =>
    o.position.set(2.04, 0.572, -0.36 + i * 0.04));
  mesh(g('cool'), torus(0.135, 0.012), m('cool', 'blue'), [1.965, 0.57, 0], FACE_X);
  instances(g('cool'), box(0.012, 0.115, 0.05), m('cool', 'blue'), 7, (o, i) => {
    const a = (i / 7) * Math.PI * 2;
    o.position.set(1.965, 0.57 + Math.cos(a) * 0.068, Math.sin(a) * 0.068);
    o.rotation.set(a, 0.4, 0);
  });
  const pulleys = [[0.42, 0.05, 0.07], [0.64, 0.02, 0.048], [0.66, 0.27, 0.045]];
  for (const [y, z, r] of pulleys) mesh(g('cool'), cyl(r, 0.035), m('cool', 'steel'), [1.865, y, z], ALONG_X);
  mesh(g('cool'), tube([V(1.865, 0.35, 0.04), V(1.865, 0.45, -0.03), V(1.865, 0.66, -0.03),
    V(1.865, 0.71, 0.29), V(1.865, 0.62, 0.3), V(1.865, 0.35, 0.04)], 0.011), m('cool', 'rubber'));
  mesh(g('cool'), tube([V(2.02, 0.72, 0.3), V(1.91, 0.82, 0.24), V(1.79, 0.8, 0.02)], 0.026), m('cool', 'rubber'));
  mesh(g('cool'), tube([V(2.02, 0.43, -0.3), V(1.84, 0.4, -0.22), V(1.74, 0.55, -0.12)], 0.026), m('cool', 'rubber'));

  // Electrics: battery, alternator, starter, leads
  mesh(g('elec'), box(0.3, 0.19, 0.2), m('elec', 'blue'), [1.66, 0.73, -0.48]);
  mesh(g('elec'), box(0.31, 0.035, 0.21), m('elec', 'rubber'), [1.66, 0.84, -0.48]);
  for (const [dx, f] of [[-0.09, 'red'], [0.09, 'steel']]) {
    mesh(g('elec'), cyl(0.022, 0.05), m('elec', f), [1.66 + dx, 0.875, -0.48]);
  }
  mesh(g('elec'), cyl(0.085, 0.13), m('elec', 'alloy'), [1.76, 0.66, 0.27], ALONG_X);
  instances(g('elec'), torus(0.087, 0.006, 24), m('elec', 'dark'), 4, (o, i) => {
    o.position.set(1.72 + i * 0.027, 0.66, 0.27);
    o.rotation.y = HALF_PI;
  });
  mesh(g('elec'), cyl(0.065, 0.2), m('elec', 'dark'), [1.14, 0.45, 0.24], ALONG_X);
  mesh(g('elec'), cyl(0.032, 0.15), m('elec', 'gold'), [1.14, 0.54, 0.24], ALONG_X);
  mesh(g('elec'), tube([V(1.57, 0.88, -0.48), V(1.36, 0.93, -0.2), V(1.12, 0.78, 0.16), V(1.08, 0.56, 0.23)], 0.011),
    m('elec', 'red'));

  // Clutch: friction disc and pressure cover, slightly exploded
  const clutch = g('clutch');
  mesh(clutch, cyl(0.155, 0.025, 32), m('clutch', 'gold'), [1.02, 0.47, 0.05], ALONG_X);
  mesh(clutch, cyl(0.07, 0.045), m('clutch', 'dark'), [1.02, 0.47, 0.05], ALONG_X);
  mesh(clutch, torus(0.155, 0.028), m('clutch', 'steel'), [0.945, 0.47, 0.05], FACE_X);
  instances(clutch, box(0.012, 0.1, 0.022), m('clutch', 'dark'), 12, (o, i) => {
    const a = (i / 12) * Math.PI * 2;
    o.position.set(0.945, 0.47 + Math.cos(a) * 0.09, 0.05 + Math.sin(a) * 0.09);
    o.rotation.x = a;
  });

  // Gearbox, propeller shaft, rear differential, half shafts
  const gear = g('gear');
  const casing = cached('gearbox', () => new THREE.LatheGeometry(
    [[0, 0], [0.16, 0], [0.165, 0.07], [0.115, 0.14], [0.125, 0.3], [0.09, 0.34], [0.055, 0.5], [0, 0.5]]
      .map(([r, y]) => new THREE.Vector2(r, y)), 14));
  mesh(gear, casing, m('gear', 'alloy'), [0.89, 0.47, 0.03], ALONG_X);
  for (const x of [0.72, 0.64]) mesh(gear, torus(0.125, 0.012), m('gear', 'steel'), [x, 0.47, 0.03], FACE_X);
  rod(gear, V(0.66, 0.56, 0.03), V(0.56, 0.74, 0.03), 0.014, m('gear', 'steel'));
  mesh(gear, sphere(0.035), m('gear', 'rubber'), [0.56, 0.75, 0.03]);
  rod(gear, V(0.4, 0.45, 0), V(-1.18, 0.39, 0), 0.036, m('gear', 'steel'));
  for (const [x, y] of [[0.36, 0.45], [-0.42, 0.42], [-1.13, 0.39]]) {
    mesh(gear, cyl(0.058, 0.055, 12), m('gear', 'dark'), [x, y, 0], ALONG_X);
  }
  mesh(gear, sphere(0.14), m('gear', 'dark'), [AXLES[1], WHEEL_R, 0]);
  mesh(gear, torus(0.11, 0.022), m('gear', 'steel'), [AXLES[1], WHEEL_R, 0.08]);
  for (const x of AXLES) {
    for (const s of SIDES) {
      rod(gear, V(x, WHEEL_R, s * 0.12), V(x, WHEEL_R, s * 0.76), 0.026, m('gear', 'steel'));
      instances(gear, torus(0.038, 0.014, 16), m('gear', 'rubber'), 3, (o, i) => {
        o.position.set(x, WHEEL_R, s * (0.61 + i * 0.026));
        o.scale.setScalar(1.15 - i * 0.18);
      });
    }
  }

  // Seals at crank ends and axle ends
  for (const x of [1.11, 1.83]) mesh(g('seal'), torus(0.055, 0.022), m('seal', 'brown'), [x, 0.42, 0.05], FACE_X);
  for (const x of AXLES) {
    for (const s of SIDES) mesh(g('seal'), torus(0.052, 0.022), m('seal', 'brown'), [x, WHEEL_R, s * 0.52]);
  }

  buildCorners(groups, paint);

  // Brake master cylinder and booster
  mesh(g('brake'), cyl(0.095, 0.08), m('brake', 'dark'), [0.99, 0.84, -0.46], ALONG_X);
  mesh(g('brake'), cyl(0.038, 0.18), m('brake', 'alloy'), [1.11, 0.84, -0.46], ALONG_X);
  mesh(g('brake'), box(0.09, 0.05, 0.07), m('brake', 'red'), [1.11, 0.905, -0.46]);

  // Body items: air filter box, wipers, door handles
  mesh(g('body'), box(0.26, 0.11, 0.26), m('body', 'rubber'), [1.2, 0.79, 0.45]);
  mesh(g('body'), box(0.27, 0.025, 0.27), m('body', 'dark'), [1.2, 0.855, 0.45]);
  mesh(g('body'), tube([V(1.32, 0.81, 0.42), V(1.55, 0.87, 0.3), V(1.6, 0.86, 0.02)], 0.042), m('body', 'rubber'));
  for (const z of [-0.42, 0.2]) {
    const wipe = (t) => V(0.9 - t * 0.2, station(0.9 - t * 0.2)[2] + 0.028, z + t * 0.34);
    mesh(g('body'), tube([wipe(0), wipe(0.5), wipe(1)], 0.012, 12), m('body', 'rubber'));
  }
  for (const s of SIDES) {
    for (const x of [-0.2, -1.05]) {
      const p = surface(x, 3.75, s, 0.012);
      mesh(g('body'), box(0.17, 0.038, 0.028), m('body', 'alloy'), p.toArray());
    }
  }

  return {
    bearing: V(AXLES[1], WHEEL_R, 0.96), brake: V(AXLES[0], WHEEL_R + 0.19, 0.83),
    susp: V(AXLES[1], 0.72, 0.62), clutch: V(0.96, 0.6, 0.05), gear: V(-0.42, 0.43, 0),
    piston: V(1.37, 0.72, 0.05), metal: V(1.52, 0.4, 0.09), valve: V(1.3, 0.93, -0.03),
    elec: V(1.66, 0.86, -0.48), cool: V(2.05, 0.73, 0.24), seal: V(AXLES[1], WHEEL_R, 0.54),
    body: surface(-0.2, 3.75, 1, 0.03),
  };
}

// Everything repeated at the four wheels: tyre, rim, disc, caliper, strut, arm, hub bearing
function buildCorners(groups, paint) {
  const wheelMat = paint('wheel', 'alloy');
  const tyreMat = paint('wheel', 'rubber');
  const lathe = cached('tyre', () => new THREE.LatheGeometry(
    [[0.285, -0.105], [0.34, -0.125], [0.368, -0.09], [0.37, 0.09], [0.34, 0.125], [0.285, 0.105]]
      .map(([r, y]) => new THREE.Vector2(r, y)), 48));
  const helix = cached('spring', () => {
    const pts = Array.from({ length: 97 }, (_, i) => {
      const a = (i / 16) * Math.PI * 2;
      return V(Math.cos(a) * 0.066, (i / 96) * 0.3, Math.sin(a) * 0.066);
    });
    return tube(pts, 0.014, 160);
  });

  for (const x of AXLES) {
    for (const s of SIDES) {
      const at = (dx, y, z) => [x + dx, y, s * z];
      const tyre = mesh(groups.wheel, lathe, tyreMat, at(0, WHEEL_R, WHEEL_Z), ALONG_Z);
      tyre.userData.noPick = true;
      mesh(groups.wheel, torus(0.283, 0.018, 48), wheelMat, at(0, WHEEL_R, WHEEL_Z + 0.11));
      mesh(groups.wheel, torus(0.283, 0.012, 48), wheelMat, at(0, WHEEL_R, WHEEL_Z - 0.1));
      instances(groups.wheel, box(0.022, 0.17, 0.022), wheelMat, 10, (o, i) => {
        const a = (Math.floor(i / 2) / 5) * Math.PI * 2 + (i % 2 ? 0.13 : -0.13);
        o.position.set(x + Math.sin(a) * 0.195, WHEEL_R + Math.cos(a) * 0.195, s * (WHEEL_Z + 0.108));
        o.rotation.z = -a;
      });

      mesh(groups.brake, cyl(0.235, 0.028, 40), paint('brake', 'steel'), at(0, WHEEL_R, 0.8), ALONG_Z);
      mesh(groups.brake, cyl(0.105, 0.05, 32), paint('brake', 'dark'), at(0, WHEEL_R, 0.82), ALONG_Z);
      instances(groups.brake, cyl(0.014, 0.032, 8), paint('brake', 'rubber'), 14, (o, i) => {
        const a = (i / 14) * Math.PI * 2;
        o.position.set(x + Math.cos(a) * 0.17, WHEEL_R + Math.sin(a) * 0.17, s * 0.8);
        o.rotation.x = HALF_PI;
      });
      const caliper = cached('caliper', () => new THREE.TorusGeometry(0.205, 0.05, 8, 14, 1.35));
      mesh(groups.brake, caliper, paint('brake', 'red'), at(0, WHEEL_R, 0.825), [0, 0, x > 0 ? 1.6 : 0.3]);

      mesh(groups.bearing, torus(0.098, 0.02), paint('bearing', 'steel'), at(0, WHEEL_R, 0.952));
      mesh(groups.bearing, torus(0.046, 0.016), paint('bearing', 'steel'), at(0, WHEEL_R, 0.952));
      instances(groups.bearing, sphere(0.022), paint('bearing', 'alloy'), 9, (o, i) => {
        const a = (i / 9) * Math.PI * 2;
        o.position.set(x + Math.cos(a) * 0.071, WHEEL_R + Math.sin(a) * 0.071, s * 0.958);
      });

      mesh(groups.susp, helix, paint('susp', 'gold'), at(0, 0.47, 0.62));
      rod(groups.susp, V(x, 0.34, s * 0.64), V(x, 0.81, s * 0.6), 0.026, paint('susp', 'dark'));
      mesh(groups.susp, cyl(0.082, 0.025), paint('susp', 'dark'), at(0, 0.78, 0.615));
      for (const dx of [-0.24, 0.16]) {
        rod(groups.susp, V(x + dx, 0.3, s * 0.34), V(x, 0.29, s * 0.74), 0.022, paint('susp', 'dark'));
      }
    }
  }
  const rack = AXLES[0] - 0.24;
  rod(groups.susp, V(rack, 0.34, -0.45), V(rack, 0.34, 0.45), 0.03, paint('susp', 'steel'));
  for (const s of SIDES) rod(groups.susp, V(rack, 0.34, s * 0.45), V(rack + 0.1, 0.36, s * 0.74), 0.016, paint('susp', 'steel'));
}

// Pearl shell, glass, lamps, grille, mirrors, trim and panel lines
function buildShell(car) {
  const body = new THREE.MeshPhysicalMaterial({
    color: 0xcfc6f2, roughness: 0.22, metalness: 0.15, clearcoat: 1,
    transparent: true, opacity: 0.34, depthWrite: false,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x28245a, roughness: 0.08, metalness: 0.4, transparent: true, opacity: 0.42, depthWrite: false,
  });
  const line = new THREE.MeshBasicMaterial({ color: 0x4b4676 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x2b2940, roughness: 0.6, transparent: true, opacity: 0.85 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xdfe8ff, emissiveIntensity: 0.9, roughness: 0.15 });
  const tail = new THREE.MeshStandardMaterial({ color: 0xc4162c, emissive: 0x8c0a1c, emissiveIntensity: 0.7, roughness: 0.25 });
  const paintwork = new THREE.MeshStandardMaterial({ color: 0xcfc8ee, roughness: 0.25, metalness: 0.4 });

  const stroke = (pts, r = 0.006) => mesh(car, tube(pts, r, pts.length * 3), line);
  const along = (s, x0, x1, u, lift = 0.008, n = 28) =>
    Array.from({ length: n + 1 }, (_, i) => surface(x0 + ((x1 - x0) * i) / n, typeof u === 'function' ? u(i / n) : u, s, lift));
  const across = (s, x, u0, u1, lift = 0.008, n = 14) =>
    Array.from({ length: n + 1 }, (_, i) => surface(x, u0 + ((u1 - u0) * i) / n, s, lift));

  for (const s of SIDES) {
    mesh(car, patch([X_REAR, X_FRONT], [0, 7], s, 0, 120, 42), body).renderOrder = 2;

    // Side windows with B and C pillars, windscreen and rear window
    const windows = [[-1.62, -1.2], [-1.12, -0.36], [-0.27, 0.62]];
    for (const [x0, x1] of windows) {
      mesh(car, patch([x0, x1], [4.12, 4.9], s, 0.006), glass).renderOrder = 3;
      for (const u of [4.12, 4.9]) stroke(along(s, x0, x1, u, 0.01));
      for (const x of [x0, x1]) stroke(across(s, x, 4.12, 4.9, 0.01, 8));
    }
    mesh(car, patch([0.22, 0.86], [5.05, 7], s, 0.006), glass).renderOrder = 3;
    mesh(car, patch([-1.99, -1.66], [5.05, 7], s, 0.006), glass).renderOrder = 3;
    for (const [x0, x1] of [[0.22, 0.86], [-1.99, -1.66]]) {
      stroke(along(s, x0, x1, 5.05));
      for (const x of [x0, x1]) stroke(across(s, x, 5.05, 7));
    }

    // Character lines, doors, bonnet shut line, roof edge
    stroke(along(s, X_REAR, X_FRONT, 4, 0.004, 70), 0.0065);
    stroke(along(s, -0.86, 0.86, 2), 0.007);
    stroke(along(s, -1.7, 0.3, 5.02), 0.006);
    for (const x of [-1.2, -0.32, 0.78]) stroke(across(s, x, 1.9, 4));
    stroke(along(s, 0.92, 2.08, 5.1), 0.005);

    // Wheel arches and sills
    for (const axle of AXLES) {
      const arch = Array.from({ length: 25 }, (_, i) => {
        const a = -0.22 + (i / 24) * (Math.PI + 0.44);
        return V(axle - Math.cos(a) * (ARCH_R + 0.015), WHEEL_R + Math.sin(a) * (ARCH_R + 0.015), s * 0.918);
      });
      mesh(car, tube(arch, 0.03, 48), trim);
    }
    mesh(car, patch([-0.87, 0.9], [1.15, 2], s, 0.012), trim);
    mesh(car, patch([1.8, X_FRONT], [1.05, 2.05], s, 0.01), trim);
    mesh(car, patch([X_REAR, -1.77], [1.05, 2.05], s, 0.01), trim);

    // Lamps in dark housings, and the lower front and rear bumpers
    mesh(car, patch([1.84, 2.17], [3.35, 4.75], s, 0.01), trim);
    mesh(car, patch([1.9, 2.16], [3.65, 4.5], s, 0.022), lamp);
    mesh(car, patch([X_REAR, -1.95], [3.3, 4.8], s, 0.014), tail);
    mesh(car, patch([2.0, X_FRONT], [0.6, 2.6], s, 0.016), paintwork);
    mesh(car, patch([X_REAR, -1.98], [0.6, 2.6], s, 0.016), paintwork);

    const mirror = mesh(car, sphere(0.1), paintwork, [0.66, 1.09, s * 1.01]);
    mirror.scale.set(0.8, 0.72, 1.25);
    rod(car, V(0.72, 1.01, s * 0.84), V(0.66, 1.06, s * 0.98), 0.022, trim);
  }
  for (const [x, facing] of [[X_FRONT, 1], [X_REAR, -1]]) {
    mesh(car, cap(x, facing), body).renderOrder = 2;
    const rim = [];
    for (let u = 0; u <= 7; u += 0.5) rim.push(surface(x, u, 1));
    for (let u = 6.5; u >= 0; u -= 0.5) rim.push(surface(x, u, -1));
    stroke(rim, 0.007);
  }
  // Rounded bumper bars wrapping each end, grille and number plate areas
  for (const [x, facing, y] of [[X_FRONT, 1, 0.41], [X_REAR, -1, 0.47]]) {
    const corner = (s) => V(x - facing * 0.2, y, s * (station(x - facing * 0.2)[3] - 0.02));
    mesh(car, tube([corner(-1), V(x, y, -0.55), V(x + facing * 0.035, y, 0), V(x, y, 0.55), corner(1)], 0.055), paintwork);
  }
  mesh(car, box(0.03, 0.13, 0.62), trim, [2.19, 0.55, 0]);
  for (const y of [0.52, 0.555, 0.59]) mesh(car, box(0.008, 0.01, 0.58), paintwork, [2.208, y, 0]);
  mesh(car, box(0.02, 0.13, 0.5), trim, [-2.17, 0.67, 0]);
  return { body, glass };
}

function contactShadow() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 128, height: 128 });
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
  grad.addColorStop(0, 'rgba(30,22,70,.42)');
  grad.addColorStop(0.6, 'rgba(30,22,70,.22)');
  grad.addColorStop(1, 'rgba(30,22,70,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(5.4, 2.7),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }),
  );
  plane.rotation.x = -HALF_PI;
  return plane;
}

const CSS = `
.c3o{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.c3o svg{position:absolute;inset:0;width:100%;height:100%}
.c3o line{stroke:#6d65a8;stroke-width:1;opacity:.55}
.c3o circle{fill:#fff;stroke:#5B45F0;stroke-width:2}
.c3o line.on{stroke:#5B45F0;stroke-width:2;opacity:1}
.c3o circle.on{fill:#5B45F0}
.c3l{position:absolute;left:0;top:0;pointer-events:auto;display:flex;align-items:center;gap:7px;min-height:32px;
  padding:4px 6px 4px 12px;border:0;border-radius:999px;background:#fff;color:#17152b;font:12.5px/1.2 system-ui,sans-serif;
  white-space:nowrap;cursor:pointer;touch-action:manipulation;box-shadow:0 2px 10px rgba(23,21,43,.14)}
.c3l b{font-weight:600}
.c3l span{min-width:22px;padding:2px 6px;box-sizing:border-box;border-radius:999px;background:#efedfb;color:#4a3bc0;font-size:11px;text-align:center}
.c3l:hover,.c3l.on{background:#5B45F0;color:#fff}
.c3l:hover span,.c3l.on span{background:rgba(255,255,255,.22);color:#fff}
.c3l.none{opacity:.45}
.c3l:focus-visible{outline:2px solid #5B45F0;outline-offset:2px}`;

function buildOverlay(el, labels, counts, onPick) {
  if (!document.getElementById('c3-style')) {
    const style = Object.assign(document.createElement('style'), { id: 'c3-style', textContent: CSS });
    document.head.append(style);
  }
  const root = Object.assign(document.createElement('div'), { className: 'c3o' });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  root.append(svg);
  const svgEl = (tag) => svg.appendChild(document.createElementNS(svg.namespaceURI, tag));
  const tags = KEYS.map((key) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'c3l' });
    button.dataset.k = key;
    const name = Object.assign(document.createElement('b'), { textContent: labels?.[key] ?? key });
    const count = Object.assign(document.createElement('span'), { textContent: counts?.[key] ?? 0 });
    button.append(name, count);
    button.addEventListener('click', () => onPick?.(key));
    root.append(button);
    return { key, button, count, line: svgEl('line'), dot: svgEl('circle'), w: 0, h: 0 };
  });
  for (const t of tags) t.dot.setAttribute('r', 3.5);
  el.append(root);
  return { root, tags };
}

// Spread a column of labels so none overlap and all stay inside the box
function stack(column, height) {
  column.sort((a, b) => a.py - b.py);
  const gap = 6;
  let floor = 6;
  for (const t of column) {
    t.y = Math.max(t.py - t.h / 2, floor);
    floor = t.y + t.h + gap;
  }
  let ceil = height - 6;
  for (let i = column.length - 1; i >= 0; i--) {
    const t = column[i];
    t.y = Math.min(t.y, ceil - t.h);
    ceil = t.y - gap;
  }
}

export async function mountCar(el, { onPick, labels, counts, reduced = false } = {}) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch (cause) {
    throw new Error('WebGL is unavailable', { cause });
  }
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const canvas = renderer.domElement;
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  el.append(canvas);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.04);
  room.dispose();
  pmrem.dispose();
  scene.environment = env.texture;
  const sun = new THREE.DirectionalLight(0xffffff, 1.1);
  sun.position.set(2, 5, 4);
  scene.add(sun);

  const materials = new Map();
  const paint = (key, finish) => {
    const id = `${key}:${finish}`;
    if (!materials.has(id)) materials.set(id, Object.assign(new THREE.MeshStandardMaterial(FINISH[finish]), { userData: { key, finish } }));
    return materials.get(id);
  };

  const car = new THREE.Group();
  scene.add(car, contactShadow());
  const groups = Object.fromEntries([...KEYS, 'wheel'].map((key) => {
    const group = new THREE.Group();
    if (key !== 'wheel') group.userData.key = key;
    car.add(group);
    return [key, group];
  }));
  geoCache.clear();
  const anchors = buildParts(groups, paint);
  const shell = buildShell(car);

  const { root, tags } = buildOverlay(el, labels, counts, onPick);
  const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 100);
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enablePan: false, enableZoom: false, minPolarAngle: 0.35, maxPolarAngle: 1.5 });
  canvas.style.touchAction = 'pan-y';

  let width = 1;
  let height = 1;
  let distance = 12;
  let carHalf = 300;
  let focused = null;
  let goal = null;
  let sway = reduced ? null : 0;
  let visible = true;
  let frame = 0;
  let previous = 0;
  const narrow = () => width < 640;

  const orbit = (az, el_, dist, target) => ({
    position: V(Math.sin(az) * Math.cos(el_), Math.sin(el_), Math.cos(az) * Math.cos(el_)).multiplyScalar(dist).add(target),
    target,
  });
  const viewFor = (key) => {
    if (!key) return orbit(VIEW.az, VIEW.el, distance, CENTRE.clone());
    // Zoom in further on phones, where no label columns surround the car
    const target = CENTRE.clone().lerp(anchors[key], narrow() ? 0.45 : 0.2);
    return orbit(VIEW.az, VIEW.el + 0.12, distance * (narrow() ? 0.82 : 0.95), target);
  };
  const place = ({ position, target }) => {
    camera.position.copy(position);
    controls.target.copy(target);
    controls.update();
  };

  // Camera distance at which the default view of the car fits the box
  function fit() {
    const share = narrow() ? 0.94 : Math.min(0.8, (width - 360) / width);
    const probe = camera.clone();
    const { position, target } = orbit(VIEW.az, VIEW.el, 20, CENTRE);
    probe.position.copy(position);
    probe.lookAt(target);
    probe.updateMatrixWorld();
    let mx = 0;
    let my = 0;
    for (const x of [X_REAR, X_FRONT]) {
      for (const [y, z] of [[0, 0.94], [0.95, 0.85], [1.66, 0.68]]) {
        for (const s of SIDES) {
          const px = x === X_FRONT ? x - 0.15 : x + 0.1;
          const p = V(px, y, s * z).project(probe);
          mx = Math.max(mx, Math.abs(p.x));
          my = Math.max(my, Math.abs(p.y));
        }
      }
    }
    const zoom = Math.max(mx / share, my / 0.86);
    distance = 20 * zoom;
    carHalf = (mx / zoom) * (width / 2);
  }

  function layout() {
    for (const t of tags) {
      const p = anchors[t.key].clone().project(camera);
      t.px = ((p.x + 1) / 2) * width;
      t.py = ((1 - p.y) / 2) * height;
      const show = !narrow() || t.key === focused;
      t.button.hidden = !show;
      t.button.style.display = show ? '' : 'none';
      t.line.style.display = t.dot.style.display = show ? '' : 'none';
      if (show && !t.w) [t.w, t.h] = [t.button.offsetWidth, t.button.offsetHeight];
    }
    if (narrow()) {
      for (const t of tags.filter((tag) => tag.key === focused)) {
        t.x = (width - t.w) / 2;
        t.y = 6;
        leader(t, width / 2, t.y + t.h);
      }
      return;
    }
    const byX = [...tags].sort((a, b) => a.px - b.px);
    // Split at the middle of the box, keeping the columns reasonably balanced
    const half = THREE.MathUtils.clamp(byX.filter((t) => t.px < width / 2).length, 5, 7);
    [byX.slice(0, half), byX.slice(half)].forEach((column, right) => {
      stack(column, height);
      for (const t of column) {
        const edge = width / 2 + (right ? 1 : -1) * (carHalf + 18);
        t.x = THREE.MathUtils.clamp(right ? edge : edge - t.w, 6, width - t.w - 6);
        leader(t, right ? t.x : t.x + t.w, t.y + t.h / 2);
      }
    });
  }

  function leader(t, x, y) {
    t.button.style.transform = `translate(${Math.round(t.x)}px,${Math.round(t.y)}px)`;
    const set = (node, attrs) => Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
    set(t.line, { x1: x, y1: y, x2: t.px, y2: t.py });
    set(t.dot, { cx: t.px, cy: t.py });
  }

  function tick(now) {
    frame = 0;
    const dt = Math.min((now - (previous || now)) / 1000, 0.05);
    previous = now;
    let moving = false;
    if (goal) {
      const k = 1 - Math.exp(-dt * 6);
      camera.position.lerp(goal.position, k);
      controls.target.lerp(goal.target, k);
      controls.update();
      moving = camera.position.distanceTo(goal.position) > 0.005;
      if (!moving) {
        place(goal);
        goal = null;
      }
    } else if (sway !== null && !focused) {
      // Slow turntable swing around the three-quarter view
      sway += dt;
      place(orbit(VIEW.az + Math.sin(sway * 0.22) * 0.5, VIEW.el, distance, CENTRE.clone()));
      moving = true;
    }
    renderer.render(scene, camera);
    layout();
    if (moving) invalidate();
  }

  function invalidate() {
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(tick);
  }

  function focus(key) {
    focused = KEYS.includes(key) ? key : null;
    for (const mat of materials.values()) {
      const on = mat.userData.key === focused;
      mat.color.setHex(on ? ACCENT : FINISH[mat.userData.finish].color);
      mat.emissive.setHex(on ? ACCENT : 0x000000);
      mat.emissiveIntensity = on ? 0.55 : 0;
    }
    shell.body.opacity = focused ? 0.15 : 0.34;
    shell.glass.opacity = focused ? 0.22 : 0.42;
    for (const t of tags) {
      for (const node of [t.button, t.line, t.dot]) node.classList.toggle('on', t.key === focused);
    }
    previous = 0;
    goal = viewFor(focused);
    if (reduced) {
      place(goal);
      goal = null;
    }
    invalidate();
  }

  function setCounts(next) {
    for (const t of tags) {
      const n = next[t.key] || 0;
      t.count.textContent = n;
      t.button.classList.toggle('none', !n);
      t.w = 0;
    }
    invalidate();
  }

  function resize() {
    width = el.clientWidth || 1;
    height = el.clientHeight || 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, narrow() ? 1.5 : 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    for (const t of tags) t.w = 0;
    fit();
    goal = null;
    place(viewFor(focused));
    invalidate();
  }

  const raycaster = new THREE.Raycaster();
  let down = null;
  const onDown = (e) => {
    down = [e.clientX, e.clientY];
    sway = null;
    goal = null;
  };
  const onUp = (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const rect = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((e.clientY - rect.top) / rect.height) * 2,
    ), camera);
    const parts = [...KEYS.map((k) => groups[k]), groups.wheel];
    const hit = raycaster.intersectObjects(parts).find((h) => !h.object.userData.noPick && h.object.parent.userData.key);
    if (hit) onPick?.(hit.object.parent.userData.key);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  controls.addEventListener('change', invalidate);

  const onVisibility = () => {
    previous = 0;
    invalidate();
  };
  document.addEventListener('visibilitychange', onVisibility);
  const seen = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    onVisibility();
  });
  seen.observe(el);
  const sized = new ResizeObserver(() => {
    if (el.clientWidth !== width || el.clientHeight !== height) resize();
  });
  sized.observe(el);
  resize();

  function destroy() {
    cancelAnimationFrame(frame);
    visible = false;
    seen.disconnect();
    sized.disconnect();
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointerup', onUp);
    controls.dispose();
    scene.traverse((o) => {
      o.geometry?.dispose();
      o.material?.map?.dispose();
      o.material?.dispose();
      if (o.isInstancedMesh) o.dispose();
    });
    geoCache.clear();
    env.dispose();
    renderer.dispose();
    canvas.remove();
    root.remove();
  }

  return { focus, resize, destroy, setCounts };
}
