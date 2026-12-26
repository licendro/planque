const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const x = require('../src/explore'), fav = require('../src/favorites');

const varint = n => { const o = []; do { o.push((n & 127) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n); return Buffer.from(o); };
const str = (id, v) => { const b = Buffer.from(v); return Buffer.concat([varint(id * 8 + 2), varint(b.length), b]); };
const num = (id, v) => Buffer.concat([varint(id * 8), varint(v)]);
function server(code, players, max, vars) {
  const data = Buffer.concat([num(1, max), num(2, players), str(4, 'hôte'), ...Object.entries(vars).map(([k, v]) => str(12, Buffer.concat([str(1, k), str(2, v)])))]);
  const b = Buffer.concat([str(1, code), str(2, data)]), size = Buffer.alloc(4);
  size.writeUInt32LE(b.length);
  return Buffer.concat([size, b]);
}

test('liste publique : lue, triée, filtrée', async () => {
  const list = await x.parseList(Buffer.concat([
    server('abc123', 30, 64, { sv_projectName: '^1Été ^2RP', locale: 'fr-FR', tags: 'roleplay' }),
    server('def456', 300, 300, { sv_projectName: 'Drift City', locale: 'en-US' }),
    server('red111', 90, 100, { gamename: 'rdr3' }), Buffer.from([9, 0, 0, 0, 1])
  ]));
  assert.deepEqual(list.map(s => s.name), ['Drift City', 'Été RP']);
  const names = f => x.filter(list, f).list.map(s => s.name);
  assert.deepEqual(names({ q: 'ete' }), ['Été RP']); assert.deepEqual(names({ lang: 'fr' }), ['Été RP']); assert.deepEqual(names({ type: 'course' }), ['Drift City']);
  assert.deepEqual(names({ room: true }), ['Été RP']); assert.deepEqual(names({ size: 'grand' }), ['Drift City']);
  assert.equal(x.filter(list, {}, 1).total, 2); assert.equal(x.filter(list).list[0].find, undefined);
});

test('liste publique : une panne donne un message clair', async () => {
  x.forget();
  await assert.rejects(x.load(async () => ({ ok: false })), /ne répond pas/);
  await assert.rejects(x.load(async () => ({ ok: true, arrayBuffer: async () => Buffer.from('<html>') })), /illisible/);
});

test('favoris FiveM : fichier JSON et mémoire du menu', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orion-')), db = path.join(root, 'FiveM.app/data/nui-storage/Local Storage/leveldb');
  fs.mkdirSync(db, { recursive: true });
  assert.deepEqual(fav.findFavorites(root, null), []);
  const put = (k, v) => Buffer.concat([Buffer.from([1]), varint(k.length), Buffer.from(k), varint(v.length + 1), Buffer.from([1]), Buffer.from(v, 'latin1')]);
  const batch = Buffer.concat([Buffer.alloc(12), put('_https://nui-game-internal\0\x01favoriteServers', '["abc123","servers"]'), put('autre', '["zzz999"]')]), head = Buffer.alloc(7);
  head.writeUInt16LE(batch.length, 4); head[6] = 1;
  fs.writeFileSync(path.join(db, '000003.log'), Buffer.concat([head, batch]));
  fs.writeFileSync(path.join(db, '000005.ldb'), 'abîmé');
  fs.writeFileSync(path.join(root, 'FiveM.app/favorites.json'), '[{"hostname":"^1Mon RP","address":"1.2.3.4:30120"}]');
  assert.deepEqual(fav.findFavorites(root, null), [{ address: '1.2.3.4:30120', name: 'Mon RP' }, { address: 'cfx.re/join/abc123', name: '' }]);
});
