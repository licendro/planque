// Packs graphiques : ENB, ReShade, textures et fichiers citizen, posés d'un bloc et retirés sans trace.
//
// FiveM\Orion-packs\<id>\pack.json   ce que contient le pack
// FiveM\Orion-packs\<id>\fichiers\   les fichiers, rangés comme dans FiveM.app
// FiveM\Orion-packs\original\        les fichiers d'origine pendant qu'un pack est en place
// FiveM\Orion-packs\actif.json       quel pack est en place, écrit avant de toucher au moindre fichier
// FiveM\Orion-packs\perso.json       les mods, ENB et ReShade installés par le joueur, pour « FiveM d'origine »
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const core = require('./core');

const home = root => path.join(root, core.PACKS);
const filesDir = (root, id) => path.join(home(root), id, 'fichiers');
const stateFile = root => path.join(home(root), 'actif.json');
const app = root => path.join(root, 'FiveM.app');
const PACK_ID = /^[0-9a-f]{12}$/;
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(d, null, 1)); fs.renameSync(f + '.tmp', f); };

/* ---------- Tri des fichiers d'un pack ---------- */

const DLLS = new RegExp(`^(${core.GRAPHICS_DLLS.map(d => d.replace('.', '\\.')).join('|')}|d3dcompiler_\\w+\\.dll)$`, 'i');
const PLUGIN_EXT = /\.(asi|ini|cfg|txt|fx|fxh|h|hlsl|dds|png|jpe?g|bmp|tga|cube|weather|addon(32|64)?)$/i;
const CITIZEN_EXT = /\.(dat|xml|meta|rpf|ytd|ypt|ydr|ydd|yft|ymap|ytyp|fxc|ini|txt|gfx|cut|nametable)$/i;
const MARKERS = /^(enbseries\.ini|enblocal\.ini|reshade\.ini|enbseries|reshade-shaders)$/i;
const DOC = /\.(txt|md|pdf|url|html?|docx?|rtf|png|jpe?g|bmp|gif|webp|mp4|lnk)$/i;
// Archives du jeu solo : FiveM ne les lit pas dans mods.
const SOLO = /^(update\d*|common|x64\w*|dlc\d*|dlc_patch)\.rpf$/i;

// Fichiers cachés que Windows et macOS sèment partout.
const JUNK = /(^|\/)(__MACOSX\/|\._|\.DS_Store$|desktop\.ini$|thumbs\.db$)/i;
const ARCHIVE = /\.(zip|rar|7z)$/i;

// entries : [{ rel: 'Pack/plugins/d3d11.dll', src }]. Renvoie où va chaque fichier et ce qui est laissé de côté.
function sort(entries) {
  entries = entries.filter(e => !JUNK.test(e.rel));
  const roots = new Set();
  for (const { rel } of entries) {
    const parts = rel.split('/');
    parts.forEach((p, i) => { if (MARKERS.test(p) || (i === parts.length - 1 && core.GRAPHICS_DLLS.includes(p.toLowerCase()))) roots.add(parts.slice(0, i).join('/')); });
  }
  const rootOf = rel => [...roots].filter(r => !r || rel.startsWith(r + '/')).sort((a, b) => a.length - b.length)[0];
  const files = [], refused = [], seen = new Map();
  for (const { rel, src } of entries) {
    const parts = rel.split('/'), name = parts[parts.length - 1], dirs = parts.slice(0, -1);
    const at = dirs.findIndex(d => /^(citizen|plugins|mods)$/i.test(d));
    const inside = at < 0 ? null : parts.slice(at + 1).join('/');
    const zone = at < 0 ? null : dirs[at].toLowerCase();
    let to = null, reason = null;
    if (zone === 'citizen') {
      // Seulement les données du jeu : jamais les scripts ni les programmes de FiveM.
      if (/^(common|platform[\w-]*)\//i.test(inside) && CITIZEN_EXT.test(name)) to = `citizen/${inside}`;
      else reason = 'citizen';
    } else if (/\.rpf$/i.test(name)) {
      if (SOLO.test(name) || (zone === 'mods' && inside.includes('/'))) reason = 'solo';
      else to = `mods/${name}`;
    } else if (/\.(exe|bat|cmd|ps1|vbs|js|lua|scr|msi)$/i.test(name) || (/\.dll$/i.test(name) && !DLLS.test(name))) reason = 'programme';
    else if (/\.oiv$/i.test(name)) reason = 'solo';
    else if (ARCHIVE.test(name)) reason = 'archive';
    else if (DLLS.test(name) || PLUGIN_EXT.test(name)) {
      const base = zone === 'plugins' ? inside : zone ? null : rootOf(rel) === undefined ? null : rootOf(rel) ? rel.slice(rootOf(rel).length + 1) : rel;
      if (base) to = `plugins/${base}`;
      else if (/\.asi$/i.test(name) || (/\.ini$/i.test(name) && isPreset(src))) to = `plugins/${name}`;
    }
    // Lisez-moi et captures à côté des fichiers utiles
    if (to && DOC.test(name) && /^plugins\/[^/]+$/.test(to) && !/\.(ini|cfg)$/i.test(name) && !(/\.txt$/i.test(name) && isPreset(src))) to = null;
    if (reason) { refused.push({ name: rel, reason }); continue; }
    if (!to) { if (!DOC.test(name)) refused.push({ name: rel, reason: 'inconnu' }); continue; }
    const key = to.toLowerCase();
    if (seen.has(key)) {
      const variants = [seen.get(key), rel].map(r => r.split('/').slice(0, -1).join('/') || 'le dossier principal');
      throw new Error(`Ce pack contient plusieurs versions du même fichier (${name}) : « ${variants[0]} » et « ${variants[1]} ». Importe seulement le dossier de la version que tu veux.`);
    }
    seen.set(key, rel);
    files.push({ src, to });
  }
  return { files, refused };
}
const isPreset = file => { try { return /^\s*Techniques\s*=/m.test(fs.readFileSync(file, 'utf8')); } catch { return false; } };

function walk(sources) {
  const out = [];
  const visit = (file, rel) => {
    const st = fs.lstatSync(file);
    if (st.isDirectory()) for (const n of fs.readdirSync(file)) visit(path.join(file, n), `${rel}/${n}`);
    else if (st.isFile()) out.push({ src: file, rel });
    if (out.length > 20000) throw new Error('Ce dossier contient trop de fichiers. Choisis seulement celui du pack.');
  };
  for (const s of sources) visit(s, path.basename(s));
  return out;
}

/* ---------- Import ---------- */

// Windows 10 et 11 fournissent tar.exe, qui lit les .zip, et les .rar et .7z sur les versions récentes.
const extract = (file, dir) => new Promise((ok, ko) => {
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'bsdtar';
  fs.mkdirSync(dir, { recursive: true });
  execFile(tar, ['-xf', file, '-C', dir], { windowsHide: true, maxBuffer: 1e7 }, err => (err ? ko(new Error(`Orion n'arrive pas à ouvrir ${path.basename(file)}. Décompresse-le toi-même, puis importe le dossier.`)) : ok()));
});

// Les archives rangées dans le pack sont ouvertes à leur place, sur deux niveaux au plus.
async function openInner(list, temp) {
  let n = 0;
  for (let depth = 0; depth < 2; depth++) {
    for (const e of list.filter(x => ARCHIVE.test(x.rel) && !x.kept && !JUNK.test(x.rel))) {
      if (++n > 30) return;
      const out = path.join(temp, `dedans-${n}`), rel = e.rel.replace(ARCHIVE, '');
      try { await extract(e.src, out); } catch { e.kept = true; continue; } // signalée au joueur
      list.splice(list.indexOf(e), 1, ...walk(fs.readdirSync(out).map(x => path.join(out, x))).map(x => ({ ...x, rel: `${rel}/${x.rel}` })));
    }
    if (list.length > 20000) throw new Error('Ce pack contient trop de fichiers.');
  }
}

// Empreinte des réglages à l'import : on saura plus tard lesquels le joueur a retouchés.
const hash = file => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
const hashInis = (root, id, list) => Object.fromEntries(list.filter(t => /^plugins\/.*\.ini$/i.test(t)).map(t => [t, hash(path.join(filesDir(root, id), t))]));

// Où se trouve un fichier du pack : chez lui, ou dans FiveM si le pack est en place.
function fileOf(root, id, to) {
  const mine = path.join(filesDir(root, id), to), placed = path.join(app(root), to);
  if (fs.existsSync(mine)) return mine;
  return readJson(stateFile(root))?.id === id && fs.existsSync(placed) ? placed : null;
}

// Un nouveau pack fait de deux autres. En cas de doublon, le second l'emporte.
async function combine(root, first, second, label) {
  const id = crypto.randomBytes(6).toString('hex'), dir = path.join(home(root), id), files = new Map();
  for (const p of [first, second]) {
    const meta = getPack(root, p);
    if (!meta) throw new Error('Les fichiers de ce pack ont disparu du disque. Importe-le à nouveau.');
    for (const f of meta.files) { const src = fileOf(root, p, f.to); if (src) files.set(f.to.toLowerCase(), { to: f.to, src }); }
  }
  try {
    for (const f of files.values()) {
      const to = path.join(filesDir(root, id), f.to);
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.copyFile(f.src, to);
    }
    const list = [...files.values()].map(f => f.to), meta = describe(root, id, list);
    writeJson(path.join(dir, 'pack.json'), { ...meta, label, inis: hashInis(root, id, list) });
    return { ...meta, id, label };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    if (e.code === 'ENOSPC') throw new Error('Il n\'y a plus assez de place sur le disque de FiveM pour ce pack.');
    throw e;
  }
}

// Reporte dans la nouvelle version les réglages que le joueur avait retouchés dans l'ancienne. Aucun des deux ne doit être en place.
function keepSettings(root, from, to) {
  const old = getPack(root, from), next = getPack(root, to), kept = [];
  for (const [t, was] of Object.entries(old?.inis || {})) {
    const file = path.join(filesDir(root, from), t);
    if (!next.files.some(f => f.to === t) || !fs.existsSync(file) || hash(file) === was) continue;
    fs.copyFileSync(file, path.join(filesDir(root, to), t));
    kept.push(path.basename(t));
  }
  return kept;
}

/* ---------- Réglages ENB simples ---------- */

const ENB_KEYS = {
  UseEffect: 'ENB allumé', EnableBloom: 'Halo des lumières', EnableLens: 'Reflets d\'objectif', EnableDepthOfField: 'Flou d\'arrière-plan', EnableAdaptation: 'Adaptation à la lumière',
  EnableAmbientOcclusion: 'Ombres de contact', EnableSunRays: 'Rayons du soleil', EnableReflection: 'Reflets', EnableSkylighting: 'Lumière du ciel', EnableComplexTAA: 'Lissage des contours',
  Brightness: 'Luminosité', GammaCurve: 'Contraste'
};
// Le fichier du pack, ou celui du joueur (mis de côté si un pack occupe la place).
function enbFile(root, id) {
  const t = 'plugins/enbseries.ini';
  if (id) return fileOf(root, id, t);
  const aside = path.join(home(root), 'original', t), placed = path.join(app(root), t);
  if (fs.existsSync(aside)) return aside;
  return fs.existsSync(placed) && !readJson(stateFile(root))?.files.some(f => f.to.toLowerCase() === t) ? placed : null;
}
function enbSettings(root, id) {
  const file = enbFile(root, id);
  if (!file) return [];
  const text = fs.readFileSync(file, 'latin1');
  return Object.entries(ENB_KEYS).flatMap(([key, label]) => {
    const v = text.match(new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*([^\\s;]+)`, 'mi'))?.[1];
    if (/^(true|false)$/i.test(v || '')) return [{ key, label, value: /^true$/i.test(v) }];
    return v !== undefined && Number.isFinite(Number(v)) ? [{ key, label, value: Number(v) }] : [];
  });
}
function setEnb(root, id, key, value) {
  const file = enbFile(root, id), now = enbSettings(root, id).find(s => s.key === key);
  if (!file || !now || typeof value !== typeof now.value || (typeof value === 'number' && !(value >= 0 && value <= 5))) throw new Error('Ce réglage ENB n\'existe pas dans ce pack.');
  const text = fs.readFileSync(file, 'latin1');
  core.safeWrite(file, text.replace(new RegExp(`^([ \\t]*${key}[ \\t]*=[ \\t]*)[^\\s;]+`, 'mi'), (_m, a) => a + value), 'latin1');
}

async function importPack(root, sources) {
  const id = crypto.randomBytes(6).toString('hex'), dir = path.join(home(root), id), temp = path.join(home(root), `import-${id}`);
  const label = path.basename(sources[0]).replace(ARCHIVE, '');
  let made = false;
  try {
    const list = [];
    for (const [i, s] of sources.entries()) {
      if (!ARCHIVE.test(s)) { list.push(...walk([s])); continue; }
      const out = path.join(temp, String(i));
      await extract(s, out);
      list.push(...walk(fs.readdirSync(out).map(n => path.join(out, n))));
    }
    await openInner(list, temp);
    const { files, refused } = sort(list);
    if (!files.length) {
      throw new Error(refused.some(r => r.reason === 'solo')
        ? 'Ce pack est fait pour GTA V solo (OpenIV) : FiveM ne peut pas le lire. Cherche sa version FiveM.'
        : refused.some(r => r.reason === 'archive')
          ? `Ce pack contient d'autres archives (${refused.filter(r => r.reason === 'archive').slice(0, 3).map(r => r.name.split('/').pop()).join(', ')}). Décompresse-le, puis importe celle que tu veux.`
          : 'Aucun fichier utilisable pour FiveM ici. Un pack contient en général un dossier plugins, mods ou citizen.');
    }
    fs.mkdirSync(dir, { recursive: true }); made = true;
    for (const f of files) {
      const to = path.join(filesDir(root, id), f.to);
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      if (f.src.startsWith(temp + path.sep)) await fs.promises.rename(f.src, to);
      else await fs.promises.copyFile(f.src, to);
    }
    fixReshadeIni(path.join(filesDir(root, id), 'plugins', 'ReShade.ini'));
    const meta = describe(root, id, files.map(f => f.to));
    writeJson(path.join(dir, 'pack.json'), { ...meta, label, inis: hashInis(root, id, files.map(f => f.to)) });
    return { ...meta, id, label, refused };
  } catch (e) {
    if (made) fs.rmSync(dir, { recursive: true, force: true });
    if (e.code === 'ENOSPC') throw new Error('Il n\'y a plus assez de place sur le disque de FiveM pour ce pack.');
    throw e;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

// Le ReShade.ini d'un pack garde souvent les chemins du PC de son auteur : on les rend relatifs.
function fixReshadeIni(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'latin1'), next = text.replace(/[a-z]:\\[^,\r\n]*?\\plugins\\/gi, '.\\');
  if (next !== text) fs.writeFileSync(file, next, 'latin1');
}
const RESHADE_INI = '[GENERAL]\r\nEffectSearchPaths=.\\reshade-shaders\\Shaders\\**\r\nTextureSearchPaths=.\\reshade-shaders\\Textures\\**\r\n';

function describe(root, id, list) {
  const meta = { files: [], enb: null, reshade: null, presets: [], textures: [], citizen: 0, size: 0 };
  for (const to of list) {
    const file = path.join(filesDir(root, id), to), entry = { to }, name = path.basename(to);
    meta.size += fs.statSync(file).size;
    if (to.startsWith('plugins/') && core.GRAPHICS_DLLS.includes(to.slice(8).toLowerCase())) {
      const info = core.inspectDll(file), version = info.version?.join('.') || '';
      if (info.product === 'ENBSeries') { entry.kind = 'enb'; meta.enb = { version, blocked: core.enbBlocked(info) }; }
      if (info.product === 'ReShade') { entry.kind = 'reshade'; meta.reshade = { version }; }
    }
    if (to.startsWith('citizen/')) meta.citizen++;
    if (to.startsWith('mods/')) meta.textures.push(name);
    if (/^plugins\/.*\.(ini|txt)$/i.test(to) && !/^reshade\.ini$/i.test(name) && to.split('/').length <= 3 && !/^plugins\/reshade-shaders\//i.test(to) && isPreset(file)) meta.presets.push(to.slice(8));
    meta.files.push(entry);
  }
  // Beaucoup d'auteurs n'ont pas le droit de fournir ENB lui-même, seulement ses réglages.
  meta.enbMissing = !meta.enb && list.some(t => /^plugins\/(enbseries\.ini|enbseries\/)/i.test(t));
  return meta;
}

const getPack = (root, id) => (PACK_ID.test(id || '') ? readJson(path.join(home(root), id, 'pack.json')) : null);
function listPacks(root) {
  let names = [];
  try { names = fs.readdirSync(home(root)); } catch { /* aucun pack importé */ }
  return names.filter(n => PACK_ID.test(n)).map(id => { const m = getPack(root, id); return m && { ...m, files: m.files.length, id }; }).filter(Boolean);
}

/* ---------- Poser et retirer ---------- */

function moveInto(from, to) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }
const stamp = f => { const s = fs.statSync(f); return `${s.size}-${Math.round(s.mtimeMs)}`; };

// Retire le pack en place. Peut être relancé sans risque après une coupure en plein milieu.
function release(root) {
  const state = readJson(stateFile(root));
  if (!state) return null;
  const { id, files } = state;
  for (const f of [...files].reverse()) {
    const target = path.join(app(root), f.to), mine = path.join(filesDir(root, id), f.to), original = path.join(home(root), 'original', f.to);
    const saved = fs.existsSync(original);
    if (f.to.startsWith('citizen/')) {
      // Copié, jamais déplacé. Si le fichier a changé depuis, FiveM s'est mis à jour : sa version est la bonne.
      const there = fs.existsSync(target);
      const ours = there && (stamp(target) === f.stamp || (saved && fs.existsSync(mine) && fs.statSync(target).size === fs.statSync(mine).size));
      if (ours) fs.rmSync(target);
      if (saved) { if (ours || !there) moveInto(original, target); else fs.rmSync(original); }
    } else {
      if (!fs.existsSync(mine) && fs.existsSync(target)) moveInto(target, mine);
      if (saved && !fs.existsSync(target)) moveInto(original, target);
    }
    // Enlève les dossiers que le pack avait créés, s'ils sont vides.
    for (let d = path.dirname(target); path.dirname(d) !== app(root) && d.startsWith(app(root) + path.sep); d = path.dirname(d)) {
      try { fs.rmdirSync(d); } catch { break; }
    }
  }
  fs.rmSync(path.join(home(root), 'original'), { recursive: true, force: true });
  fs.rmSync(stateFile(root), { force: true });
  return state;
}

function put(root, id, skip = []) {
  const meta = getPack(root, id);
  if (!meta) throw new Error('Les fichiers de ce pack ont disparu du disque. Importe-le à nouveau.');
  const files = meta.files.filter(f => !skip.includes(f.kind)).map(f => {
    const mine = path.join(filesDir(root, id), f.to);
    if (!fs.existsSync(mine)) return null;
    return f.to.startsWith('citizen/') ? { to: f.to, stamp: stamp(mine) } : { to: f.to };
  }).filter(Boolean);
  writeJson(stateFile(root), { id, skip, files });
  for (const f of files) {
    const target = path.join(app(root), f.to), mine = path.join(filesDir(root, id), f.to);
    if (fs.existsSync(target)) moveInto(target, path.join(home(root), 'original', f.to));
    if (f.to.startsWith('citizen/')) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(mine, target);
      const s = fs.statSync(mine);
      fs.utimesSync(target, s.atime, s.mtime);
    } else moveInto(mine, target);
  }
}

// Ce que le joueur avait lui-même en place avant qu'Orion ne range quoi que ce soit.
// away : une autre config est appliquée, les fichiers actifs ne sont donc plus forcément les siens.
// first : l'installation notée par une version d'Orion qui n'écrivait pas encore perso.json.
const ownFile = root => path.join(home(root), 'perso.json');
function ownFiles(root, first) {
  const saved = readJson(ownFile(root)), rs = core.reshadeState(root);
  const items = core.listMods(root).map(m => ({ id: m.id.toLowerCase(), active: m.active }));
  if (rs.installed) items.push({ id: 'reshade', active: rs.active });
  if (rs.enb.length) items.push({ id: 'enb', active: rs.enb.some(d => d.active) });
  const seen = new Set(saved?.away ? saved.seen : []);
  // Actif et jamais vu : le joueur vient de le déposer. Jamais vu mais rangé : ajouté à un pack depuis Orion.
  const own = new Set(items.filter(i => i.active && !seen.has(i.id)).map(i => i.id));
  if (saved?.away) saved.own.forEach(i => own.add(i));
  if (!saved && first) [...first.mods.map(m => m.toLowerCase()), first.reshade && 'reshade', first.enb !== false && 'enb'].forEach(i => i && own.add(i));
  return { own: items.map(i => i.id).filter(i => own.has(i)), seen: items.map(i => i.id) };
}

// Met FiveM dans l'état voulu : pack, ENB, ReShade, preset et mods ajoutés à la main.
function applyConfig(root, config, first = null) {
  const pack = config.pack ? getPack(root, config.pack) : null;
  if (config.pack && !pack) throw new Error('Les fichiers de ce pack ont disparu du disque. Importe-le à nouveau.');
  const locked = e => (['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? new Error(`Windows bloque un fichier (${path.basename(e.path || '')}). Ferme FiveM puis réessaie.`) : e);
  let before = null;
  try {
    before = release(root);
    const mine = ownFiles(root, first);
    writeJson(ownFile(root), { ...mine, away: true });
    if (config.original) config = { mods: mine.own.filter(i => i.includes('/')), reshade: mine.own.includes('reshade'), enb: mine.own.includes('enb'), original: true };
    // Le pack apporte son propre ENB ou ReShade : ceux installés à la main se mettent de côté.
    const loose = { ...config, enb: config.enb !== false && !pack?.enb, reshade: !!config.reshade && !pack?.reshade };
    const result = core.applyConfig(root, pack ? { ...loose, preset: null } : loose);
    if (pack) {
      put(root, config.pack, [config.enb === false && 'enb', !config.reshade && 'reshade'].filter(Boolean));
      if (config.reshade && config.preset) {
        const ini = path.join(core.activeDir(root, 'plugins'), 'ReShade.ini');
        if (!fs.existsSync(ini)) fs.writeFileSync(ini, RESHADE_INI);
        core.setPreset(root, config.preset);
      }
    }
    if (config.original) writeJson(ownFile(root), { ...mine, away: false });
    return result;
  } catch (e) {
    try { release(root); if (before) put(root, before.id, before.skip); } catch { /* l'état écrit permet de finir au prochain essai */ }
    throw locked(e);
  }
}

const packDir = (root, id) => (PACK_ID.test(id) ? path.join(home(root), id) : null);
const activePack = root => readJson(stateFile(root))?.id || null;

module.exports = { ARCHIVE, sort, importPack, combine, keepSettings, enbSettings, setEnb, listPacks, getPack, release, applyConfig, packDir, activePack };
