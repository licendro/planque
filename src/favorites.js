// Cherche les serveurs favoris de FiveM sur ce PC.
// FiveM ne documente pas où il les range : on regarde les anciens fichiers JSON, puis la mémoire
// de son menu (une base LevelDB, comme celle de Chrome). Lecture seule, et le joueur choisit quoi garder.
const fs = require('fs');
const path = require('path');
const { parseAddress } = require('./core');

function varint(b, p) {
  let r = 0, m = 1, c;
  do { if (p.i >= b.length) throw new RangeError('fin'); c = b[p.i++]; r += (c & 127) * m; m *= 128; } while (c & 128);
  return r;
}
const bytes = (b, p) => { const n = varint(b, p); if (p.i + n > b.length) throw new RangeError('fin'); p.i += n; return b.subarray(p.i - n, p.i); };

function unsnappy(b) {
  const p = { i: 0 }, out = Buffer.alloc(Math.min(varint(b, p), 64e6));
  let o = 0;
  while (p.i < b.length) {
    const tag = b[p.i++], kind = tag & 3;
    if (!kind) {
      let n = tag >> 2;
      if (n > 59) { const w = n - 59; n = b.readUIntLE(p.i, w); p.i += w; }
      b.copy(out, o, p.i, p.i + n + 1); p.i += n + 1; o += n + 1;
      continue;
    }
    let n, back;
    if (kind === 1) { n = ((tag >> 2) & 7) + 4; back = ((tag >> 5) << 8) | b[p.i++]; } else {
      n = (tag >> 2) + 1; const w = kind === 2 ? 2 : 4; back = b.readUIntLE(p.i, w); p.i += w;
    }
    if (!back || back > o) throw new Error('snappy');
    while (n--) { out[o] = out[o - back]; o++; }
  }
  return out;
}

// Appelle add(clé, numéro, valeur ou null) pour chaque entrée d'un fichier .ldb
function readTable(b, add) {
  const block = (offset, size) => { const d = b.subarray(offset, offset + size); return b[offset + size] === 1 ? unsnappy(d) : d; };
  const entries = (d, fn) => {
    const end = d.length - 4 - 4 * d.readUInt32LE(d.length - 4), p = { i: 0 };
    let key = Buffer.alloc(0);
    while (p.i < end) {
      const shared = varint(d, p), own = varint(d, p), size = varint(d, p);
      key = Buffer.concat([key.subarray(0, shared), d.subarray(p.i, p.i + own)]); p.i += own;
      fn(key, d.subarray(p.i, p.i + size)); p.i += size;
    }
  };
  const p = { i: b.length - 48 };
  varint(b, p); varint(b, p);
  const at = varint(b, p), size = varint(b, p);
  entries(block(at, size), (_k, v) => {
    const h = { i: 0 };
    entries(block(varint(v, h), varint(v, h)), (k, value) => {
      const tail = k.readBigUInt64LE(k.length - 8);
      add(k.subarray(0, -8), Number(tail >> 8n), (tail & 255n) === 1n ? value : null);
    });
  });
}
// Même chose pour un journal .log, où attendent les écritures récentes
function readLog(b, add) {
  let parts = [];
  for (let page = 0; page < b.length; page += 32768) {
    for (let i = page; i + 7 <= Math.min(page + 32768, b.length);) {
      const n = b.readUInt16LE(i + 4), type = b[i + 6];
      if (!type) break;
      if (type === 1 || type === 2) parts = [];
      parts.push(b.subarray(i + 7, i + 7 + n)); i += 7 + n;
      if (type !== 1 && type !== 4) continue;
      const d = Buffer.concat(parts), p = { i: 12 };
      if (d.length < 12) continue;
      let seq = Number(d.readBigUInt64LE(0));
      while (p.i < d.length) { const put = d[p.i++], key = bytes(d, p); add(key, seq++, put ? bytes(d, p) : null); }
    }
  }
}

function readLevelDb(dir) {
  const best = new Map();
  const add = (key, seq, value) => { const k = key.toString('latin1'), old = best.get(k); if (!old || seq >= old.seq) best.set(k, { seq, value: value && Buffer.from(value) }); };
  for (const f of fs.readdirSync(dir)) {
    const read = /\.(ldb|sst)$/i.test(f) ? readTable : /\.log$/i.test(f) ? readLog : null;
    if (read) try { read(fs.readFileSync(path.join(dir, f)), add); } catch { /* fichier coupé : on garde ce qui a été lu */ }
  }
  // Chrome marque chaque texte d'un octet : 0 pour UTF-16, 1 pour Latin-1.
  const text = v => (v[0] === 0 ? v.subarray(1).toString('utf16le') : v.subarray(v[0] === 1 ? 1 : 0).toString('latin1'));
  return [...best].filter(([, e]) => e.value).map(([k, e]) => [k, text(e.value)]);
}

// Toute adresse de serveur trouvée dans une valeur JSON, avec son nom s'il est à côté
const WORDS = /^(servers?|favou?rites?|address|hostname|history|default|version|updated|players|connect|endpoint|premium|private|undefined)$/i;
function collect(v, out, name = '') {
  if (typeof v === 'string') {
    if (WORDS.test(v)) return;
    const a = parseAddress(v);
    if (a) out.set(a.type === 'cfx' ? `cfx.re/join/${a.target}` : a.target, name);
  } else if (Array.isArray(v)) v.forEach(x => collect(x, out, name));
  else if (v && typeof v === 'object') {
    const label = [v.hostname, v.name, v.title].find(x => typeof x === 'string') || name;
    const direct = [v.address, v.endpoint, v.addr, v.id, v.joinId].filter(x => typeof x === 'string');
    if (direct.length) direct.slice(0, 1).forEach(x => collect(x, out, label));
    else for (const [k, x] of Object.entries(v)) { collect(k, out, label); if (x && typeof x === 'object') collect(x, out, label); }
  }
}

function findFavorites(root, appData = process.env.APPDATA) {
  const out = new Map(), app = path.join(root, 'FiveM.app');
  const json = text => { try { collect(JSON.parse(text), out); } catch { /* pas du JSON */ } };
  for (const dir of [app, path.join(app, 'data'), appData && path.join(appData, 'CitizenFX')].filter(Boolean)) {
    for (const f of ['favorites.json', 'favourites.json']) if (fs.existsSync(path.join(dir, f))) json(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  const visit = (dir, depth) => {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (path.basename(dir) === 'leveldb') { for (const [k, v] of readLevelDb(dir)) if (/favou?rite/i.test(k)) json(v); return; }
    if (depth) for (const e of list) if (e.isDirectory()) visit(path.join(dir, e.name), depth - 1);
  };
  visit(path.join(app, 'data', 'nui-storage'), 5);
  return [...out].map(([address, name]) => ({ address, name: name.replace(/\^[0-9]/g, '').trim() }));
}

module.exports = { findFavorites, readLevelDb };
