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
  let best = -9, land = null;
  const w = wave(p);
  for (const l of LAND) {
    const v = 1 - p.angleTo(l.dir) / l.r + w * 0.32;
    if (v > best) { best = v; land = l; }
  }
  if (best <= 0) return { h: -0.02, land: null, edge: best };
  let h = 0.012 + Math.min(best * 5, 1) * 0.01 + Math.max(0, wave(p.clone().multiplyScalar(1.7)) + 0.2) * 0.035 * land.relief * Math.min(best * 2, 1), peak = 0;
  for (const k of PEAKS) peak = Math.max(peak, (1 - p.angleTo(k.dir) / k.r) * k.h);
  return { h: h + peak, land, edge: best, peak };
}

function terrain(rnd) {
  const g = new THREE.IcosahedronGeometry(1, 54), pos = g.attributes.position, colors = new Float32Array(pos.count * 3);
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

/* ---------- Océan ---------- */

// La distance à la côte est calculée une fois par sommet : l'eau s'éclaircit et mousse près des plages.
function ocean() {
  const g = new THREE.SphereGeometry(1, 200, 130), pos = g.attributes.position, shore = new Float32Array(pos.count), v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) shore[i] = Math.max(-1, Math.min(0.2, ground(v.fromBufferAttribute(pos, i).normalize().clone()).edge));
  g.setAttribute('shore', new THREE.BufferAttribute(shore, 1));
  return new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, sun: { value: new THREE.Vector3(1, 0, 0) }, tint: { value: new THREE.Color('#ffd0a4') }, night: { value: 0 } },
    vertexShader: `attribute float shore; varying float s; varying vec3 n; varying vec3 q; varying vec3 e;
      void main(){ s = shore; q = position; n = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); e = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform float time; uniform vec3 sun; uniform vec3 tint; uniform float night; varying float s; varying vec3 n; varying vec3 q; varying vec3 e;
      float wave(vec3 p){ return sin(p.x*38.+time*.7+sin(p.y*21.+time*.4)*1.7) * sin(p.y*34.-time*.55+sin(p.z*25.)*1.6) + .5*sin(p.z*71.+time*1.1+p.x*43.)*sin(p.y*63.-time*.8); }
      void main(){
        float w = wave(q);
        vec3 m = normalize(n + .05 * vec3(wave(q + .013), w, wave(q - .017)));
        float light = max(dot(m, sun), 0.), near = smoothstep(-.42, -.01, s);
        vec3 deep = mix(vec3(.012,.085,.23), vec3(.012,.03,.085), night), shallow = mix(vec3(.03,.42,.47), vec3(.02,.12,.2), night);
        vec3 c = mix(deep, shallow, near * near);
        c *= .42 + light * 1.25 * mix(vec3(1.), tint, .35);
        c += vec3(.008,.016,.024) * smoothstep(.2, 1.3, w) * (.4 + light);
        float line = smoothstep(.86, 1., sin(s * 62. + time * .9 + w * .5));
        c += mix(.5, .13, night) * line * smoothstep(-.17, -.02, s) * (.35 + light);
        c += tint * pow(max(dot(reflect(-sun, m), e), 0.), 70.) * mix(.55, .22, night);
        c += mix(vec3(.10,.24,.5), vec3(.05,.09,.22), night) * pow(1. - max(dot(n, e), 0.), 3.);
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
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
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace;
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
  const skin = new THREE.MeshStandardMaterial({ roughness: 0.7, emissive: '#ffffff', emissiveMap: windows, emissiveIntensity: 0.4 });
  // Le nombre d'étages suit la hauteur de l'immeuble, et les toits restent éteints.
  skin.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      vEmissiveMapUv = abs(normal.y) > .5 ? vec2(.005) : vec2(vEmissiveMapUv.x, vEmissiveMapUv.y * max(.17, length(instanceMatrix[1]) / .13)) + vec2(floor(instanceMatrix[3].x * 97.) * .15625, floor(instanceMatrix[3].z * 97.) * .078125);`);
  };
  const mesh = new THREE.InstancedMesh(box, skin, list.length);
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

const LETTERS = { V: '1000110001100010101000100', I: '1110001000010000100011100', N: '1000111001101011001110001', E: '1111110000111101000011111', W: '1000110001101011101110001', O: '0111010001100011000101110', D: '1111010001100011000111110' };
function vinewood() {
  const parts = [];
  [...'VINEWOOD'].forEach((l, i) => [...LETTERS[l]].forEach((on, k) => {
    if (on === '1') parts.push(box(0.24, 0.24, 0.12, (i - 3.5) * 1.42 + (k % 5 - 2) * 0.24, 1.35 - Math.floor(k / 5) * 0.24 + (i % 2) * 0.08, 0, '#ffffff'));
  }));
  return parts;
}

function landmarks() {
  const g = new THREE.Group();
  // Los Santos : tour octogonale, panneau dans les collines, jetée
  g.add(landmark(15.5, 0.8, 0.05, 0, [
    paint(new THREE.CylinderGeometry(0.36, 0.42, 4, 8).translate(0, 2, 0), '#7f93a8'), paint(new THREE.CylinderGeometry(0.26, 0.36, 0.5, 8).translate(0, 4.2, 0), '#c8d6e4'),
    paint(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 4).translate(0, 4.8, 0), '#ff6a4a')
  ]));
  g.add(landmark(27, 1, 0.0105, 0, vinewood(), { emissive: '#ffffff', emissiveIntensity: 0.35 }));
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

/* ---------- Routes et trafic ---------- */

// Chaque route est une boucle de points [lat, lon] posée sur le relief.
const ROADS = [
  { cars: 16, pts: [[9, -8], [6, 2], [10, 10], [19, 10], [24, 4], [22, -7], [15, -11]] },
  { cars: 12, pts: [[24, 4], [32, 11], [41, 9], [48, 0], [46, -10], [36, -12], [26, -8]] },
  { cars: 9, pts: [[3, 77], [3, 84], [12, 86], [19, 80], [17, 74], [9, 73]] },
  { cars: 13, pts: [[29, 126], [29, 137], [37, 141], [41, 133], [37, 124]] },
  { cars: 10, pts: [[13, -58], [12, -47], [19, -41], [28, -50], [26, -61], [18, -64]] },
  { cars: 8, pts: [[28, -104], [27, -95], [36, -91], [42, -98], [37, -107]] },
  { cars: 4, pts: [[57, 170], [56, -174], [64, -166], [68, 178]] }
];
function roads(rnd) {
  const g = new THREE.Group(), asphalt = new THREE.MeshStandardMaterial({ color: '#39404d', roughness: 0.9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
  const cars = [], curves = [];
  for (const road of ROADS) {
    const curve = new THREE.CatmullRomCurve3(road.pts.map(([a, b]) => dirOf(a, b)), true, 'centripetal'), n = 220, pos = [], idx = [];
    const track = Array.from({ length: n }, (_, i) => { const d = curve.getPointAt(i / n).normalize(); return { d, h: Math.max(0.012, ground(d).h) + 0.007 }; });
    // On lisse le relief : une route monte doucement.
    for (let k = 0; k < 3; k++) track.forEach((t, i) => { t.h = Math.max(t.h, (track[(i + n - 1) % n].h + t.h + track[(i + 1) % n].h) / 3); });
    track.forEach((t, i) => {
      const next = track[(i + 1) % n].d, side = new THREE.Vector3().crossVectors(t.d, next.clone().sub(t.d)).normalize();
      t.side = side; t.ahead = next.clone().sub(t.d).normalize();
      for (const s of [-1, 1]) pos.push(...t.d.clone().multiplyScalar(1 + t.h).addScaledVector(side, s * 0.0062).toArray());
      const a = i * 2, b = ((i + 1) % n) * 2;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, asphalt); m.receiveShadow = true; g.add(m);
    curves.push(track);
    for (let i = 0; i < road.cars; i++) cars.push({ track, at: rnd() * n, speed: (1.6 + rnd() * 1.6) * (i % 2 ? 1 : -1) });
  }
  const paintJobs = ['#ff5a4a', '#f4f6fa', '#ffd166', '#4f8dff', '#2a2f3a', '#6fe0b8', '#ff8fc0'];
  const body = new THREE.InstancedMesh(new THREE.BoxGeometry(0.0055, 0.0045, 0.012), new THREE.MeshStandardMaterial({ roughness: 0.4 }), cars.length);
  cars.forEach((_, i) => body.setColorAt(i, new THREE.Color(paintJobs[Math.floor(rnd() * paintJobs.length)])));
  // Phares devant, feux rouges derrière
  const light = new THREE.BufferGeometry(), lp = new Float32Array(cars.length * 6), lc = new Float32Array(cars.length * 6);
  cars.forEach((_, i) => { lc.set([1, 0.92, 0.7, 1, 0.12, 0.08], i * 6); });
  light.setAttribute('position', new THREE.BufferAttribute(lp, 3)); light.setAttribute('color', new THREE.BufferAttribute(lc, 3));
  const lamps = new THREE.Points(light, new THREE.PointsMaterial({ size: 0.02, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, map: dotTexture() }));
  body.frustumCulled = lamps.frustumCulled = false;
  g.add(body, lamps);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), f = new THREE.Vector3(), x = new THREE.Vector3(), u = new THREE.Vector3();
  function move(dt) {
    cars.forEach((c, i) => {
      const n = c.track.length;
      c.at = (c.at + c.speed * dt + n) % n;
      const a = Math.floor(c.at), k = c.at - a, t = c.track[a], next = c.track[(a + 1) % n], way = Math.sign(c.speed);
      u.copy(t.d).lerp(next.d, k).normalize();
      p.copy(u).multiplyScalar(1 + t.h + (next.h - t.h) * k + 0.003).addScaledVector(t.side, way * 0.003);
      f.copy(t.ahead).multiplyScalar(way); x.crossVectors(u, f).normalize();
      body.setMatrixAt(i, m.makeBasis(x, u, f).setPosition(p));
      lp.set([p.x + f.x * 0.008, p.y + f.y * 0.008, p.z + f.z * 0.008, p.x - f.x * 0.007, p.y - f.y * 0.007, p.z - f.z * 0.007], i * 6);
    });
    body.instanceMatrix.needsUpdate = true; light.attributes.position.needsUpdate = true;
  }
  move(0);
  return { group: g, move, lamps };
}

function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const x = c.getContext('2d'), g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, '#fff'); g.addColorStop(0.35, 'rgba(255,255,255,.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

// Bateaux qui tournent en pleine mer : [lat, lon, rayon, vitesse]
const BOATS = [[-8, 14, 0.13, 0.16], [2, 40, 0.16, -0.12], [-6, -28, 0.15, 0.13], [16, 52, 0.12, 0.18], [8, 112, 0.14, -0.15], [-10, -78, 0.18, 0.11], [48, 72, 0.17, -0.1], [2, 160, 0.17, 0.12]];
function boats() {
  const g = new THREE.Group(), list = BOATS.map(([lat, lon, r, speed], i) => {
    const pivot = new THREE.Group(), boat = painted([
      paint(new THREE.CylinderGeometry(0.3, 0.16, 0.24, 4, 1).rotateY(Math.PI / 4).scale(0.75, 1, 2.3).translate(0, 0.1, 0), i % 2 ? '#f4f6fa' : '#e2583e'),
      box(0.26, 0.2, 0.5, 0, 0.3, -0.12, '#ffffff'), box(0.2, 0.1, 0.24, 0, 0.44, -0.14, i % 2 ? '#4f8dff' : '#ffd166')
    ]);
    const wake = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0.03, -0.3, -0.42, 0.03, -3, 0.42, 0.03, -3], 3)), new THREE.MeshBasicMaterial({ color: '#dff4ff', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
    boat.scale.setScalar(0.03); wake.scale.setScalar(0.03);
    const holder = new THREE.Group(); holder.add(boat, wake);
    // La pente suit la courbure de la planète.
    holder.position.set(Math.sin(r), Math.cos(r), 0).multiplyScalar(1.001); holder.rotation.z = -r;
    if (speed > 0) holder.rotation.y = Math.PI;
    pivot.quaternion.setFromUnitVectors(UP, dirOf(lat, lon));
    const turn = new THREE.Group(); turn.add(holder); pivot.add(turn); g.add(pivot);
    return { turn, speed, at: i * 1.7 };
  });
  return { group: g, move(t) { for (const b of list) b.turn.rotation.y = b.at + t * b.speed; } };
}

function helicopter() {
  const g = new THREE.Group(), body = painted([
    paint(new THREE.IcosahedronGeometry(0.3, 1).scale(0.8, 0.85, 1.3), '#20242e'), paint(new THREE.IcosahedronGeometry(0.2, 1).translate(0, 0.02, 0.24), '#8fd0ff'),
    box(0.09, 0.1, 0.9, 0, 0.06, -0.72, '#20242e'), box(0.04, 0.3, 0.16, 0, 0.2, -1.12, '#ff9a5c'), box(0.05, 0.05, 0.7, 0.2, -0.32, 0, '#59606b'), box(0.05, 0.05, 0.7, -0.2, -0.32, 0, '#59606b')
  ]);
  const rotor = painted([box(2, 0.02, 0.08, 0, 0.36, 0, '#c9d2e0'), box(0.08, 0.02, 2, 0, 0.36, 0, '#c9d2e0')]);
  const beam = new THREE.Mesh(new THREE.ConeGeometry(0.62, 2.6, 20, 1, true).translate(0, -1.3, 0), new THREE.MeshBasicMaterial({ color: '#cfe4ff', transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  g.add(body, rotor, beam);
  g.scale.setScalar(0.042);
  return { group: g, rotor, beam };
}

function blimp() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#eef2fb'; x.fillRect(0, 0, 512, 128); x.fillStyle = '#ff9a5c'; x.fillRect(0, 98, 512, 12); x.fillRect(0, 18, 512, 8);
  x.fillStyle = '#0c1430'; x.font = '700 52px Unbounded, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('ORION', 128, 62); x.fillText('ORION', 384, 62);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const g = new THREE.Group(), hull = new THREE.Mesh(new THREE.SphereGeometry(0.5, 28, 18).scale(1.9, 1, 1), new THREE.MeshStandardMaterial({ map, roughness: 0.6, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.18 }));
  g.add(hull, painted([box(0.5, 0.16, 0.22, 0, -0.56, 0, '#2b3350'), box(0.34, 0.62, 0.05, -0.86, 0, 0, '#ff9a5c'), box(0.34, 0.05, 0.9, -0.86, 0, 0, '#ff9a5c')]));
  g.scale.setScalar(0.085);
  return g;
}

// Halo orangé au sol, visible la nuit autour des villes
function cityGlow() {
  const g = new THREE.Group(), map = dotTexture();
  for (const [id, city] of Object.entries(CITIES)) {
    const u = UNIVERSES[id], d = dirOf(u.lat, u.lon), k = city.spread * 3.4;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map, color: u.color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.applyMatrix4(matrixAt(d, Math.max(0.01, ground(d).h) + 0.03, k, k, k));
    g.add(m);
  }
  return g;
}

const atmosphere = () => new THREE.Mesh(new THREE.SphereGeometry(1.34, 64, 48), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
  uniforms: { sun: { value: new THREE.Vector3(1, 0, 0) } },
  vertexShader: 'varying vec3 n; varying vec3 v; void main(){ vec4 p = modelViewMatrix * vec4(position,1.); n = normalize(normalMatrix*normal); v = normalize(p.xyz); gl_Position = projectionMatrix*p; }',
  fragmentShader: 'uniform vec3 sun; varying vec3 n; varying vec3 v; void main(){ float f = pow(clamp(dot(n, v), 0., 1.), 2.6) * 2.4; float s = dot(-n, -sun) * .5 + .5; vec3 c = mix(vec3(1.,.42,.42), vec3(.36,.62,1.), smoothstep(.25,.75,s)); gl_FragColor = vec4(c * f * (.25 + s), f); }'
}));

export function buildWorld() {
  const rnd = random(1997), world = new THREE.Group();
  const sea = ocean(), towers = buildings(rnd), land = terrain(rnd), marks = landmarks();
  world.add(sea, land, towers, marks);
  world.add(scatter(palm(), spotsAround(rnd, [[7, 80, 0.2, 70], [-30, 35, 0.12, 34], [8, -4, 0.2, 34]], 0.046), rnd));
  world.add(scatter(pine(false), spotsAround(rnd, [[42, -4, 0.2, 60], [45, -94, 0.16, 46], [36, 116, 0.1, 18], [-40, -38, 0.18, 40]], 0.04), rnd));
  world.add(scatter(pine(true), spotsAround(rnd, [[64, 178, 0.26, 70], [76, -140, 0.2, 34]], 0.04), rnd));
  const w = wheel(), c = clouds(rnd), p = plane(), r = roads(rnd), b = boats(), h = helicopter(), z = blimp(), glow = cityGlow();
  world.add(w.holder, c, r.group, b.group, h.group, z, glow);
  world.traverse(o => { if (o.isMesh && o.material.isMeshStandardMaterial) { o.receiveShadow = true; o.castShadow = o !== land && o !== c; } });

  // Place un engin volant sur un cercle autour d'une ville, le nez dans le sens du vol.
  const fly = (o, lat, lon, radius, height, a, nose) => {
    const m = frame(dirOf(lat, lon)), pos = new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius).applyMatrix4(m).add(dirOf(lat, lon)).normalize();
    const ahead = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).applyMatrix4(m), x = new THREE.Vector3().crossVectors(pos, ahead).normalize();
    o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, pos, new THREE.Vector3().crossVectors(x, pos))).multiply(nose);
    o.position.copy(pos).multiplyScalar(1 + height);
  };
  const straight = new THREE.Quaternion(), sideways = new THREE.Quaternion().setFromAxisAngle(UP, -Math.PI / 2);
  function animate(t, dt) {
    sea.material.uniforms.time.value = t;
    w.spin.rotation.z += dt * 0.35; c.rotation.y += dt * 0.012; h.rotor.rotation.y += dt * 22;
    r.move(dt); b.move(t);
    fly(h.group, 15, 1, 0.13, 0.27 + Math.sin(t * 0.7) * 0.01, t * 0.32, straight);
    fly(z, 18, -4, 0.3, 0.3, -t * 0.045, sideways);
  }
  // night : 0 en plein jour, 1 en pleine nuit
  function setNight(night, sun, tint) {
    sea.material.uniforms.night.value = night; sea.material.uniforms.sun.value.copy(sun); sea.material.uniforms.tint.value.copy(tint);
    towers.material.emissiveIntensity = 0.18 + night * 0.95;
    r.lamps.material.opacity = 0.25 + night * 0.75;
    h.beam.visible = night > 0.4;
    c.material.opacity = 0.92 - night * 0.55;
    glow.children.forEach(m => { m.material.opacity = night * 0.42; });
    marks.children.forEach(m => { m.material.emissiveIntensity = m.material.emissive.getHex() ? 0.3 + night * 0.7 : 0; });
  }
  animate(0, 0);
  return { world, plane: p, atmosphere: atmosphere(), animate, setNight, heightAt: d => Math.max(0, ground(d).h) };
}
