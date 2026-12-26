const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const c = require('../src/core');

function fakeDll(product, [a, b, d]) {
  const v = Buffer.alloc(52);
  v.writeUInt32LE(0xfeef04bd, 0);
  v.writeUInt32LE((a << 16) | b, 16);
  v.writeUInt32LE(d << 16, 20);
  return Buffer.concat([Buffer.from('MZ....'), v, Buffer.from('ProductName\0' + product + '\0', 'utf16le')]);
}
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orion-'));
  const w = (p, d) => { p = path.join(root, p); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d); };
  w('FiveM.exe', '');
  w('FiveM.app/CitizenFX.ini', '[Game]\r\nIVPath=C:\\Jeux\\GTAé\r\n');
  w('FiveM.app/mods/sons.rpf', 'sons'); w('FiveM.app/mods/route.rpf', 'route');
  w('FiveM.app/plugins/trainer.asi', 'x'); w('FiveM.app/plugins/trainer.ini', 'k=1');
  w('FiveM.app/plugins/dxgi.dll', fakeDll('ReShade', [6, 3, 1]));
  w('FiveM.app/plugins/d3d11.dll', fakeDll('ENBSeries', [0, 4, 0]));
  w('FiveM.app/plugins/ReShade.ini', '[GENERAL]\nPresetPath=.\\A.ini\nX=1\n[INPUT]\nKey=1\n');
  w('FiveM.app/plugins/A.ini', 'Techniques=Bloom\n'); w('FiveM.app/plugins/Packs/B.ini', 'Techniques=SMAA\n');
  return root;
}
const on = root => c.listMods(root).filter(m => m.active).map(m => m.id).sort();

test('applique une config puis revient, sans perdre de fichier', () => {
  const r = setup();
  const res = c.applyConfig(r, { mods: ['mods/sons.rpf', 'mods/absent.rpf'], reshade: false });
  assert.deepEqual(on(r), ['mods/sons.rpf']);
  assert.deepEqual(res.missing, ['mods/absent.rpf']);
  assert.equal(c.reshadeState(r).active, false);
  assert.ok(fs.existsSync(path.join(r, 'FiveM.app/plugins/d3d11.dll')), 'ENB intact');
  assert.ok(fs.existsSync(path.join(r, 'FiveM.app/plugins/trainer.ini')));
  c.applyConfig(r, { mods: ['mods/sons.rpf', 'mods/route.rpf', 'plugins/trainer.asi'], reshade: true, preset: 'Packs/B.ini' });
  assert.equal(on(r).length, 3);
  assert.equal(c.reshadeState(r).active, true);
  assert.equal(fs.readFileSync(path.join(r, 'FiveM.app/mods/route.rpf'), 'utf8'), 'route');
  const ini = fs.readFileSync(path.join(r, 'FiveM.app/plugins/ReShade.ini'), 'utf8');
  assert.match(c.getIni(ini, 'GENERAL', 'PresetPath'), /B\.ini$/);
  assert.equal(c.getIni(ini, 'INPUT', 'Key'), '1');
});

test('un échec remet tout en place', () => {
  const r = setup(), before = on(r);
  assert.throws(() => c.applyConfig(r, { mods: [], reshade: true, preset: 'Disparu.ini' }), /n'existe plus/);
  assert.deepEqual(on(r), before);
});

test('un homonyme en réserve n\'est jamais écrasé', () => {
  const r = setup();
  fs.mkdirSync(c.parkedDir(r, 'mods'), { recursive: true });
  fs.writeFileSync(path.join(c.parkedDir(r, 'mods'), 'sons.rpf'), 'vieux');
  c.applyConfig(r, { mods: [], reshade: false });
  const files = fs.readdirSync(c.parkedDir(r, 'mods')).filter(f => f.startsWith('sons'));
  assert.equal(files.length, 2);
  assert.equal(fs.readFileSync(path.join(c.parkedDir(r, 'mods'), 'sons.rpf'), 'utf8'), 'sons');
});

test('ReShade 6 demande l\'autorisation puis l\'obtient', () => {
  const r = setup();
  const s = c.reshadeState(r);
  assert.equal(s.version, '6.3.1'); assert.equal(s.needsAck, true); assert.deepEqual(s.presets, ['A.ini', 'Packs/B.ini']);
  c.acknowledgeReshade(r);
  assert.equal(c.reshadeState(r).needsAck, false);
  assert.match(fs.readFileSync(c.citizenIni(r), 'utf8'), /GTAé/);
});

test('hash identique à jenkins one-at-a-time en minuscules', () => {
  assert.equal(c.hashString('A').toString(16), 'ca2e9442');
  assert.equal(c.hashString('ADDER'), 0xb779a091); // hash GTA connu du modèle adder
});

test('pseudo : remplacé une seule fois, nettoyé', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'));
  fs.mkdirSync(path.join(d, 'CitizenFX'));
  const f = path.join(d, 'CitizenFX/fivem.cfg');
  fs.writeFileSync(f, 'unbindall\nseta "cl_nickname" "Vieux"\nseta "profile_sfx" "7"\n');
  c.setNickname('Tony "M"; quit\n', d); c.setNickname('Jean Réo', d);
  const t = fs.readFileSync(f, 'utf8');
  assert.equal(t.match(/cl_nickname/g).length, 1);
  assert.match(t, /"Jean Réo"/); assert.match(t, /profile_sfx/);
  assert.equal(c.cleanName('Tony "M"; quit\n'), 'Tony M quit');
});

test('adresses', () => {
  assert.equal(c.connectUrl('https://cfx.re/join/AbC123'), 'fivem://connect/cfx.re/join/abc123');
  assert.equal(c.connectUrl('q8538p138'), 'fivem://connect/cfx.re/join/q8538p138');
  assert.equal(c.connectUrl('abc123'), 'fivem://connect/cfx.re/join/abc123');
  assert.equal(c.connectUrl('connect 1.2.3.4:30125'), 'fivem://connect/1.2.3.4:30125');
  assert.equal(c.connectUrl('play.serveur.fr'), 'fivem://connect/play.serveur.fr:30120');
  for (const bad of ['', 'a b', '1.2.3.4:99999', 'x.fr" --flag', '../x']) assert.equal(c.parseAddress(bad), null);
});

test('import : refuse doublons et formats inconnus', () => {
  const r = setup(), s = fs.mkdtempSync(path.join(os.tmpdir(), 'src-'));
  for (const f of ['neuf.rpf', 'sons.rpf', 'a.zip']) fs.writeFileSync(path.join(s, f), f);
  const res = c.importMods(r, ['neuf.rpf', 'sons.rpf', 'a.zip'].map(f => path.join(s, f)));
  assert.deepEqual(res.added, ['mods/neuf.rpf']);
  assert.deepEqual(res.refused.map(x => x.reason), ['doublon', 'format']);
});

test('statut direct et cfx', async () => {
  const srv = http.createServer((q, s) => s.end(JSON.stringify(q.url === '/players.json' ? [{ name: 'Tony' }] : q.url === '/dynamic.json'
    ? { hostname: '^1Los ^2Santos', clients: 12, sv_maxclients: '64' } : { vars: { sv_pureLevel: '1' } })));
  await new Promise(r => srv.listen(0, r));
  const st = await c.serverStatus(`localhost:${srv.address().port}`);
  srv.close();
  assert.deepEqual({ ...st, ping: 0 }, { online: true, name: 'Los Santos', players: 12, max: 64, pure: 1, ping: 0, icon: null, banner: null, discord: null, names: ['Tony'], build: null, lang: '', resources: [] });
  const cfx = await c.serverStatus('abc123', async () => ({ ok: true, json: async () => ({ Data: { hostname: 'X', clients: 3, sv_maxclients: 9, vars: {} } }) }));
  assert.equal(cfx.players, 3);
  const full = await c.serverStatus('abc123', async () => ({ ok: true, json: async () => ({ Data: { clients: 1, sv_maxclients: 9, resources: ['es_extended', 4], vars: { sv_enforceGameBuild: '3258', locale: 'fr-FR' } } }) }));
  assert.deepEqual([full.build, full.lang, full.resources], ['3258', 'fr-FR', ['es_extended']]);
  // Liste en panne : on passe par l'en-tête de cfx.re
  const viaJoin = await c.serverStatus('abc123', async u => {
    if (u.includes('cfx-services')) return { ok: false, status: 404 };
    if (u.includes('cfx.re/join')) return { ok: true, headers: new Headers({ 'X-CitizenFX-Url': 'https://srv.test/' }) };
    return { ok: true, json: async () => (u === 'https://srv.test/dynamic.json' ? { hostname: 'Y', clients: 5, sv_maxclients: 32 } : {}) };
  });
  assert.equal(viaJoin.players, 5);
  assert.deepEqual(await c.serverStatus('abc123', async () => ({ ok: false, status: 404 })), { online: false });
});

test('logo du serveur et place libre', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000', 'hex').toString('base64');
  const server = icon => async url => ({ ok: true, json: async () => (url.endsWith('info.json') ? { icon, vars: {} } : url.endsWith('players.json') ? [] : { clients: 64, sv_maxclients: 64 }) });
  const st = await c.serverStatus('1.2.3.4:30120', server(png));
  assert.equal(st.icon, `data:image/png;base64,${png}`);
  assert.equal((await c.serverStatus('1.2.3.4:30120', server('"><script>'))).icon, null);
  assert.equal(c.hasRoom(st), false);
  assert.equal(c.hasRoom({ ...st, players: 63 }), true);
  assert.equal(c.hasRoom({ online: false }), false);
});

test('format réel de la liste FiveM : images, Discord et noms masqués', async () => {
  const reply = vars => async () => ({ ok: true, json: async () => ({ Data: { hostname: 'X', clients: 3, sv_maxclients: 9, vars, players: [{ name: 'Player' }, { name: 'Player' }] } }) });
  const img = 'https://cfx-server-metadata.cfx-services.net/images/ccfe7683-5ed1-4408-8010-873276375618';
  const st = await c.serverStatus('abc123', reply({ icon_url: img, banner_detail: img, discord_link: 'discord.gg/d-99' }));
  assert.deepEqual([st.icon, st.banner, st.discord, st.names], [img, img, 'https://discord.gg/d-99', []]);
  const bad = await c.serverStatus('abc123', reply({ icon_url: 'https://pirate.test/images/a', banner_detail: img + '"><img', discord_link: 'https://pirate.test/discord.gg/x' }));
  assert.deepEqual([bad.icon, bad.banner, bad.discord], [null, null, null]);
});
