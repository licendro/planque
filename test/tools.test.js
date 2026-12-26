const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), crypto = require('crypto');
const t = require('../src/tools');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pt-'));

test('graphismes : ne change que les balises présentes, et on peut revenir', () => {
  const f = path.join(tmp(), 'g.xml');
  const xml = '<Settings>\n <graphics>\n  <LodScale value="1.000000" />\n  <ShadowQuality value="3" />\n  <DoF value="true" />\n </graphics>\n <video>\n  <OutputIndex value="0" />\n  <ScreenWidth value="1920" />\n </video>\n</Settings>';
  fs.writeFileSync(f, xml);
  const perso = t.captureGfx(f);
  assert.equal(t.applyGfx({ profile: 'fps', screen: 1 }, f), true);
  const s = fs.readFileSync(f, 'utf8');
  assert.match(s, /LodScale value="0.400000"/); assert.match(s, /ShadowQuality value="1"/); assert.match(s, /DoF value="false"/);
  assert.match(s, /OutputIndex value="1"/); assert.match(s, /ScreenWidth value="1920"/); assert.doesNotMatch(s, /MSAA/);
  t.applyGfx({ profile: 'perso', perso, screen: 0 }, f);
  assert.equal(fs.readFileSync(f, 'utf8'), xml);
  assert.equal(t.applyGfx({ profile: 'fps' }, f + 'x'), false);
});

test('reboots', () => {
  const times = t.parseTimes('6h, 18:30 et 25:00, 06:00');
  assert.deepEqual(times, ['06:00', '18:30']);
  assert.equal(t.nextReboot(times, new Date(2026, 0, 1, 7, 0)).getHours(), 18);
  assert.equal(t.nextReboot(times, new Date(2026, 0, 1, 23, 0)).getDate(), 2);
  assert.equal(t.nextReboot([]), null);
});

test('amis : mots entiers, couleurs et accents ignorés', () => {
  assert.deepEqual(t.findFriends(['Tony', 'Léo', '^1Max', ''], ['[LSPD] ^2tony', 'Antony', 'leo_75', 'Maxime']), ['Tony', 'Léo']);
});

test('crashs expliqués', () => {
  assert.match(t.explainLog('ok\nProcess crash captured. Crash dialog content:\nERR_GFX_D3D_INIT').title, /carte graphique/);
  assert.match(t.explainLog('x\nFatalError: Game Heap Corruption Detected').title, /mémoire du jeu/);
  assert.equal(t.explainLog('Social Club init\nsteam_api64\nbye').known, false);
  const root = tmp(); for (const d of ['crashes', 'logs']) fs.mkdirSync(path.join(root, 'FiveM.app', d), { recursive: true });
  const before = Date.now() - 5000;
  assert.equal(t.crashedSince(root, before), false);
  fs.writeFileSync(path.join(root, 'FiveM.app/crashes/a.dmp'), ''); fs.writeFileSync(path.join(root, 'FiveM.app/crashes/a-full.dmp'), '');
  fs.writeFileSync(path.join(root, 'FiveM.app/logs/CitizenFX_log_1.log'), 'FatalError: Streamer crashed on requesting x');
  assert.equal(t.crashedSince(root, before), true);
  const c = t.listCrashes(root); assert.equal(c.length, 1); assert.match(c[0].title, /se charge mal/);
});

test('vidage des crashs : respecte la date limite', async () => {
  const root = tmp(), d = path.join(root, 'FiveM.app/crashes'); fs.mkdirSync(d, { recursive: true });
  for (const f of ['vieux.dmp', 'neuf.dmp']) fs.writeFileSync(path.join(d, f), '');
  fs.utimesSync(path.join(d, 'vieux.dmp'), 1, 1);
  await t.clearCrashes(root, Date.now() - 86400000);
  assert.deepEqual(fs.readdirSync(d), ['neuf.dmp']);
  await t.clearCrashes(root); assert.deepEqual(fs.readdirSync(d), []);
});

test('rapport : données perso masquées', () => {
  const r = t.redact('C:\\Users\\Jean Paul\\AppData license:abc123 82.64.1.2 a@b.fr authToken=xyz PCJean', 'PCJean');
  for (const s of ['Jean Paul', 'abc123', '82.64', 'a@b', 'xyz', 'PCJean']) assert.ok(!r.includes(s), s);
});

test('recherche du mod : trouve chaque fautif possible', () => {
  for (let n = 1; n <= 9; n++) for (let bad = 0; bad < n; bad++) {
    let h = t.huntStart(Array.from({ length: n }, (_, i) => `m${i}`)), steps = 0;
    while (!h.done) { h = t.huntAnswer(h, h.testing.includes(`m${bad}`)); assert.ok(++steps < 8); }
    assert.equal(h.done.mod, `m${bad}`);
  }
  assert.deepEqual(t.huntAnswer(t.huntStart(['a', 'b']), true).done, { innocent: true });
});

test('partage : aller-retour et refus', () => {
  const d = { server: { name: 'Été', address: 'cfx.re/join/abc123' } };
  assert.deepEqual(t.decodeShare(t.encodeShare(d).replace('ORION1', 'PLANQUE1')), d); // anciens codes
  assert.deepEqual(t.decodeShare(`Rejoins-moi ! ${t.encodeShare(d)}\n`), d);
  for (const bad of ['', 'ORION1.xxxx', t.encodeShare({ server: { address: 'a b' } })]) assert.throws(() => t.decodeShare(bad), /pas valide/);
});

test('mise à jour : version, empreinte, origine', async () => {
  const body = Buffer.from('nouvel exe'), sha256 = crypto.createHash('sha256').update(body).digest('hex');
  const feed = 'https://maj.test/p/latest.json';
  const f = json => async u => (u === feed ? { ok: true, json: async () => json } : new Response(body));
  const j = { version: '1.10.0', file: 'P.exe', sha256 };
  assert.equal(await t.checkUpdate(feed, '1.10.0', f(j)), null);
  const u = await t.checkUpdate(feed, '1.9.0', f(j)); assert.equal(u.url, 'https://maj.test/p/P.exe');
  await assert.rejects(t.checkUpdate(feed, '1.0.0', f({ ...j, file: 'https://autre.test/x.exe' })), /inattendue/);
  const d = tmp(), exe = path.join(d, 'P.exe'); fs.writeFileSync(exe, 'vieux');
  await assert.rejects(t.downloadUpdate({ ...u, sha256: 'a'.repeat(64) }, exe + '.new', f(j)), /abîmée/);
  assert.ok(!fs.existsSync(exe + '.new'));
  await t.downloadUpdate(u, exe + '.new', f(j));
  assert.equal(fs.readFileSync(exe + '.new', 'utf8'), 'nouvel exe');
});

test('discord : poignée de main puis activité', async () => {
  const sock = process.platform === 'win32' ? `\\\\?\\pipe\\orion-test-${process.pid}` : path.join(tmp(), 's'), got = [];
  const srv = net.createServer(c => c.on('data', b => { got.push(JSON.parse(b.subarray(8))); c.write('ok'); }));
  await new Promise(r => srv.listen(sock, r));
  const d = new t.Discord(() => sock);
  assert.equal(await d.show('123', { details: 'RP', state: 'Tony', start: 1 }), true);
  await new Promise(r => setTimeout(r, 80));
  assert.equal(got[0].client_id, '123'); assert.equal(got[1].args.activity.details, 'RP');
  d.clear(); srv.close();
  assert.equal(await new t.Discord(() => sock + 'non').show('1', {}), false);
});

test('mise à jour : un exe en cours d\'exécution est remplacé après sa fermeture', { skip: process.platform !== 'win32' }, async () => {
  const d = tmp(), exe = path.join(d, 'Orion é (1).exe'), ping = path.join(process.env.SystemRoot, 'System32', 'ping.exe');
  fs.copyFileSync(ping, exe);
  fs.writeFileSync(exe + '.nouveau', Buffer.concat([fs.readFileSync(ping), Buffer.from('NOUVEAU')]));
  const size = fs.statSync(exe + '.nouveau').size, wait = ms => new Promise(r => setTimeout(r, ms));
  require('child_process').spawn(exe, ['-n', '6', '127.0.0.1'], { stdio: 'ignore' });
  t.swapWhenClosed(exe, exe + '.nouveau', false);
  await wait(2000); assert.notEqual(fs.statSync(exe).size, size, 'encore verrouillé');
  for (let i = 0; i < 40 && fs.existsSync(exe + '.nouveau'); i++) await wait(500);
  const log = path.join(os.tmpdir(), 'orion-maj.log');
  assert.equal(fs.statSync(exe).size, size, fs.existsSync(log) ? fs.readFileSync(log, 'utf16le') : 'assistant jamais démarré');
});

test('mise à jour : un dossier protégé donne un message clair', async () => {
  const body = (async function* () { for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 20)); yield Buffer.alloc(10); } })();
  const dest = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'orion-')), 'absent', 'Orion.exe');
  await assert.rejects(t.downloadUpdate({ url: 'x', sha256: '0' }, dest, async () => ({ ok: true, body })), /ne peut pas écrire/);
});

test('temps de jeu : la veille du PC ne compte pas', () => {
  assert.equal(t.playedSeconds(0, 15000), 15);
  assert.equal(t.playedSeconds(0, 8 * 3600000), 0);
  assert.equal(t.playedSeconds(5000, 0), 0);
});
