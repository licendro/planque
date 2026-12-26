// La liste publique des serveurs FiveM : téléchargée en une fois, gardée quelques minutes, filtrée ici.
const URL_LIST = 'https://frontend.cfx-services.net/api/servers/streamRedir/';
const KEEP_MS = 4 * 60000;
const TYPES = {
  rp: /\brp\b|role ?play|esx|qb-?core|qbox|vrp/i,
  pvp: /\bpvp\b|gun ?game|death ?match|gang ?war|\bffa\b|red ?zone/i,
  course: /drift|\brac(e|ing)\b|course|stunt/i,
  libre: /free ?roam|sandbox|fun ?server/i
};
const stripColors = s => s.replace(/\^[0-9]/g, '').replace(/\s+/g, ' ').trim();

function fields(b, on) {
  let i = 0;
  const varint = () => { let r = 0, m = 1, c; do { c = b[i++]; r += (c & 127) * m; m *= 128; } while (c & 128); return r; };
  while (i < b.length) {
    const tag = varint(), kind = tag & 7, id = Math.floor(tag / 8);
    if (kind === 0) on(id, varint());
    else if (kind === 2) { const n = varint(); on(id, b.subarray(i, i + n)); i += n; } else if (kind === 5) i += 4; else if (kind === 1) i += 8; else return;
  }
}
const WANTED = new Set(['sv_projectName', 'sv_projectDesc', 'locale', 'tags', 'icon_url', 'sv_enforceGameBuild', 'gamename']);
function parseServer(b) {
  const s = { code: '', players: 0, max: 0, host: '', mode: '', vars: {} };
  fields(b, (id, v) => {
    if (id === 1) s.code = String(v);
    if (id !== 2) return;
    fields(v, (k, x) => {
      if (k === 1) s.max = x; else if (k === 2) s.players = x; else if (k === 4) s.host = String(x); else if (k === 5) s.mode = String(x);
      else if (k === 12) { let key = '', val = ''; fields(x, (n, y) => { if (n === 1) key = String(y); else if (n === 2) val = y; }); if (WANTED.has(key)) s.vars[key] = String(val); }
    });
  });
  if (!/^[a-z0-9]{4,12}$/i.test(s.code) || (s.vars.gamename && s.vars.gamename !== 'gta5')) return null;
  const name = stripColors(s.vars.sv_projectName || s.host).slice(0, 80), desc = stripColors(s.vars.sv_projectDesc || '').slice(0, 160), tags = (s.vars.tags || '').slice(0, 200);
  const all = `${name} ${tags} ${s.mode} ${desc}`;
  return {
    address: `cfx.re/join/${s.code.toLowerCase()}`, name: name || s.code, desc, players: s.players, max: s.max, lang: (s.vars.locale || '').slice(0, 2).toLowerCase(),
    types: Object.keys(TYPES).filter(t => TYPES[t].test(all)), icon: s.vars.icon_url || null, find: plain(all)
  };
}
const plain = s => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

async function parseList(b) {
  const out = [];
  let n = 0;
  for (let o = 0; o + 4 <= b.length;) {
    const size = b.readUInt32LE(o); o += 4;
    if (!size || o + size > b.length) break;
    try { const s = parseServer(b.subarray(o, o + size)); if (s) out.push(s); } catch { /* serveur illisible */ }
    o += size;
    // On rend la main souvent : la fenêtre reste fluide.
    if (++n % 1500 === 0) await new Promise(r => setImmediate(r));
  }
  return out.sort((x, y) => y.players - x.players);
}

let kept = null, loading = null;
async function load(fetchImpl = fetch) {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.list;
  loading ??= (async () => {
    const r = await fetchImpl(URL_LIST, { signal: AbortSignal.timeout(45000) }).catch(() => null);
    if (!r?.ok) throw new Error('La liste des serveurs FiveM ne répond pas. Réessaie dans un moment.');
    const list = await parseList(Buffer.from(await r.arrayBuffer()));
    if (!list.length) throw new Error('La liste des serveurs FiveM est illisible. Elle a peut-être changé de format.');
    kept = { at: Date.now(), list };
    return list;
  })().finally(() => { loading = null; });
  return loading;
}
const forget = () => { kept = null; };

function filter(list, { q = '', lang = '', type = '', size = '', room = false } = {}, limit = 60) {
  const words = plain(String(q)).split(/\s+/).filter(Boolean), [low, high] = { petit: [1, 49], moyen: [50, 199], grand: [200, Infinity] }[size] || [0, Infinity];
  const found = list.filter(s => s.players >= low && s.players <= high && (!lang || s.lang === lang) && (!type || s.types.includes(type)) && (!room || (s.players > 0 && s.players < s.max)) && words.every(w => s.find.includes(w)));
  return { total: found.length, list: found.slice(0, limit).map(({ find, ...s }) => s) };
}
module.exports = { load, forget, filter, parseList, TYPES };
