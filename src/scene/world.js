// La planète GTA : un petit monde rond où chaque univers est une île avec ses bâtiments.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const UNIVERSES = {
  'los-santos': { name: 'Los Santos', lat: 16, lon: 0, color: '#ff9a5c' },
  'vice-city': { name: 'Vice City', lat: 8, lon: 78, color: '#ff6fae' },
  'liberty-city': { name: 'Liberty City', lat: 34, lon: 132, color: '#9cc4ff' },
  'las-venturas': { name: 'Las Venturas', lat: 20, lon: -52, color: '#ffd166' },
  'san-fierro': { name: 'San Fierro', lat: 34, lon: -100, color: '#f2705c' },
  'north-yankton': { name: 'North Yankton', lat: 62, lon: 178, color: '#dcecff' },
  'cayo-perico': { name: 'Cayo Perico', lat: -30, lon: 36, color: '#6fe0b8' }
};

const rad = THREE.MathUtils.degToRad;
export const dirOf = (lat, lon) => new THREE.Vector3(Math.cos(rad(lat)) * Math.sin(rad(lon)), Math.sin(rad(lat)), Math.cos(rad(lat)) * Math.cos(rad(lon)));

// Tirage reproductible : la planète est la même à chaque ouverture.
function random(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// [lat, lon, rayon en radians, relief, biome]
const LAND = [
  [14, -2, 0.30, 0.2, 'city'], [30, 4, 0.27, 0.6, 'dry'], [43, -4, 0.22, 1, 'green'], [8, 14, 0.16, 0.2, 'city'],
  [10, 80, 0.20, 0, 'tropic'], [-3, 76, 0.13, 0, 'tropic'], [4, 90, 0.09, 0, 'tropic'], [22, 76, 0.15, 0, 'tropic'],
  [34, 130, 0.17, 0, 'grey'], [40, 142, 0.14, 0, 'grey'], [28, 141, 0.11, 0, 'grey'], [36, 118, 0.12, 0.2, 'green'],
  [20, -52, 0.27, 0.3, 'desert'], [32, -62, 0.20, 0.8, 'desert'], [8, -44, 0.16, 0.6, 'desert'],
  [34, -100, 0.21, 0.4, 'green'], [22, -96, 0.15, 0.3, 'dry'], [46, -92, 0.17, 0.9, 'green'],
  [64, 178, 0.32, 0.7, 'snow'], [74, -150, 0.26, 0.9, 'snow'], [80, 60, 0.22, 0.3, 'snow'],
  [-30, 36, 0.13, 0.4, 'tropic'], [-25, 30, 0.08, 0.2, 'tropic'], [-38, -40, 0.20, 0.8, 'green'], [-46, -28, 0.15, 0.4, 'dry'],
  [-35, 120, 0.24, 0.7, 'desert'], [-44, 136, 0.18, 0.5, 'green'], [-82, 0, 0.36, 0.5, 'snow']
].map(([lat, lon, r, relief, biome]) => ({ dir: dirOf(lat, lon), r: r * 1.16, relief, biome }));

const PEAKS = [[42, -4, 0.10, 0.13], [38, 9, 0.07, 0.06], [35, -64, 0.08, 0.08], [47, -92, 0.09, 0.08], [72, -160, 0.1, 0.09], [66, -172, 0.07, 0.07], [-38, -40, 0.09, 0.07], [-33, 116, 0.09, 0.08], [-28, 39, 0.05, 0.04]]
  .map(([lat, lon, r, h]) => ({ dir: dirOf(lat, lon), r, h }));

const COLORS = {
  city: ['#8d8f7c', '#a59a78'], dry: ['#b48a58', '#c79c62'], green: ['#5d8a55', '#47734e'], tropic: ['#5fae72', '#4b9a70'],
  grey: ['#77818c', '#667380'], desert: ['#d19a5e', '#c17f4c'], snow: ['#e8f1fb', '#cfe0f2'], beach: ['#ecd3a0', '#ecd3a0'], rock: ['#8a7464', '#75655c'], peak: ['#f3f6fb', '#f3f6fb']
};
for (const k in COLORS) COLORS[k] = COLORS[k].map(c => new THREE.Color(c));

const wave = p => Math.sin(p.x * 9 + p.y * 5) * Math.sin(p.y * 11 - p.z * 7) * 0.5 + Math.sin(p.z * 21 + p.x * 17) * Math.sin(p.y * 19 + p.z * 13) * 0.25;

function ground(p) {
  let best = -1, land = null;
  const w = wave(p);
  for (const l of LAND) {
    const v = 1 - p.angleTo(l.dir) / l.r + w * 0.32;
    if (v > best) { best = v; land = l; }
  }
  if (best <= 0) return { h: -0.02, land: null };
  let h = 0.012 + Math.min(best * 5, 1) * 0.01 + Math.max(0, wave(p.clone().multiplyScalar(1.7)) + 0.2) * 0.035 * land.relief * Math.min(best * 2, 1), peak = 0;
  for (const k of PEAKS) peak = Math.max(peak, (1 - p.angleTo(k.dir) / k.r) * k.h);
  return { h: h + peak, land, edge: best, peak };
}

function terrain(rnd) {
  const g = new THREE.IcosahedronGeometry(1, 46), pos = g.attributes.position, colors = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3(), mid = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    mid.set(0, 0, 0);
    for (let j = 0; j < 3; j++) mid.add(v.fromBufferAttribute(pos, i + j));
    const m = ground(mid.normalize().clone());
    let name = m.land?.biome || 'beach';
    if (m.land && m.edge < 0.1 && !['snow', 'grey'].includes(name)) name = 'beach';
    if (m.peak > 0.02) name = m.peak > 0.07 ? 'peak' : 'rock';
    c.copy(COLORS[name][0]).lerp(COLORS[name][1], rnd());
    for (let j = 0; j < 3; j++) {
      v.fromBufferAttribute(pos, i + j).normalize();
      v.multiplyScalar(1 + ground(v.clone()).h);
      pos.setXYZ(i + j, v.x, v.y, v.z);
      c.toArray(colors, (i + j) * 3);
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }));
}

/* ---------- Bâtiments ---------- */

function windowTexture(rnd) {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, 32, 64);
  for (let j = 2; j < 62; j += 5) for (let i = 2; i < 30; i += 5) {
    if (rnd() < 0.52) { x.fillStyle = rnd() < 0.8 ? '#ffd9a0' : '#bfe0ff'; x.fillRect(i, j, 3, 3); }
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const UP = new THREE.Vector3(0, 1, 0);
// Repère posé sur la planète : y vers le ciel, x vers l'est, z vers le sud.
export function frame(dir) {
  const east = new THREE.Vector3().crossVectors(UP, dir).normalize();
  return new THREE.Matrix4().makeBasis(east, dir, new THREE.Vector3().crossVectors(east, dir));
}
function place(center, x, z) {
  const m = frame(center), p = new THREE.Vector3(x, 0, z).applyMatrix4(m).add(center).normalize();
  return { dir: p, g: ground(p) };
}
function matrixAt(dir, h, sx, sy, sz, spin = 0) {
  const m = frame(dir).multiply(new THREE.Matrix4().makeRotationY(spin));
  m.scale(new THREE.Vector3(sx, sy, sz));
  return m.setPosition(dir.clone().multiplyScalar(1 + h - 0.004));
}

const CITIES = {
  'los-santos': { n: 150, spread: 0.13, tall: 0.15, low: 0.012, w: 0.014, colors: ['#a5835c', '#70757c', '#54718c', '#bd9465'], core: 0.045 },
  'vice-city': { n: 95, spread: 0.105, tall: 0.075, low: 0.014, w: 0.015, colors: ['#f0609c', '#3fc4b8', '#f5a860', '#e8dcc8', '#8a6ae0'], core: 0.05 },
  'liberty-city': { n: 210, spread: 0.105, tall: 0.19, low: 0.03, w: 0.013, colors: ['#48586c', '#5f6670', '#374a66', '#7a5f4e'], core: 0.065 },
  'las-venturas': { n: 75, spread: 0.10, tall: 0.10, low: 0.012, w: 0.017, colors: ['#d08a30', '#b05a34', '#8a5fe0', '#d8407c'], core: 0.05 },
  'san-fierro': { n: 105, spread: 0.10, tall: 0.12, low: 0.016, w: 0.013, colors: ['#c4b8a4', '#a8604a', '#64808f', '#d6bf90'], core: 0.04 },
  'north-yankton': { n: 26, spread: 0.08, tall: 0.02, low: 0.012, w: 0.014, colors: ['#8a5a48', '#a06a50', '#7c6a62'], core: 0.03 },
  'cayo-perico': { n: 9, spread: 0.045, tall: 0.02, low: 0.012, w: 0.016, colors: ['#f7efe0', '#e8d3b0'], core: 0.02 }
};

function buildings(rnd) {
  const list = [], gauss = () => (rnd() + rnd() + rnd() - 1.5) * 1.35;
  for (const [id, city] of Object.entries(CITIES)) {
    const center = dirOf(UNIVERSES[id].lat, UNIVERSES[id].lon);
    for (let i = 0, tries = 0; i < city.n && tries < city.n * 6; tries++) {
      // Rues : les immeubles s'alignent sur une grille.
      const step = city.w * 1.95, x = Math.round(gauss() * city.spread * 1.35 / step) * step, z = Math.round(gauss() * city.spread * 1.35 / step) * step;
      const { dir, g } = place(center, x, z), big = 1.5;
      if (!g.land || g.peak > 0.015) continue;
      const near = Math.exp(-(x * x + z * z) / (city.core * city.core * 1.7));
      const h = city.low * (0.7 + rnd() * 0.8) + near * city.tall * (0.35 + rnd() * 0.65);
      list.push({ m: matrixAt(dir, g.h, city.w * big * (0.7 + rnd() * 0.3), h * big, city.w * big * (0.7 + rnd() * 0.3)), c: city.colors[Math.floor(rnd() * city.colors.length)] });
      i++;
    }
  }
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), windows = windowTexture(rnd);
  const mesh = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.7, emissive: '#ffffff', emissiveMap: windows, emissiveIntensity: 0.55 }), list.length);
  list.forEach((b, i) => { mesh.setMatrixAt(i, b.m); mesh.setColorAt(i, new THREE.Color(b.c)); });
  return mesh;
}

const paint = (g, color) => {
  g = g.index ? g.toNonIndexed() : g;
  g.deleteAttribute('uv');
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  return g.setAttribute('color', new THREE.BufferAttribute(a, 3));
};
const painted = (parts, extra) => new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.8, ...extra }));

function palm() {
  const parts = [paint(new THREE.CylinderGeometry(0.06, 0.1, 1, 5).translate(0, 0.5, 0), '#9b7350')];
  for (let i = 0; i < 6; i++) parts.push(paint(new THREE.ConeGeometry(0.13, 0.75, 3).rotateZ(-Math.PI / 2 - 0.35).translate(0.36, 0.93, 0).rotateY(i * Math.PI / 3), i % 2 ? '#3f9a62' : '#56b372'));
  return mergeGeometries(parts);
}
const pine = snow => mergeGeometries([paint(new THREE.ConeGeometry(0.34, 0.8, 5).translate(0, 0.5, 0), snow ? '#b9d3df' : '#2f6448'), paint(new THREE.ConeGeometry(0.24, 0.6, 5).translate(0, 0.95, 0), snow ? '#eef6fb' : '#3b7a55')]);

function scatter(geometry, spots, rnd) {
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 }), spots.length);
  spots.forEach((s, i) => mesh.setMatrixAt(i, matrixAt(s.dir, s.g.h, s.k, s.k, s.k, rnd() * 6)));
  return mesh;
}
function spotsAround(rnd, zones, k) {
  const out = [];
  for (const [lat, lon, spread, n] of zones) {
    const c = dirOf(lat, lon);
    for (let i = 0, t = 0; i < n && t < n * 8; t++) {
      const s = place(c, (rnd() - 0.5) * 2 * spread, (rnd() - 0.5) * 2 * spread);
      if (!s.g.land || s.g.peak > 0.07) continue;
      out.push({ ...s, k: k * (0.75 + rnd() * 0.5) }); i++;
    }
  }
  return out;
}

/* ---------- Monuments ---------- */

function landmark(lat, lon, scale, spin, parts, extra) {
  scale *= 1.45;
  const dir = dirOf(lat, lon), mesh = painted(parts, extra);
  mesh.applyMatrix4(matrixAt(dir, Math.max(0.01, ground(dir).h), scale, scale, scale, spin));
  return mesh;
}
const box = (w, h, d, x, y, z, c) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);

function bridge(color) {
  const parts = [box(4, 0.08, 0.35, 0, 0.45, 0, '#59606b')];
  for (const x of [-1, 1]) for (const z of [-0.16, 0.16]) parts.push(box(0.12, 1.5, 0.08, x, 0.7, z, color));
  for (const z of [-0.16, 0.16]) {
    parts.push(paint(new THREE.TorusGeometry(1.35, 0.035, 4, 14, Math.PI * 0.53).rotateZ(Math.PI * 1.235).translate(0, 1.88, z), color));
    for (const s of [-1, 1]) parts.push(paint(new THREE.CylinderGeometry(0.03, 0.03, 1.4, 4).rotateZ(s * 0.8).translate(s * 1.5, 0.97, z), color));
  }
  return parts;
}

function landmarks() {
  const g = new THREE.Group();
  // Los Santos : tour octogonale, panneau dans les collines, jetée
  g.add(landmark(15.5, 0.8, 0.05, 0, [
    paint(new THREE.CylinderGeometry(0.36, 0.42, 4, 8).translate(0, 2, 0), '#7f93a8'), paint(new THREE.CylinderGeometry(0.26, 0.36, 0.5, 8).translate(0, 4.2, 0), '#c8d6e4'),
    paint(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 4).translate(0, 4.8, 0), '#ff6a4a')
  ]));
  g.add(landmark(26.5, 1, 0.016, 0, Array.from({ length: 8 }, (_, i) => box(0.62, 1.1, 0.12, (i - 3.5) * 0.85, 0.9 + (i % 2) * 0.12, 0, '#ffffff')), { emissive: '#ffffff', emissiveIntensity: 0.25 }));
  g.add(landmark(4.5, -9, 0.05, 0.3, [box(0.5, 0.08, 2.6, 0, 0.12, 0.9, '#b08a60'), box(0.5, 0.3, 0.4, 0, 0.3, 0.2, '#e86a5a')]));
  // Las Venturas : pyramide, sphère et enseigne
  g.add(landmark(16, -47, 0.05, 0.5, [paint(new THREE.ConeGeometry(0.95, 1.2, 4).translate(0, 0.6, 0), '#2d3140'), paint(new THREE.ConeGeometry(0.16, 0.2, 4).translate(0, 1.28, 0), '#fff2b0')]));
  g.add(landmark(23, -47, 0.042, 0, [paint(new THREE.IcosahedronGeometry(0.62, 2).translate(0, 0.55, 0), '#ff9f43')], { emissive: '#ff7a2f', emissiveIntensity: 0.6 }));
  // San Fierro et Liberty City : ponts
  g.add(landmark(43, -109, 0.062, 0.7, bridge('#e2492f')));
  g.add(landmark(34, 141, 0.055, 1.1, bridge('#8f9baa')));
  // Liberty City : la statue
  g.add(landmark(24, 131, 0.04, 0.4, [
    box(0.9, 0.7, 0.9, 0, 0.3, 0, '#b9a88a'), paint(new THREE.ConeGeometry(0.34, 1.5, 7).translate(0, 1.4, 0), '#6fb7a2'), paint(new THREE.IcosahedronGeometry(0.17, 1).translate(0, 2.2, 0), '#7cc4ae'),
    paint(new THREE.CylinderGeometry(0.06, 0.07, 0.8, 5).rotateZ(-0.35).translate(0.3, 2.3, 0), '#6fb7a2'), paint(new THREE.IcosahedronGeometry(0.13, 0).translate(0.45, 2.75, 0), '#ffd166')
  ]));
  // Vice City : phare rayé
  g.add(landmark(-7, 82, 0.05, 0, [0, 1, 2, 3].map(i => paint(new THREE.CylinderGeometry(0.2 - i * 0.03, 0.23 - i * 0.03, 0.42, 8).translate(0, 0.25 + i * 0.42, 0), i % 2 ? '#ffffff' : '#ff6fae')).concat(paint(new THREE.IcosahedronGeometry(0.15, 1).translate(0, 1.95, 0), '#fff2b0'))));
  // Cayo Perico : villa et tour de guet
  g.add(landmark(-30, 38, 0.03, 0.4, [box(1.4, 0.45, 0.9, 0, 0.25, 0, '#f7efe0'), paint(new THREE.ConeGeometry(0.85, 0.4, 4).rotateY(Math.PI / 4).translate(0, 0.68, 0), '#c8644a')]));
  return g;
}

function wheel() {
  const parts = [paint(new THREE.TorusGeometry(1, 0.05, 4, 20), '#ffd9ec')];
  for (let i = 0; i < 5; i++) parts.push(paint(new THREE.BoxGeometry(2, 0.03, 0.03).rotateZ(i * Math.PI / 5), '#ffffff'));
  for (let i = 0; i < 10; i++) parts.push(paint(new THREE.BoxGeometry(0.16, 0.16, 0.16).translate(Math.cos(i * Math.PI / 5), Math.sin(i * Math.PI / 5), 0), i % 2 ? '#ff6fae' : '#6fd3ff'));
  const holder = new THREE.Group(), spin = painted(parts, { emissive: '#ff8fc0', emissiveIntensity: 0.35 });
  spin.position.y = 1.15;
  holder.add(spin, painted([box(0.08, 1.2, 0.08, -0.25, 0.55, 0, '#dfe6ee'), box(0.08, 1.2, 0.08, 0.25, 0.55, 0, '#dfe6ee')]));
  holder.applyMatrix4(matrixAt(dirOf(1.5, -9.5), 0.014, 0.062, 0.062, 0.062, 0.3));
  return { holder, spin };
}

function clouds(rnd) {
  const puff = mergeGeometries([[0, 0, 0, 1], [0.9, -0.1, 0.1, 0.7], [-0.85, -0.12, 0, 0.75], [0.3, 0.1, 0.6, 0.6]].map(([x, y, z, r]) => new THREE.IcosahedronGeometry(r, 1).scale(1, 0.5, 1).translate(x, y, z)));
  const mesh = new THREE.InstancedMesh(puff, new THREE.MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 1, transparent: true, opacity: 0.9 }), 34);
  for (let i = 0; i < 34; i++) {
    const d = dirOf((rnd() - 0.5) * 130, rnd() * 360), k = 0.022 + rnd() * 0.03;
    mesh.setMatrixAt(i, matrixAt(d, 0.24 + rnd() * 0.05, k, k * 0.8, k * 0.8, rnd() * 3));
  }
  return mesh;
}

function plane() {
  const body = painted([
    paint(new THREE.CylinderGeometry(0.1, 0.07, 1.1, 6).rotateX(Math.PI / 2), '#f4f7fb'), paint(new THREE.ConeGeometry(0.1, 0.25, 6).rotateX(Math.PI / 2).translate(0, 0, 0.67), '#ff8a5c'),
    box(1.3, 0.03, 0.25, 0, 0, 0.05, '#dbe5f0'), box(0.5, 0.03, 0.15, 0, 0.03, -0.48, '#dbe5f0'), box(0.03, 0.28, 0.18, 0, 0.16, -0.48, '#ff8a5c')
  ], { emissive: '#8899bb', emissiveIntensity: 0.25 });
  body.scale.setScalar(0.1);
  const orbit = new THREE.Group(), arm = new THREE.Group();
  body.position.set(0, 0, 0);
  arm.add(body);
  arm.position.y = 1.36;
  orbit.add(arm);
  return { orbit, body };
}

const atmosphere = () => new THREE.Mesh(new THREE.SphereGeometry(1.34, 64, 48), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
  uniforms: { sun: { value: new THREE.Vector3(1, 0, 0) } },
  vertexShader: 'varying vec3 n; varying vec3 v; void main(){ vec4 p = modelViewMatrix * vec4(position,1.); n = normalize(normalMatrix*normal); v = normalize(p.xyz); gl_Position = projectionMatrix*p; }',
  fragmentShader: 'uniform vec3 sun; varying vec3 n; varying vec3 v; void main(){ float f = pow(clamp(dot(n, v), 0., 1.), 2.6) * 2.4; float s = dot(-n, -sun) * .5 + .5; vec3 c = mix(vec3(1.,.42,.42), vec3(.36,.62,1.), smoothstep(.25,.75,s)); gl_FragColor = vec4(c * f * (.25 + s), f); }'
}));

export function buildWorld() {
  const rnd = random(1997), world = new THREE.Group();
  world.add(new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), new THREE.MeshStandardMaterial({ color: '#12689a', roughness: 0.92, metalness: 0, emissive: '#0a2a4a', emissiveIntensity: 0.5 })));
  world.add(terrain(rnd), buildings(rnd), landmarks());
  world.add(scatter(palm(), spotsAround(rnd, [[7, 80, 0.2, 70], [-30, 35, 0.12, 34], [8, -4, 0.2, 34]], 0.046), rnd));
  world.add(scatter(pine(false), spotsAround(rnd, [[42, -4, 0.2, 60], [45, -94, 0.16, 46], [36, 116, 0.1, 18], [-40, -38, 0.18, 40]], 0.04), rnd));
  world.add(scatter(pine(true), spotsAround(rnd, [[64, 178, 0.26, 70], [76, -140, 0.2, 34]], 0.04), rnd));
  const w = wheel(), c = clouds(rnd), p = plane();
  world.add(w.holder, c);
  return { world, wheel: w.spin, clouds: c, plane: p, atmosphere: atmosphere(), heightAt: d => Math.max(0, ground(d).h) };
}
