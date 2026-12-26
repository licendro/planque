// Affiche la planète derrière l'interface et répond aux clics sur les balises des serveurs.
import * as THREE from 'three';
import { UNIVERSES, buildWorld, dirOf } from './world.js';

const FACE = new THREE.Vector3(0, 1.05, 1).normalize(); // un peu au-dessus du centre : les immeubles se voient de profil
const STATE_COLOR = { on: '#a8ccff', off: '#77809a', pick: '#ff9a5c' };

function glow(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner); g.addColorStop(0.25, outer); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// Vraies positions relatives des étoiles d'Orion : ascension droite, déclinaison, taille, couleur.
const ORION = {
  betelgeuse: [5.919, 7.41, 1.5, '#ff9a6a'], bellatrix: [5.418, 6.35, 1.05, '#bcd6ff'], alnitak: [5.679, -1.94, 1.05, '#cfe0ff'], alnilam: [5.603, -1.2, 1.1, '#cfe0ff'],
  mintaka: [5.533, -0.3, 1, '#cfe0ff'], saiph: [5.796, -9.67, 1.05, '#bcd6ff'], rigel: [5.242, -8.2, 1.5, '#a8ccff'], meissa: [5.585, 9.93, 0.7, '#cfe0ff']
};
const LINES = [['betelgeuse', 'bellatrix'], ['betelgeuse', 'alnitak'], ['bellatrix', 'mintaka'], ['mintaka', 'alnilam'], ['alnilam', 'alnitak'], ['alnitak', 'saiph'], ['mintaka', 'rigel'], ['saiph', 'rigel'], ['betelgeuse', 'meissa'], ['bellatrix', 'meissa']];

function sky() {
  const g = new THREE.Group(), n = 1700, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const band = i % 3 === 0; // un tiers des étoiles dessine la Voie lactée, en biais
    const x = (Math.random() - 0.5) * 90, y = band ? x * 0.45 + (Math.random() + Math.random() - 1) * 9 - 4 : (Math.random() - 0.5) * 56;
    pos.set([x, y, -45 - Math.random() * 12], i * 3);
    c.set(['#ffffff', '#cfe0ff', '#ffd9c0'][i % 3]).multiplyScalar(0.25 + Math.random() ** 3 * 0.75).toArray(col, i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.add(new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.7, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false })));

  // Voile de nébuleuse peint une seule fois, avec du bruit superposé
  const W = 384, H = 216, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d'), img = cx.createImageData(W, H), grid = Array.from({ length: 4096 }, () => Math.random());
  const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v), g2 = (p, q) => grid[(p & 63) + (q & 63) * 64]; return (g2(i, j) * (1 - a) + g2(i + 1, j) * a) * (1 - b) + (g2(i, j + 1) * (1 - a) + g2(i + 1, j + 1) * a) * b; };
  const fbm = (x, y) => noise(x, y) * 0.5 + noise(x * 2.1, y * 2.1) * 0.27 + noise(x * 4.3, y * 4.3) * 0.15 + noise(x * 8.7, y * 8.7) * 0.08;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W, v = y / H, band = Math.exp(-(((v - 0.86 + u * 0.72) / 0.3) ** 2)), d = Math.max(0, fbm(u * 6, v * 4) + band * 0.42 - 0.62) * 1.9, warm = fbm(u * 4 + 9, v * 3 + 4), k = (x + y * W) * 4;
    img.data[k] = d * (60 + warm * 190); img.data[k + 1] = d * (62 + (1 - warm) * 60); img.data[k + 2] = d * (170 + (1 - warm) * 90); img.data[k + 3] = 255;
  }
  cx.putImageData(img, 0, 0);
  const veil = new THREE.CanvasTexture(cv); veil.colorSpace = THREE.SRGBColorSpace;
  const haze = new THREE.Mesh(new THREE.PlaneGeometry(110, 62), new THREE.MeshBasicMaterial({ map: veil, transparent: true, opacity: 0.38, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  haze.position.z = -60; haze.renderOrder = -1; g.add(haze);
  const shooting = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 5, 1.7, 0], 3)).setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 0, 0, 0], 3)), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  shooting.position.z = -44; shooting.visible = false; g.add(shooting);

  const orion = new THREE.Group(), at = ([ra, dec]) => new THREE.Vector3((5.58 - ra) * 15 * 0.5, dec * 0.5, 0), tex = glow('#ffffff', 'rgba(255,255,255,.35)');
  for (const s of Object.values(ORION)) {
    const p = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: s[3], transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    p.position.copy(at(s)); p.scale.setScalar(s[2] * 0.95); orion.add(p);
  }
  orion.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(LINES.flat().map(k => at(ORION[k]))), new THREE.LineBasicMaterial({ color: '#7f9fd6', transparent: true, opacity: 0.32 })));
  // La nébuleuse d'Orion, sous la ceinture
  for (const [x, y, s, i, o, op] of [[0.1, -2.7, 3.4, '#ffb3c8', 'rgba(224,72,120,.5)', 0.6], [0.7, -3.2, 5, 'rgba(120,150,255,.8)', 'rgba(70,90,200,.35)', 0.4]]) {
    const p = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(i, o), transparent: true, opacity: op, depthWrite: false, blending: THREE.AdditiveBlending }));
    p.position.set(x, y, -0.5); p.scale.set(s, s * 0.8, 1); orion.add(p);
  }
  orion.position.z = -42;
  orion.rotation.z = 0.25;
  g.add(orion);
  return { group: g, orion, shooting };
}

function moon() {
  const g = new THREE.IcosahedronGeometry(0.17, 5), p = g.attributes.position, v = new THREE.Vector3();
  const holes = Array.from({ length: 16 }, (_, i) => [dirOf(((i * 53) % 150) - 75, i * 97), 0.18 + (i % 4) * 0.09]);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let h = 1;
    for (const [d, r] of holes) { const a = v.angleTo(d); if (a < r) h -= 0.07 * (1 - (a / r) ** 2); }
    v.multiplyScalar(0.17 * h); p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#c9c6cf', flatShading: true, roughness: 1 }));
}

function start(canvas, labels, plain) {
  const renderer = new THREE.WebGLRenderer(plain ? { canvas } : { canvas, antialias: true, powerPreference: 'low-power' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, 0.1, 120);
  scene.background = new THREE.Color('#050813');
  const stars = sky(), w = buildWorld(), globe = new THREE.Group(), lune = moon();
  globe.add(w.world, w.plane.orbit);
  scene.add(stars.group, globe, w.atmosphere, lune);
  const sun = new THREE.DirectionalLight('#ffd0a4', 3.3), back = new THREE.DirectionalLight('#6f7dff', 0.8);
  const fill = new THREE.HemisphereLight('#8fb0ff', '#1a1030', 0.8);
  back.position.set(3, 0.5, 0.6);
  scene.add(sun, back, fill);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -1.4, right: 1.4, top: 1.4, bottom: -1.4, near: 1, far: 9 });
  sun.shadow.bias = -0.0012; sun.shadow.normalBias = 0.006;
  renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;

  /* Ciel : la lumière suit l'heure du PC, ou celle choisie dans les réglages */
  const SKIES = {
    jour: { sun: [-2.6, 3, 3.2], color: '#fff1dc', power: 3.3, fill: 1.05, back: 0.4, night: 0 },
    couchant: { sun: [-4, 1.5, 1.7], color: '#ffc391', power: 3.4, fill: 0.75, back: 0.9, night: 0.35 },
    nuit: { sun: [-3.4, 2.6, 2], color: '#8fb0ff', power: 0.95, fill: 0.42, back: 0.55, night: 1 }
  };
  const skyNow = () => { const h = new Date().getHours(); return h >= 21 || h < 6 ? 'nuit' : h < 9 || h >= 17 ? 'couchant' : 'jour'; };
  let skyMode = 'heure', high = null, light = null, slow = 0, tired = false;
  const tint = new THREE.Color();
  function setSky(ease) {
    const t = SKIES[SKIES[skyMode] ? skyMode : skyNow()], k = light ? ease : 1;
    light ||= { p: new THREE.Vector3(...t.sun), color: new THREE.Color(t.color), power: t.power, fill: t.fill, back: t.back, night: t.night };
    if (k < 1 && Math.abs(light.night - t.night) < 0.002 && Math.abs(light.power - t.power) < 0.01 && light.done === t) return;
    light.p.lerp(tmpV.set(...t.sun), k); light.color.lerp(tint.set(t.color), k);
    for (const n of ['power', 'fill', 'back', 'night']) light[n] += (t[n] - light[n]) * k;
    light.done = t;
    sun.position.copy(light.p); sun.color.copy(light.color); sun.intensity = light.power; fill.intensity = light.fill; back.intensity = light.back;
    const d = tmpV.copy(light.p).normalize();
    w.atmosphere.material.uniforms.sun.value.copy(d);
    w.setNight(light.night, d, light.color);
  }
  const tmpV = new THREE.Vector3();
  // « Légère » : sans ombres et en définition réduite, pour les petits PC
  function setQuality(on) {
    if (high === on) return;
    high = on; renderer.shadowMap.enabled = on; sun.castShadow = on;
    if (on) { sun.shadow.mapSize.set(2048, 2048); }
    scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
    layout();
  }

  /* Balises et étiquettes */
  const beamGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 1, 6).translate(0, 0.5, 0), halo = glow('#ffffff', 'rgba(255,255,255,.5)');
  let beacons = [], picked = null, hovered = null;
  const names = Object.entries(UNIVERSES).map(([id, u]) => {
    const el = document.createElement('button');
    el.className = 'place'; el.textContent = u.name; el.tabIndex = -1; el.setAttribute('aria-hidden', 'true');
    el.style.setProperty('--c', u.color);
    el.onclick = () => { focus(id); };
    labels.append(el);
    return { id, el, dir: dirOf(u.lat - 17, u.lon) };
  });
  const tag = document.createElement('div');
  tag.className = 'tag'; tag.hidden = true; labels.append(tag);

  const quat = new THREE.Quaternion(), target = new THREE.Quaternion(), tmp = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
  let mode = 'play', spin = 0, sway = 0, dist = 9, wantDist = 6.1, zoom = 1, dip = 0, shotAt = 6000, moving = 0, launchUntil = 0, center = null, wantCenter = null, dragging = null, onSelect = () => {}, free = null, place = null, awakeUntil = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Amène un point de la planète face à la caméra en gardant le nord vers le haut.
  function aim(dir) {
    const north = new THREE.Vector3(0, 1, 0), e1 = new THREE.Vector3().crossVectors(north, dir).normalize(), n1 = new THREE.Vector3().crossVectors(dir, e1);
    const e2 = new THREE.Vector3().crossVectors(north, FACE).normalize(), n2 = new THREE.Vector3().crossVectors(FACE, e2);
    const a = new THREE.Matrix4().makeBasis(e1, n1, dir), b = new THREE.Matrix4().makeBasis(e2, n2, FACE);
    target.setFromRotationMatrix(b.multiply(a.transpose()));
  }
  function focus(id) { const u = UNIVERSES[id] || UNIVERSES['los-santos']; aim(dirOf(u.lat, u.lon)); sway = 0; }

  function setServers(list, selected) {
    for (const b of beacons) { globe.remove(b.group); b.beam.material.dispose(); b.dot.material.dispose(); }
    const count = {};
    beacons = list.map(s => {
      const u = UNIVERSES[s.universe] || UNIVERSES['los-santos'], i = count[s.universe] = (count[s.universe] || 0) + 1;
      // Plusieurs serveurs dans la même ville : disposés en spirale autour du centre.
      const a = i * 2.4, r = i === 1 ? 0 : 3.2 * Math.sqrt(i - 1), dir = dirOf(u.lat + Math.sin(a) * r, u.lon + Math.cos(a) * r / Math.cos(u.lat * Math.PI / 180));
      const on = s.id === selected, color = on ? STATE_COLOR.pick : s.online ? STATE_COLOR.on : STATE_COLOR.off, h = on ? 0.42 : 0.31;
      const group = new THREE.Group();
      group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      group.position.copy(dir).multiplyScalar(1 + w.heightAt(dir));
      const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: on ? 0.95 : 0.6 }));
      beam.scale.set(on ? 1.7 : 1, h, on ? 1.7 : 1);
      const dot = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      dot.position.y = h; dot.userData.size = on ? 0.17 : 0.1; dot.scale.setScalar(dot.userData.size);
      group.add(beam, dot);
      globe.add(group);
      return { ...s, group, beam, dot, dir, top: dir.clone().multiplyScalar(1 + h), on };
    });
    const now = list.find(s => s.id === selected);
    if (now && mode === 'play' && picked !== `${now.id}${now.universe}`) { if (picked) dip = 1; picked = `${now.id}${now.universe}`; focus(now.universe); }
  }

  /* Souris */
  const screen = v => { tmp.copy(v).applyQuaternion(globe.quaternion); const facing = tmp.z; tmp.project(camera); return { x: (tmp.x + 1) / 2 * innerWidth, y: (1 - tmp.y) / 2 * innerHeight, facing }; };
  const nearest = e => {
    let best = null, d = 26;
    for (const b of beacons) { const p = screen(b.top), l = Math.hypot(p.x - e.clientX, p.y - e.clientY); if (p.facing > -0.1 && l < d) { d = l; best = b; } }
    return best;
  };
  canvas.addEventListener('pointerdown', e => { dragging = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (dragging) {
      const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
      dragging.moved += Math.abs(dx) + Math.abs(dy); dragging.x = e.clientX; dragging.y = e.clientY;
      if (dragging.moved > 4) target.premultiply(tmpQ.setFromEuler(new THREE.Euler(dy * 0.005, dx * 0.005, 0)));
    } else { hovered = nearest(e); canvas.style.cursor = hovered ? 'pointer' : 'grab'; }
  });
  canvas.addEventListener('pointerup', e => {
    const b = dragging && dragging.moved <= 4 && nearest(e);
    dragging = null;
    if (b) onSelect(b.id);
  });
  canvas.addEventListener('wheel', e => { zoom = Math.max(0.52, Math.min(1.12, zoom * (1 + Math.sign(e.deltaY) * 0.07))); }, { passive: true });
  canvas.addEventListener('dblclick', () => { zoom = 1; });
  canvas.addEventListener('pointerleave', () => { hovered = null; });

  function layout() {
    // Moitié de la définition sur les très grands écrans : la planète reste légère.
    renderer.setPixelRatio(Math.min(devicePixelRatio, high === false ? 0.85 : innerWidth > 2200 ? 1 : 1.75));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    // L'interface dit quelle bande reste libre : la planète s'y installe, entière, sur toutes les pages.
    const { x0, x1 } = free || { x0: 0, x1: innerWidth }, wide = Math.max(0, x1 - x0);
    wantCenter = { x: wide < 260 ? innerWidth - 60 : (x0 + x1) / 2, y: innerHeight / 2 + 34 };
    const room = Math.min(Math.max(wide, 330) / 2 * 1.12, innerHeight / 2 - 70);
    // Distance pour que la planète (rayon 1,2 avec les tours) tienne dans la place libre.
    wantDist = 1.22 * innerHeight / 2 / Math.max(120, room) / Math.tan(Math.PI / 12);
    center ||= { ...wantCenter };
  }
  addEventListener('resize', layout);

  let enabled = true, playing = false, last = 0, frameId = 0;
  function draw(now) {
    frameId = requestAnimationFrame(draw);
    // 30 images par seconde suffisent, et beaucoup moins quand la fenêtre n'est pas devant.
    if (now - last < (document.hasFocus() ? 31 : 120)) return;
    const dt = Math.min(0.1, (now - last) / 1000), ease = 1 - Math.exp(-dt * 3.2);
    const gap = document.hasFocus() ? now - last : 0;
    last = now;
    const launching = now < launchUntil;
    if (!reduced && !dragging && !launching) { sway += dt; spin = Math.sin(sway * 0.22) * 0.16; }
    quat.slerp(target, ease);
    globe.quaternion.copy(tmpQ.setFromAxisAngle(tmp.set(0, 1, 0), spin)).multiply(quat);
    dip *= Math.exp(-dt * 1.6);
    dist += ((launching ? 2.35 : wantDist * zoom * (1 + dip * 0.22)) - dist) * (launching ? 1 - Math.exp(-dt * 1.7) : ease * 0.8);
    center.x += (wantCenter.x - center.x) * ease; center.y += (wantCenter.y - center.y) * ease;
    camera.position.set(0, launching ? 0.35 : 0, dist);
    // En zoomant, la ville choisie reste en place au lieu de sortir par le haut.
    const high0 = d => innerHeight / 2 / Math.tan(Math.PI / 12) * FACE.y * 1.08 / (d - FACE.z * 1.08);
    const down = !launching ? Math.max(0, high0(dist) - high0(wantDist)) : 0;
    camera.setViewOffset(innerWidth, innerHeight, innerWidth / 2 - center.x, innerHeight / 2 - center.y - down, innerWidth, innerHeight);
    // Orion reste dans la place libre, en haut à droite de la planète.
    const k = 2 * Math.tan(Math.PI / 12) * (dist + 42) / innerHeight;
    stars.orion.position.x = Math.min(190, (free ? free.x1 - free.x0 : 400) / 2 - 90) * k; stars.orion.position.y = (innerHeight / 2 - 150) * k;
    if (!reduced) {
      w.animate(now / 1000, dt);
      // Une étoile filante de temps en temps
      if (now > shotAt) { shotAt = now + 9000 + Math.random() * 16000; stars.shooting.userData = { t: now, x: -18 + Math.random() * 40, y: 6 + Math.random() * 9 }; }
      const f = (now - (stars.shooting.userData.t || -9e9)) / 900;
      stars.shooting.visible = f < 1;
      if (f < 1) { stars.shooting.position.set(stars.shooting.userData.x - f * 13, stars.shooting.userData.y - f * 4.4, -44); stars.shooting.material.opacity = Math.sin(f * Math.PI); }
      const a = now / 9000;
      w.plane.orbit.rotation.set(0, 0.5, 0.5);
      w.plane.body.parent.position.set(0, Math.sin(a) * 1.42, Math.cos(a) * 1.42);
      w.plane.body.rotation.x = -a - Math.PI / 2;
    }
    const m = reduced ? 1.1 : now / 26000;
    lune.position.set(Math.cos(m) * 1.75, 0.55 + Math.sin(m) * 0.25, Math.sin(m) * 1.75); lune.rotation.y = m;
    for (const b of beacons) if (b.on && !reduced) b.dot.scale.setScalar(b.dot.userData.size * (1 + Math.sin(now / 350) * 0.18));
    // Sous 20 images par seconde pendant 4 secondes, la planète s'allège toute seule jusqu'au prochain démarrage.
    slow = gap > 50 && gap < 1000 ? slow + gap : Math.max(0, slow - gap);
    if (slow > 4000 && high) { tired = true; setQuality(false); }
    setSky(ease * 0.5);
    camera.updateMatrixWorld();
    renderer.shadowMap.needsUpdate = high && (moving = (moving + 1) % 2) === 1;
    renderer.render(scene, camera);

    for (const n of names) {
      const p = screen(tmp.copy(n.dir).multiplyScalar(1.03).clone()), show = !launching && p.facing > 0.38;
      n.el.style.opacity = show ? Math.min(1, (p.facing - 0.38) * 5) : 0;
      n.el.style.visibility = show ? 'visible' : 'hidden';
      n.el.style.transform = `translate(-50%,-50%) translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`;
    }
    const t = hovered && beacons.find(b => b.id === hovered.id);
    tag.hidden = !t;
    if (t) { const p = screen(t.top); tag.textContent = t.label; tag.style.transform = `translate(-50%,-150%) translate(${p.x}px,${p.y}px)`; }
  }
  // Rien ne tourne quand le jeu est lancé ou la fenêtre cachée : zéro image par seconde perdue en jeu.
  function power() {
    const t = performance.now(), go = enabled && !document.hidden && (!playing || t < launchUntil || t < awakeUntil);
    if (go && !frameId) { last = performance.now() - 40; frameId = requestAnimationFrame(draw); }
    if (!go && frameId) { cancelAnimationFrame(frameId); frameId = 0; }
    canvas.hidden = !enabled; labels.hidden = !enabled;
    canvas.classList.toggle('ready', enabled);
  }
  document.addEventListener('visibilitychange', power);
  setInterval(power, 1000);
  focus('los-santos'); quat.copy(target);
  setSky(1); setQuality(true); layout(); dist = wantDist * 1.5; power();

  return {
    update({ servers, selected, page, on, busy, space, view, sky: wanted = 'heure', quality = 'belle' }) {
      skyMode = wanted; setQuality(quality !== 'legere' && !tired);
      // Changer de page ramène toujours la planète, tournée vers la ville de la page.
      const turned = `${page}${view || ''}`;
      if (turned !== place) { place = turned; mode = page; zoom = 1; picked = page === 'play' ? picked : null; if (page !== 'play') focus(view); awakeUntil = performance.now() + 2200; }
      setServers(servers, selected);
      if (!free || space.x0 !== free.x0 || space.x1 !== free.x1) { free = space; layout(); awakeUntil = performance.now() + 2200; }
      enabled = on; playing = busy; power();
    },
    onSelect(fn) { onSelect = fn; },
    gpu() { const gl = renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : ''; },
    launch() { if (!reduced) launchUntil = performance.now() + 2600; power(); }
  };
}

window.UNIVERSES = UNIVERSES;
// Peut échouer (pilote occupé, 3D bloquée) : l'interface relance alors, sans les options lourdes.
window.startPlanet = plain => start(document.getElementById('sky'), document.getElementById('labels'), plain);
