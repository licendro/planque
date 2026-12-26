const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const c = require('../src/core'), p = require('../src/packs');

function dll(product, [a, b, d], build = 0, extra = '') {
  const v = Buffer.alloc(52);
  v.writeUInt32LE(0xfeef04bd, 0); v.writeUInt32LE((a << 16) | b, 16); v.writeUInt32LE(((d << 16) | build) >>> 0, 20);
  return Buffer.concat([Buffer.from('MZ....'), v, Buffer.from(`ProductName\0${product}\0${extra}`, 'utf16le')]);
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orion-'));
function tree(root, files) {
  for (const [f, d] of Object.entries(files)) { const to = path.join(root, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, d); }
  return root;
}
const fivem = () => tree(tmp(), {
  'FiveM.exe': '', 'FiveM.app/CitizenFX.ini': '[Game]\r\n', 'FiveM.app/citizen/release.txt': '1', 'FiveM.app/citizen/common/data/visualsettings.dat': 'origine',
  'FiveM.app/mods/main.rpf': 'main', 'FiveM.app/plugins/d3d11.dll': dll('ReShade', [6, 3, 1]), 'FiveM.app/plugins/enbseries.ini': 'vieux réglage'
});
const pack = () => tree(path.join(tmp(), 'Beau pack'), {
  'Lisez moi.txt': 'salut', 'preview.png': 'x',
  'FiveM Application Data/plugins/d3d11.dll': dll('ENBSeries', [0, 4, 9]), 'FiveM Application Data/plugins/d3dcompiler_46e.dll': 'x',
  'FiveM Application Data/plugins/enbseries.ini': 'neuf', 'FiveM Application Data/plugins/enbseries/enbeffect.fx': 'fx',
  'FiveM Application Data/plugins/dxgi.dll': dll('ReShade', [6, 1, 0]), 'FiveM Application Data/plugins/Rue.ini': 'Techniques=A\n',
  'FiveM Application Data/plugins/ReShade.ini': '[GENERAL]\r\nEffectSearchPaths=C:\\Users\\Bob\\FiveM.app\\plugins\\reshade-shaders\\Shaders,D:\\x\\plugins\\b\r\n',
  'FiveM Application Data/mods/routes.rpf': 'routes',
  'FiveM Application Data/citizen/common/data/visualsettings.dat': 'du pack', 'FiveM Application Data/citizen/common/data/timecycle/w_clear.xml': 'ciel',
  'FiveM Application Data/citizen/scripting/lua/scheduler.lua': 'triche', 'FiveM Application Data/citizen/release.txt': '0', 'installe.exe': 'MZ', 'autre.dll': 'x'
});
// Photo complète de FiveM.app, pour prouver que tout revient exactement comme avant.
function photo(root, dir = path.join(root, 'FiveM.app'), out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { out[path.relative(root, f)] = 'dossier'; photo(root, f, out); } else out[path.relative(root, f)] = fs.readFileSync(f).toString('hex');
  }
  return out;
}
const read = (r, f) => fs.readFileSync(path.join(r, 'FiveM.app', f), 'utf8');
const has = (r, f) => fs.existsSync(path.join(r, 'FiveM.app', f));
const loose = { mods: ['mods/main.rpf'], reshade: true, enb: true };

test('pack : trié, posé, retiré, et FiveM revient exactement comme avant', async () => {
  const r = fivem(), before = photo(r), m = await p.importPack(r, [pack()]);
  assert.equal(m.label, 'Beau pack');
  assert.equal(m.enb.version, '0.4.9'); assert.equal(m.enb.blocked, false); assert.equal(m.reshade.version, '6.1.0');
  assert.deepEqual(m.presets, ['Rue.ini']); assert.deepEqual(m.textures, ['routes.rpf']); assert.equal(m.citizen, 2);
  assert.deepEqual(m.refused.map(x => x.reason).sort(), ['citizen', 'citizen', 'programme', 'programme']);
  assert.deepEqual(photo(r), before, 'importer ne touche pas à FiveM');

  p.applyConfig(r, { mods: [], reshade: true, enb: true, pack: m.id, preset: 'Rue.ini' });
  assert.equal(read(r, 'plugins/enbseries.ini'), 'neuf'); assert.equal(read(r, 'citizen/common/data/visualsettings.dat'), 'du pack');
  assert.ok(has(r, 'mods/routes.rpf') && has(r, 'plugins/enbseries/enbeffect.fx') && !has(r, 'mods/main.rpf') && !has(r, 'Lisez moi.txt'));
  assert.equal(c.inspectDll(path.join(r, 'FiveM.app/plugins/d3d11.dll')).product, 'ENBSeries');
  assert.equal(read(r, 'citizen/release.txt'), '1');
  assert.match(read(r, 'plugins/ReShade.ini'), /EffectSearchPaths=\.\\reshade-shaders\\Shaders,\.\\b/);
  assert.match(read(r, 'plugins/ReShade.ini'), /PresetPath=.*Rue\.ini/);
  // Les fichiers du pack ne passent pas pour des fichiers installés à la main.
  assert.deepEqual(c.listMods(r).map(x => x.id), ['mods/main.rpf']);
  assert.deepEqual(c.reshadeState(r).enb, []); assert.deepEqual(c.reshadeState(r).presets, []);

  p.applyConfig(r, { ...loose, preset: null });
  const after = photo(r);
  for (const k of Object.keys(after)) if (k.endsWith('.orion-original')) delete after[k];
  assert.deepEqual(after, before);
});

test('pack : ENB et ReShade se coupent séparément, réglages ENB gardés', async () => {
  const r = fivem(), m = await p.importPack(r, [pack()]);
  p.applyConfig(r, { mods: [], reshade: false, enb: true, pack: m.id });
  assert.ok(has(r, 'plugins/d3d11.dll') && !has(r, 'plugins/dxgi.dll'));
  fs.writeFileSync(path.join(r, 'FiveM.app/plugins/enbseries.ini'), 'réglé en jeu');
  p.applyConfig(r, { mods: [], reshade: true, enb: false, pack: m.id });
  assert.ok(!has(r, 'plugins/d3d11.dll') && has(r, 'plugins/dxgi.dll'));
  assert.equal(read(r, 'plugins/enbseries.ini'), 'réglé en jeu');
});

test('pack : une mise à jour de FiveM n\'est jamais remplacée par une vieille copie', async () => {
  const r = fivem(), m = await p.importPack(r, [pack()]);
  p.applyConfig(r, { mods: [], pack: m.id });
  fs.writeFileSync(path.join(r, 'FiveM.app/citizen/common/data/visualsettings.dat'), 'nouvelle version de FiveM');
  p.release(r);
  assert.equal(read(r, 'citizen/common/data/visualsettings.dat'), 'nouvelle version de FiveM');
  p.applyConfig(r, { mods: [], pack: m.id });
  assert.equal(read(r, 'citizen/common/data/visualsettings.dat'), 'du pack', 'le pack est intact');
});

test('pack : une coupure à n\'importe quel moment se répare', async () => {
  for (let stop = 1; stop < 24; stop++) {
    const r = fivem(), before = photo(r), m = await p.importPack(r, [pack()]);
    const real = { r: fs.renameSync, c: fs.copyFileSync };
    let n = 0, cut = false;
    const guard = fn => (...a) => { if (cut || ++n > stop) { cut = true; throw new Error('coupure'); } return fn(...a); };
    fs.renameSync = guard(real.r); fs.copyFileSync = guard(real.c);
    try { p.applyConfig(r, { mods: ['mods/main.rpf'], reshade: false, enb: true, pack: m.id }); } catch (e) { assert.match(e.message, /coupure/); }
    finally { fs.renameSync = real.r; fs.copyFileSync = real.c; }
    p.applyConfig(r, loose);
    assert.deepEqual(photo(r), before, `coupure après ${stop} opérations`);
    p.applyConfig(r, { mods: [], reshade: true, enb: true, pack: m.id });
    assert.ok(has(r, 'plugins/dxgi.dll') && has(r, 'plugins/d3d11.dll') && has(r, 'mods/routes.rpf'));
  }
});

test('pack : variantes, solo, vide et ENB manquant sont expliqués', async () => {
  const r = fivem(), t = f => tree(path.join(tmp(), 'P'), f);
  await assert.rejects(p.importPack(r, [t({ 'Low/enbseries.ini': 'a', 'Ultra/enbseries.ini': 'b' })]), /plusieurs versions/);
  await assert.rejects(p.importPack(r, [t({ 'mods/update/update.rpf': 'a', 'x.oiv': 'b' })]), /solo/);
  await assert.rejects(p.importPack(r, [t({ 'readme.txt': 'a' })]), /Aucun fichier/);
  assert.deepEqual(p.listPacks(r), []);
  const m = await p.importPack(r, [t({ 'enbseries.ini': 'a', 'enbseries/e.fx': 'b' })]);
  assert.equal(m.enbMissing, true); assert.equal(p.listPacks(r).length, 1);
  assert.equal(p.packDir(r, '../..'), null);
  // Un ENB que FiveM refuse
  const old = await p.importPack(r, [t({ 'd3d11.dll': dll('ENBSeries', [0, 4, 0], 0, 'Copyright 2007-2019, Boris Vorontsov') })]);
  assert.equal(old.enb.blocked, true);
  assert.equal(c.enbBlocked({ version: [0, 3, 8], build: 6 }), true); assert.equal(c.enbBlocked({ version: [0, 3, 8], build: 7 }), false);
});

test('pack : fichiers déposés ensemble et archive .zip', async t => {
  const r = fivem(), src = path.join(pack(), 'FiveM Application Data');
  const m = await p.importPack(r, ['plugins', 'mods'].map(d => path.join(src, d)));
  assert.ok(m.enb && m.textures.length === 1);
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'bsdtar';
  const zip = path.join(tmp(), 'Pack été.zip');
  try { execFileSync(tar, ['-a', '-cf', zip, '-C', src, 'plugins', 'citizen']); } catch (e) { if (process.platform !== 'win32' && e.code === 'ENOENT') return t.diagnostic('bsdtar absent'); throw e; }
  const z = await p.importPack(r, [zip]);
  assert.equal(z.label, 'Pack été'); assert.equal(z.citizen, 2); assert.ok(z.enb);
  assert.deepEqual(fs.readdirSync(path.join(r, 'Orion-packs')).filter(n => n.startsWith('import-')), []);
});

test('ReShade cède d3d11.dll à ENB', () => {
  const r = fivem();
  c.separateReshade(r);
  assert.ok(has(r, 'plugins/dxgi.dll') && !has(r, 'plugins/d3d11.dll'));
});

const original = { mods: [], reshade: false, enb: false, pack: null, original: true };
const vide = { mods: [], reshade: false, enb: false };
test('FiveM d\'origine : retire le pack et garde les mods du joueur', async () => {
  const r = fivem(), before = photo(r), m = await p.importPack(r, [pack()]);
  p.applyConfig(r, original);
  assert.deepEqual(photo(r), before, 'sans pack, rien ne bouge');
  const add = path.join(tmp(), 'boutique.rpf'); fs.writeFileSync(add, 'x'); c.importMods(r, [add]);
  p.applyConfig(r, { mods: ['mods/boutique.rpf'], reshade: false, enb: true, pack: m.id });
  p.applyConfig(r, vide); // passer par plusieurs configs ne fait rien oublier
  p.applyConfig(r, { mods: ['mods/boutique.rpf'], reshade: true, enb: true, pack: m.id });
  assert.ok(!has(r, 'mods/main.rpf') && has(r, 'mods/boutique.rpf'));
  p.applyConfig(r, original);
  assert.deepEqual(photo(r), before);
  p.applyConfig(r, original);
  assert.deepEqual(photo(r), before, 'deux fois de suite');
});

test('FiveM d\'origine : mods déposés ou supprimés entre-temps', async () => {
  const r = fivem(), m = await p.importPack(r, [pack()]);
  p.applyConfig(r, { mods: [], pack: m.id });
  fs.writeFileSync(path.join(r, 'FiveM.app/mods/nouveau.rpf'), 'n');
  fs.rmSync(path.join(r, 'Orion-reserve/mods/main.rpf'));
  p.applyConfig(r, vide);
  assert.deepEqual(p.applyConfig(r, original).missing, []);
  assert.ok(has(r, 'mods/nouveau.rpf') && !has(r, 'mods/main.rpf'));
});

test('FiveM d\'origine : mods déjà rangés par une version plus ancienne', () => {
  const r = fivem(), before = photo(r);
  p.applyConfig(r, vide);
  fs.rmSync(path.join(r, 'Orion-packs/perso.json'));
  p.applyConfig(r, original, loose);
  assert.deepEqual(photo(r), before);
});

test('pack : dossier du pack effacé à la main, FiveM se remet quand même d\'aplomb', async () => {
  const r = fivem(), m = await p.importPack(r, [pack()]);
  p.applyConfig(r, { mods: [], enb: true, reshade: true, pack: m.id });
  fs.rmSync(path.join(r, 'Orion-packs', m.id), { recursive: true });
  fs.writeFileSync(path.join(r, 'FiveM.app/citizen/common/data/visualsettings.dat'), 'nouvelle version de FiveM');
  p.applyConfig(r, original);
  assert.equal(read(r, 'citizen/common/data/visualsettings.dat'), 'nouvelle version de FiveM');
  assert.ok(has(r, 'mods/main.rpf') && !has(r, 'mods/routes.rpf')); assert.equal(read(r, 'plugins/enbseries.ini'), 'vieux réglage');
  assert.equal(p.activePack(r), null);
});

test('pack : archives imbriquées expliquées, fichiers cachés du système ignorés', async () => {
  const r = fivem(), t = f => tree(path.join(tmp(), 'P'), f);
  await assert.rejects(p.importPack(r, [t({ 'Option A.zip': 'a', 'Option B.rar': 'b' })]), /d'autres archives \(Option A\.zip, Option B\.rar\)/);
  const m = await p.importPack(r, [t({ 'plugins/enbseries.ini': 'a', 'plugins/desktop.ini': 'x', 'plugins/.DS_Store': 'x', '__MACOSX/plugins/._enbseries.ini': 'x', 'bonus.zip': 'z' })]);
  assert.deepEqual(m.files.map(f => f.to), ['plugins/enbseries.ini']);
  assert.deepEqual(m.refused, [{ name: 'P/bonus.zip', reason: 'archive' }]);
});

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'bsdtar';
const zip = (dir, name) => { const out = path.join(tmp(), name); execFileSync(TAR, ['-a', '-cf', out, '-C', dir, ...fs.readdirSync(dir)]); return out; };
test('pack : les archives rangées dans le pack sont ouvertes', async t => {
  try { execFileSync(TAR, ['--version']); } catch { return t.skip('bsdtar absent'); }
  const root = fivem(), inner = tree(tmp(), { 'mods/ciel.rpf': 'ciel' }), deep = tree(tmp(), {});
  fs.copyFileSync(zip(inner, 'ciel.zip'), path.join(deep, 'ciel.zip'));
  const src = tree(tmp(), { 'mods/routes.rpf': 'r', 'mods/cassee.zip': 'pas une archive' });
  fs.copyFileSync(zip(deep, 'dedans.zip'), path.join(src, 'dedans.zip'));
  const got = await p.importPack(root, [src]);
  assert.deepEqual(got.files.map(f => path.basename(f.to)).sort(), ['ciel.rpf', 'routes.rpf']);
  assert.ok(got.refused.some(r => /cassee/.test(JSON.stringify(r))));
  assert.ok(fs.existsSync(path.join(src, 'dedans.zip')), 'le dossier du joueur ne change pas');
});

test('pack : combiner deux packs, même quand l\'un est en place', async () => {
  const root = fivem(), a = await p.importPack(root, [pack()]);
  const b = await p.importPack(root, [tree(tmp(), { 'plugins/enbseries.ini': 'du second', 'mods/ciel.rpf': 'ciel' })]);
  p.applyConfig(root, { pack: a.id, mods: [], reshade: true, enb: true });
  const both = await p.combine(root, a.id, b.id, 'A + B'), read = f => fs.readFileSync(path.join(root, 'Orion-packs', both.id, 'fichiers', f), 'utf8');
  assert.equal(read('plugins/enbseries.ini'), 'du second'); assert.equal(read('mods/routes.rpf'), 'routes'); assert.equal(read('mods/ciel.rpf'), 'ciel');
  assert.equal(read('citizen/common/data/visualsettings.dat'), 'du pack');
  p.applyConfig(root, { pack: both.id, mods: [], reshade: true, enb: true });
  assert.equal(fs.readFileSync(path.join(root, 'FiveM.app/mods/ciel.rpf'), 'utf8'), 'ciel');
  p.applyConfig(root, { original: true, mods: [] });
  assert.equal(fs.readFileSync(path.join(root, 'FiveM.app/plugins/enbseries.ini'), 'utf8'), 'vieux réglage');
});

test('pack : réglages ENB lus, modifiés et gardés à la mise à jour', async () => {
  const root = fivem(), ini = bloom => `[EFFECT]\r\nEnableBloom=${bloom} ; halo\r\nEnableLens = false\r\n[COLOR]\r\nBrightness=1.2\r\nInconnu=3\r\n`;
  const v1 = await p.importPack(root, [tree(tmp(), { 'plugins/enbseries.ini': ini('true'), 'plugins/enblocal.ini': 'un' })]);
  assert.deepEqual(p.enbSettings(root, v1.id).map(s => [s.key, s.value]), [['EnableBloom', true], ['EnableLens', false], ['Brightness', 1.2]]);
  p.applyConfig(root, { pack: v1.id, mods: [], enb: true });
  p.setEnb(root, v1.id, 'EnableBloom', false); p.setEnb(root, v1.id, 'Brightness', 0.8);
  assert.equal(fs.readFileSync(path.join(root, 'FiveM.app/plugins/enbseries.ini'), 'latin1'), ini('false').replace('1.2', '0.8'));
  assert.throws(() => p.setEnb(root, v1.id, 'Brightness', 'x\r\n[A]')); assert.throws(() => p.setEnb(root, v1.id, 'Inconnu', 1));
  const v2 = await p.importPack(root, [tree(tmp(), { 'plugins/enbseries.ini': ini('true') + 'Nouveau=1', 'plugins/enblocal.ini': 'deux' })]);
  p.release(root);
  assert.deepEqual(p.keepSettings(root, v1.id, v2.id), ['enbseries.ini']);
  assert.equal(p.enbSettings(root, v2.id)[0].value, false);
  assert.equal(fs.readFileSync(path.join(root, 'Orion-packs', v2.id, 'fichiers/plugins/enblocal.ini'), 'utf8'), 'deux', 'un fichier jamais retouché prend la nouvelle version');
});
