// Toute la logique fichiers/réseau, sans dépendance à Electron (testable seule).
const fs = require('fs');
const path = require('path');

const GRAPHICS_DLLS = ['d3d8.dll', 'd3d9.dll', 'd3d10.dll', 'd3d10_1.dll', 'd3d11.dll', 'dxgi.dll'];
const MOD_EXT = { '.rpf': 'mods', '.asi': 'plugins' };
const PACKS = 'Orion-packs';
const PARKING = 'Orion-reserve'; // à côté de FiveM.app : même disque, donc déplacements instantanés

const exists = p => fs.existsSync(p);
const listFiles = dir => exists(dir)
  ? fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name)
  : [];
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/* ---------- Dossier FiveM ---------- */

// Accepte le dossier qui contient FiveM.exe, ou FiveM.app lui-même.
function resolveRoot(dir) {
  if (!dir) return null;
  for (const d of [dir, path.dirname(dir)]) {
    if (exists(path.join(d, 'FiveM.exe')) && exists(path.join(d, 'FiveM.app'))) return d;
  }
  return null;
}

function detectRoot(env = process.env) {
  return resolveRoot(env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'FiveM'));
}

const activeDir = (root, kind) => path.join(root, 'FiveM.app', kind);
const parkedDir = (root, kind) => path.join(root, PARKING, kind);
// Orion s'appelait Planque : les mods désactivés suivent le nouveau nom.
function adoptOldParking(root) {
  const old = path.join(root, 'Planque-reserve'), now = path.join(root, PARKING);
  if (exists(old) && !exists(now)) fs.renameSync(old, now);
}

// Les fichiers posés par un pack graphique appartiennent au pack : ils ne comptent pas comme installés à la main.
function ownedByPack(root) {
  try { return new Set(JSON.parse(fs.readFileSync(path.join(root, PACKS, 'actif.json'), 'utf8')).files.map(f => f.to.toLowerCase())); } catch { return new Set(); }
}

/* ---------- DLL graphiques ---------- */

// Lit nom de produit + version dans les ressources de la DLL, comme FiveM le fait.
const known = new Map();
function inspectDll(file) {
  const s = fs.statSync(file), key = `${file}|${s.size}|${s.mtimeMs}`;
  if (!known.has(key)) { if (known.size > 200) known.clear(); known.set(key, readDll(file)); }
  return known.get(key);
}
function readDll(file) {
  const buf = fs.readFileSync(file);
  const u16 = s => Buffer.from(s, 'utf16le');
  const key = buf.indexOf(u16('ProductName'));
  const near = key < 0 ? '' : buf.subarray(key, key + 120).toString('utf16le');
  const product = near.includes('ReShade') ? 'ReShade' : near.includes('ENBSeries') ? 'ENBSeries' : 'Autre';
  const sig = buf.indexOf(Buffer.from([0xbd, 0x04, 0xef, 0xfe]));
  let version = null, build = 0;
  if (sig >= 0 && sig + 24 <= buf.length) {
    const ms = buf.readUInt32LE(sig + 16), ls = buf.readUInt32LE(sig + 20);
    version = [ms >>> 16, ms & 0xffff, ls >>> 16];
    build = ls & 0xffff;
  }
  return { product, version, build, from2019: buf.includes(u16('2019, Boris')) };
}

// Mêmes refus que FiveM : ENB avant la 0.3.8.7, et les versions de 2019.
function enbBlocked({ version, build, from2019 }) {
  if (!version || from2019) return true;
  const [a, b, c] = version;
  return !a && (b < 3 || (b === 3 && (c < 8 || (c === 8 && build < 7))));
}

/* ---------- INI ---------- */

function readIni(file, encoding) {
  const buf = fs.readFileSync(file);
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: buf.toString('utf16le'), encoding: 'utf16le' };
  return { text: buf.toString(encoding), encoding };
}

function getIni(text, section, key) {
  let current = '';
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const s = line.match(/^\s*\[(.+?)\]\s*$/);
    if (s) { current = s[1]; continue; }
    const eq = line.indexOf('=');
    if (eq > 0 && same(current, section) && same(line.slice(0, eq).trim(), key)) return line.slice(eq + 1).trim();
  }
  return null;
}

function setIni(text, section, key, value) {
  const eol = text.includes('\r\n') || !text.includes('\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const head = lines.findIndex(l => {
    const m = l.replace(/^\uFEFF/, '').match(/^\s*\[(.+?)\]\s*$/);
    return m && same(m[1], section);
  });
  const entry = `${key}=${value}`;
  if (head < 0) {
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    return [...lines, `[${section}]`, entry, ''].join(eol);
  }
  for (let i = head + 1; i < lines.length && !/^\s*\[/.test(lines[i]); i++) {
    const eq = lines[i].indexOf('=');
    if (eq > 0 && same(lines[i].slice(0, eq).trim(), key)) {
      lines[i] = entry;
      return lines.join(eol);
    }
  }
  lines.splice(head + 1, 0, entry);
  return lines.join(eol);
}

// Garde une copie de l'original la première fois, puis écrit d'un seul coup.
function safeWrite(file, text, encoding) {
  if (exists(file) && !exists(file + '.orion-original') && !exists(file + '.planque-original')) fs.copyFileSync(file, file + '.orion-original');
  const tmp = file + '.orion-tmp';
  fs.writeFileSync(tmp, text, encoding);
  fs.renameSync(tmp, file);
}

/* ---------- ReShade ---------- */

// FiveM bloque ReShade 5+ sans cette ligne exacte dans CitizenFX.ini (ReShadeFixups.cpp).
function hashString(str) {
  let h = 0;
  for (const c of Buffer.from(str, 'latin1')) {
    h = (h + (c >= 65 && c <= 90 ? c + 32 : c > 127 ? c - 256 : c)) >>> 0;
    h = (h + (h << 10)) >>> 0;
    h = (h ^ (h >>> 6)) >>> 0;
  }
  h = (h + (h << 3)) >>> 0;
  h = (h ^ (h >>> 11)) >>> 0;
  return (h + (h << 15)) >>> 0;
}

const reshadeAck = (computer = process.env.COMPUTERNAME || 'a') =>
  `ID:${hashString(computer).toString(16).padStart(8, '0')} acknowledged that ReShade 5.x has a bug that will lead to game crashes`;

const citizenIni = root => path.join(root, 'FiveM.app', 'CitizenFX.ini');

function reshadeState(root) {
  const plugins = activeDir(root, 'plugins');
  const dlls = [], enb = [], owned = ownedByPack(root);
  for (const [dir, active] of [[plugins, true], [parkedDir(root, 'plugins'), false]]) {
    for (const name of listFiles(dir)) {
      if (!GRAPHICS_DLLS.includes(name.toLowerCase()) || (active && owned.has(`plugins/${name.toLowerCase()}`))) continue;
      const info = inspectDll(path.join(dir, name));
      if (info.product === 'ReShade') dlls.push({ name, active, version: info.version });
      if (info.product === 'ENBSeries') enb.push({ name, active, version: info.version?.join('.') || '', blocked: enbBlocked(info) });
    }
  }
  const version = dlls[0]?.version || null;
  const ini = citizenIni(root);
  const acked = exists(ini) && getIni(readIni(ini, 'latin1').text, 'Addons', 'ReShade5') === reshadeAck();
  return {
    installed: dlls.length > 0,
    active: dlls.some(d => d.active),
    dlls, enb, acked,
    version: version && version.join('.'),
    crashyVersion: !!version && version[0] === 5 && version[1] === 9 && version[2] === 0,
    needsAck: !!version && version[0] >= 5 && !acked,
    hasIni: exists(path.join(plugins, 'ReShade.ini')),
    presets: listPresets(plugins).filter(p => !owned.has(`plugins/${p.toLowerCase()}`))
  };
}

function listPresets(plugins) {
  const out = [];
  const scan = (dir, prefix) => {
    for (const name of listFiles(dir)) {
      if (!/\.(ini|txt)$/i.test(name) || /^reshade\.ini$/i.test(name)) continue;
      // Un preset ReShade liste toujours ses techniques.
      if (/^\s*Techniques\s*=/m.test(fs.readFileSync(path.join(dir, name), 'utf8'))) out.push(prefix + name);
    }
  };
  scan(plugins, '');
  if (exists(plugins)) {
    for (const e of fs.readdirSync(plugins, { withFileTypes: true })) {
      if (e.isDirectory() && !/^reshade-shaders$/i.test(e.name)) scan(path.join(plugins, e.name), e.name + '/');
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

function acknowledgeReshade(root) {
  const file = citizenIni(root);
  const { text, encoding } = exists(file) ? readIni(file, 'latin1') : { text: '', encoding: 'latin1' };
  safeWrite(file, setIni(text, 'Addons', 'ReShade5', reshadeAck()), encoding);
}

function setPreset(root, preset) {
  const plugins = activeDir(root, 'plugins');
  const ini = path.join(plugins, 'ReShade.ini');
  if (!exists(ini)) throw new Error('ReShade.ini est introuvable dans le dossier plugins. Lance le jeu une fois avec ReShade pour le créer.');
  if (!listPresets(plugins).includes(preset)) throw new Error(`Le preset « ${preset} » n'existe plus dans le dossier plugins.`);
  const { text, encoding } = readIni(ini, 'utf8');
  safeWrite(ini, setIni(text, 'GENERAL', 'PresetPath', path.join(plugins, ...preset.split('/'))), encoding);
}

// ReShade et ENB veulent souvent tous les deux d3d11.dll. ReShade marche aussi en dxgi.dll, ENB non.
function separateReshade(root) {
  const plugins = activeDir(root, 'plugins');
  for (const dir of [plugins, parkedDir(root, 'plugins')]) {
    const file = path.join(dir, 'd3d11.dll'), to = path.join(dir, 'dxgi.dll');
    if (exists(file) && !exists(to) && inspectDll(file).product === 'ReShade') fs.renameSync(file, to);
  }
}

// ReShade enregistre alors chaque capture en double, sans et avec les effets.
function enableBeforeShot(root) {
  const ini = path.join(activeDir(root, 'plugins'), 'ReShade.ini');
  if (!exists(ini)) throw new Error('ReShade.ini est introuvable. Lance le jeu une fois avec ReShade pour le créer.');
  const { text, encoding } = readIni(ini, 'utf8');
  safeWrite(ini, setIni(text, 'SCREENSHOT', 'SaveBeforeShot', '1'), encoding);
}

/* ---------- Mods ---------- */

function listMods(root) {
  const seen = new Map(), owned = ownedByPack(root);
  for (const [ext, kind] of Object.entries(MOD_EXT)) {
    for (const [dir, active] of [[activeDir(root, kind), true], [parkedDir(root, kind), false]]) {
      for (const name of listFiles(dir)) {
        if (path.extname(name).toLowerCase() !== ext) continue;
        const id = `${kind}/${name}`;
        if (active && owned.has(id.toLowerCase())) continue;
        if (seen.has(id.toLowerCase())) continue; // la version active gagne
        seen.set(id.toLowerCase(), { id, name, kind, active, size: fs.statSync(path.join(dir, name)).size });
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function moveFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  // Ne jamais écraser : un homonyme déjà présent est renommé.
  if (exists(to)) fs.renameSync(to, `${to}.ancien-${Date.now()}`);
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}

// Met les fichiers dans l'état voulu. Si un déplacement échoue, tout est remis comme avant.
function applyConfig(root, config) {
  const wanted = new Set((config.mods || []).map(m => m.toLowerCase()));
  const moves = [];
  const plan = (kind, name, active, want) => {
    if (active === want) return;
    const a = path.join(activeDir(root, kind), name), p = path.join(parkedDir(root, kind), name);
    moves.push(want ? [p, a] : [a, p]);
  };
  const mods = listMods(root);
  for (const m of mods) plan(m.kind, m.name, m.active, wanted.has(m.id.toLowerCase()));

  const rs = reshadeState(root);
  const missing = (config.mods || []).filter(id => !mods.some(m => same(m.id, id)));
  if (config.reshade && !rs.installed) throw new Error('Cette config utilise ReShade, mais aucune DLL ReShade n\'est présente dans le dossier plugins de FiveM.');
  const activeNames = new Set(rs.dlls.filter(d => d.active).map(d => d.name.toLowerCase()));
  for (const d of rs.dlls) {
    if (config.reshade && !d.active && activeNames.has(d.name.toLowerCase())) continue;
    plan('plugins', d.name, d.active, !!config.reshade);
  }

  const enbNames = new Set(rs.enb.filter(d => d.active).map(d => d.name.toLowerCase()));
  for (const d of rs.enb) {
    const want = config.enb !== false;
    if (want && !d.active && enbNames.has(d.name.toLowerCase())) continue;
    plan('plugins', d.name, d.active, want);
  }

  const done = [];
  try {
    for (const [from, to] of moves) { moveFile(from, to); done.push([from, to]); }
    if (config.reshade && config.preset) setPreset(root, config.preset);
  } catch (e) {
    for (const [from, to] of done.reverse()) moveFile(to, from);
    if (e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES') {
      throw new Error(`Windows bloque un fichier (${path.basename(e.path || '')}). Ferme FiveM puis réessaie. Rien n'a été modifié.`);
    }
    throw e;
  }
  return { moved: moves.length, missing };
}

function importMods(root, files) {
  const added = [], refused = [];
  for (const file of files) {
    const kind = MOD_EXT[path.extname(file).toLowerCase()];
    const name = path.basename(file);
    if (!kind || !exists(file) || !fs.statSync(file).isFile()) { refused.push({ name, reason: 'format' }); continue; }
    if (listMods(root).some(m => same(m.id, `${kind}/${name}`))) { refused.push({ name, reason: 'doublon' }); continue; }
    const to = path.join(parkedDir(root, kind), name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(file, to);
    added.push(`${kind}/${name}`);
  }
  return { added, refused };
}

function modPath(root, id) {
  const mod = listMods(root).find(m => m.id === id);
  if (!mod) throw new Error('Ce mod n\'est plus sur le disque.');
  return path.join(mod.active ? activeDir(root, mod.kind) : parkedDir(root, mod.kind), mod.name);
}

/* ---------- Pseudo ---------- */

const cleanName = name => String(name || '').replace(/["\\;\r\n\t]/g, '').trim().slice(0, 48);

function setNickname(name, appData = process.env.APPDATA) {
  const nick = cleanName(name);
  if (!nick || !appData) return;
  const file = path.join(appData, 'CitizenFX', 'fivem.cfg');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = exists(file) ? fs.readFileSync(file, 'utf8') : '';
  const lines = text.split(/\r?\n/).filter(l => !/^\s*seta?\s+"?cl_nickname"?\s/i.test(l));
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  safeWrite(file, [...lines, `seta "cl_nickname" "${nick}"`, ''].join('\n'), 'utf8');
}

/* ---------- Adresses et statut ---------- */

// Renvoie { type: 'cfx' | 'direct', target } ou null.
function parseAddress(input) {
  let s = String(input || '').trim().replace(/^connect\s+/i, '').replace(/^"|"$/g, '');
  s = s.replace(/^fivem:\/\/connect\//i, '').replace(/^https?:\/\//i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  const cfx = s.match(/^(?:www\.)?cfx\.re\/join\/([a-z0-9]{4,12})$/i) || s.match(/^([a-z0-9]{6,10})$/i);
  if (cfx) return { type: 'cfx', target: cfx[1].toLowerCase() };
  const direct = s.match(/^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?$/i);
  if (direct && (direct[1].includes('.') || same(direct[1], 'localhost'))) {
    const port = Number(direct[2] || 30120);
    if (port > 0 && port < 65536) return { type: 'direct', target: `${direct[1]}:${port}` };
  }
  return null;
}

function connectUrl(address) {
  const a = parseAddress(address);
  if (!a) throw new Error('L\'adresse du serveur n\'est pas valide.');
  return `fivem://connect/${a.type === 'cfx' ? 'cfx.re/join/' : ''}${a.target}`;
}

// Le logo du serveur est un petit PNG. Tout le reste est ignoré.
const logoOf = b64 => (typeof b64 === 'string' && b64.length < 300000 && /^iVBORw0KGgo[A-Za-z0-9+/=]*$/.test(b64) ? `data:image/png;base64,${b64}` : null);

const stripColors = s => String(s || '').replace(/\^[0-9]/g, '').trim();

// Images officielles des serveurs, hébergées par FiveM. Aucune autre adresse n'est chargée.
const cfxImage = url => (/^https:\/\/cfx-server-metadata\.cfx-services\.net\/images\/[\w-]{1,80}$/.test(url || '') ? url : null);
const discordLink = v => {
  const m = String(v || '').match(/^(?:https?:\/\/)?(?:www\.)?(discord\.gg\/|discord(?:app)?\.com\/invite\/)([\w-]{2,60})\/?$/i);
  return m ? `https://${m[1].toLowerCase()}${m[2]}` : null;
};
// FiveM remplace souvent tous les noms par « Player » : dans ce cas, on considère la liste comme masquée.
const realNames = list => {
  const names = (Array.isArray(list) ? list : []).map(p => String(p?.name || '')).filter(Boolean);
  return names.every(n => n === 'Player') ? [] : names;
};

// Une place est libre si le serveur répond et n'est pas plein.
const hasRoom = st => !!st?.online && (!st.max || st.players < st.max);

async function serverStatus(address, fetchImpl = fetch) {
  const a = parseAddress(address);
  if (!a) return { online: false };
  const get = async url => {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(7000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r;
  };
  const json = async url => (await get(url)).json();
  const fromServer = async base => {
    const started = Date.now();
    const d = await json(`${base}/dynamic.json`);
    const ping = Date.now() - started;
    const info = await json(`${base}/info.json`).catch(() => ({})), vars = info.vars || {};
    const list = await json(`${base}/players.json`).catch(() => []);
    return { d: { ...d, players: list, resources: info.resources }, vars, ping, icon: logoOf(info.icon) };
  };
  const fromList = async () => {
    const d = (await json(`https://frontend.cfx-services.net/api/servers/single/${a.target}`)).Data;
    return { d, vars: d.vars || {}, ping: null };
  };
  // Même méthode que FiveM : cfx.re donne l'adresse réelle du serveur dans un en-tête.
  const fromJoin = async () => {
    const url = (await get(`https://cfx.re/join/${a.target}`)).headers.get('x-citizenfx-url');
    if (!/^https?:\/\//i.test(url || '')) throw new Error('adresse masquée');
    return { ...(await fromServer(url.replace(/\/+$/, ''))), ping: null };
  };
  try {
    const { d, vars, ping, icon = null } = a.type === 'cfx' ? await fromList().catch(fromJoin) : await fromServer(`http://${a.target}`);
    return {
      online: true,
      name: stripColors(vars.sv_projectName || d.hostname),
      players: Number(d.clients) || 0,
      max: Number(d.sv_maxclients || vars.sv_maxClients) || 0,
      pure: Number(vars.sv_pureLevel) || 0,
      ping, icon: cfxImage(vars.icon_url) || icon, banner: cfxImage(vars.banner_detail), discord: discordLink(vars.discord_link),
      names: realNames(d.players),
      build: /^\d{3,6}$/.test(vars.sv_enforceGameBuild || '') ? vars.sv_enforceGameBuild : null, lang: String(vars.locale || '').slice(0, 5),
      resources: (Array.isArray(d.resources) ? d.resources : []).filter(x => typeof x === 'string').slice(0, 3000)
    };
  } catch {
    // Beaucoup de serveurs masquent leur statut : ça ne veut pas dire qu'ils sont éteints.
    return { online: false };
  }
}

/* ---------- Cache ---------- */

const CACHE_DIRS = ['cache', 'server-cache', 'server-cache-priv'];
const cachePaths = root => CACHE_DIRS.map(d => path.join(root, 'FiveM.app', 'data', d)).filter(exists);

async function cacheSize(root) {
  let total = 0;
  const walk = async dir => {
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) total += (await fs.promises.stat(p).catch(() => ({ size: 0 }))).size;
    }
  };
  for (const p of cachePaths(root)) await walk(p);
  return total;
}

async function clearCache(root) {
  for (const p of cachePaths(root)) await fs.promises.rm(p, { recursive: true, force: true });
}

module.exports = {
  PACKS, GRAPHICS_DLLS, enbBlocked, separateReshade,
  PARKING, adoptOldParking, resolveRoot, detectRoot, activeDir, parkedDir, inspectDll, getIni, setIni, hashString, reshadeAck,
  reshadeState, acknowledgeReshade, setPreset, enableBeforeShot, listMods, applyConfig, importMods, modPath, cleanName,
  safeWrite, setNickname, parseAddress, connectUrl, serverStatus, hasRoom, cacheSize, clearCache, citizenIni
};
