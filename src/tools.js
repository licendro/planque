// Outils sans Electron : réglages graphiques, crashs, recherche de mod, partage, mises à jour, Discord.
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const crypto = require('crypto');
const core = require('./core');

/* ---------- Réglages graphiques (%AppData%\CitizenFX\gta5_settings.xml) ---------- */

const gfxFile = (appData = process.env.APPDATA) => path.join(appData || '', 'CitizenFX', 'gta5_settings.xml');

const GFX = {
  fps: {
    Tessellation: 0, LodScale: 0.4, PedLodBias: 0, VehicleLodBias: 0, ShadowQuality: 1, ReflectionQuality: 0, ReflectionMSAA: 0,
    SSAO: 0, AnisotropicFiltering: 4, MSAA: 0, TextureQuality: 1, ParticleQuality: 0, WaterQuality: 0, GrassQuality: 0, ShaderQuality: 0,
    Shadow_SoftShadows: 0, UltraShadows_Enabled: false, Shadow_ParticleShadows: false, Shadow_LongShadows: false, PostFX: 0, DoF: false,
    HdStreamingInFlight: false, MaxLodScale: 0, MotionBlurStrength: 0, CityDensity: 0.3, PedVarietyMultiplier: 0.3, VehicleVarietyMultiplier: 0.3
  },
  equilibre: {
    Tessellation: 1, LodScale: 0.8, PedLodBias: 0.2, VehicleLodBias: 0, ShadowQuality: 2, ReflectionQuality: 1, ReflectionMSAA: 0,
    SSAO: 1, AnisotropicFiltering: 8, MSAA: 0, TextureQuality: 2, ParticleQuality: 1, WaterQuality: 1, GrassQuality: 1, ShaderQuality: 1,
    Shadow_SoftShadows: 1, UltraShadows_Enabled: false, Shadow_ParticleShadows: true, Shadow_LongShadows: false, PostFX: 1, DoF: false,
    HdStreamingInFlight: false, MaxLodScale: 0, MotionBlurStrength: 0, CityDensity: 0.7, PedVarietyMultiplier: 0.7, VehicleVarietyMultiplier: 0.7
  },
  beau: {
    Tessellation: 3, LodScale: 1, PedLodBias: 0.2, VehicleLodBias: 0, ShadowQuality: 3, ReflectionQuality: 2, ReflectionMSAA: 2,
    SSAO: 2, AnisotropicFiltering: 16, MSAA: 0, TextureQuality: 2, ParticleQuality: 2, WaterQuality: 1, GrassQuality: 2, ShaderQuality: 2,
    Shadow_SoftShadows: 3, UltraShadows_Enabled: false, Shadow_ParticleShadows: true, Shadow_LongShadows: true, PostFX: 2, DoF: true,
    HdStreamingInFlight: true, MaxLodScale: 0, MotionBlurStrength: 0, CityDensity: 1, PedVarietyMultiplier: 1, VehicleVarietyMultiplier: 1
  }
};

const readTags = (xml, keys) => Object.fromEntries(keys.flatMap(k => {
  const m = xml.match(new RegExp(`<${k}\\s+value="([^"]*)"`));
  return m ? [[k, m[1]]] : [];
}));

// Ne touche que les balises déjà présentes : le reste du fichier appartient au jeu.
function setTags(xml, values) {
  for (const [k, v] of Object.entries(values)) {
    if (!/^\w+$/.test(k) || !/^[\w.-]*$/.test(String(v))) continue;
    xml = xml.replace(new RegExp(`(<${k}\\s+value=")[^"]*(")`), (_m, a, b) => {
      const old = _m.slice(a.length, -1);
      return a + (typeof v === 'number' && old.includes('.') ? v.toFixed(6) : String(v)) + b;
    });
  }
  return xml;
}

const GFX_KEYS = Object.keys(GFX.fps);
function captureGfx(file = gfxFile()) {
  return fs.existsSync(file) ? readTags(fs.readFileSync(file, 'utf8'), GFX_KEYS) : null;
}

function applyGfx({ profile, perso, screen }, file = gfxFile()) {
  const values = { ...(profile === 'perso' ? perso : GFX[profile]) };
  if (Number.isInteger(screen)) values.OutputIndex = screen;
  if (!Object.keys(values).length) return true;
  if (!fs.existsSync(file)) return false; // créé par FiveM au premier lancement
  const xml = fs.readFileSync(file, 'utf8');
  const next = setTags(xml, values);
  if (next !== xml) core.safeWrite(file, next, 'utf8');
  return true;
}

/* ---------- Conseil selon la carte graphique ---------- */

// Profil conseillé d'après le nom de la carte donné par le navigateur. Rien n'est changé sans l'accord du joueur.
function gpuAdvice(renderer) {
  const name = String(renderer || '').replace(/^ANGLE \([^,]*, */, '').replace(/ *(\(0x|Direct3D|OpenGL|vs_).*$/i, '').replace(/\((R|TM)\)/gi, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  let m, profile = null;
  if (/swiftshader|llvmpipe|basic render/i.test(name)) return null;
  if ((m = name.match(/RTX (\d)0(\d)0/i))) profile = +m[2] >= 7 || (+m[1] >= 3 && +m[2] >= 6) ? 'beau' : 'equilibre';
  else if ((m = name.match(/GTX (\d{3,4})/i))) profile = +m[1] >= 1070 && +m[1] < 1600 || +m[1] >= 1660 ? 'equilibre' : 'fps';
  else if ((m = name.match(/RX (\d{4})/i))) profile = +m[1] % 1000 >= 700 && +m[1] >= 6000 ? 'beau' : +m[1] % 1000 >= 600 ? 'equilibre' : 'fps';
  else if (/RX \d{3}\b|Vega \d{1,2}\b|GeForce (MX|GT) ?\d|Intel.*(HD|UHD|Iris)|Radeon( Graphics)?$/i.test(name)) profile = 'fps';
  else if (/Arc.*[AB][57]\d0/i.test(name)) profile = 'equilibre';
  return profile && { name, profile };
}

// Preset ReShade du moment : celui de nuit entre 20 h et 7 h, s'il y en a un.
const presetAt = (c, hour = new Date().getHours()) => (c.presetNight && (hour >= 20 || hour < 7) ? c.presetNight : c.preset);

/* ---------- Temps de jeu ---------- */

// Un long silence veut dire que le PC était en veille : ce temps-là n'est pas joué.
const playedSeconds = (last, now) => (now - last > 60000 || now < last ? 0 : Math.round((now - last) / 1000));

/* ---------- Horaires de reboot ---------- */

function parseTimes(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/(\d{1,2})\s*[h:]\s*(\d{2})?/gi)) {
    const h = Number(m[1]), min = Number(m[2] || 0);
    if (h < 24 && min < 60) out.push(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
  }
  return [...new Set(out)].sort();
}

function nextReboot(times, now = new Date()) {
  const dates = times.flatMap(t => [0, 1].map(day => {
    const [h, m] = t.split(':').map(Number);
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, h, m);
  })).filter(d => d > now);
  return dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null;
}

/* ---------- Amis ---------- */

const plain = s => String(s || '').replace(/\^[0-9]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Le nom de l'ami doit apparaître en mots entiers : « Tony » trouve « [LSPD] Tony », pas « Antony ».
function findFriends(friends, playerNames) {
  const players = playerNames.map(n => ` ${plain(n)} `);
  return friends.filter(f => plain(f) && players.some(p => p.includes(` ${plain(f)} `)));
}

/* ---------- Crashs ---------- */

const CAUSES = [
  [/ERR_GFX_D3D|DEVICE_REMOVED|DEVICE_HUNG|DXGI_ERROR|Couldn't create a D3D11 device/i, 'La carte graphique a décroché', 'Mets à jour le pilote graphique, coupe l\'overclocking, puis essaie sans ReShade ou avec le profil graphique FPS.'],
  [/Blocked load of ReShade version 5\.9/i, 'ReShade 5.9 est bloqué', 'Installe une version plus récente de ReShade.'],
  [/(caused .*|module[^\n]*|exception[^\n]*)(reshade|dxgi\.dll|d3d11\.dll)/i, 'ReShade ou un mod graphique est en cause', 'Lance une fois sans ReShade. Si ça tient, mets ReShade à jour ou change de preset.'],
  [/remove incompatible asi mods|plugins[\\/][^\s"]+\.asi[^\n]*(crash|exception|unable|failed)|remove any plugins/i, 'Un plugin .asi ne supporte pas cette version du jeu', 'Désactive les plugins dans ta config, puis réactive-les un par un.'],
  [/ran out of memory|out of memory|E_OUTOFMEMORY|bad_alloc|ERR_MEM/i, 'Le jeu a manqué de mémoire', 'Ferme les autres programmes, retire les gros mods de textures et baisse la qualité des textures.'],
  [/Corrupted game files|Corrupted Error Code File/i, 'Des fichiers de GTA V sont abîmés', 'Vérifie les fichiers du jeu depuis Steam, Epic ou le launcher Rockstar.'],
  [/Failed to call inflate\(\)|Streamer crashed|ERR_STR_FAILURE|pgRawStreamer/i, 'Un fichier du serveur ou un mod se charge mal', 'Vide le cache. Si ça revient, cherche le mod fautif avec l\'outil ci-dessous.'],
  [/Heap Corruption/i, 'La mémoire du jeu a été corrompue', 'C\'est souvent un mod ou un plugin. Essaie sans mods, puis cherche le fautif.'],
  [/pool space|pool is full|pool size/i, 'Le serveur dépasse une limite du jeu', 'Le problème vient sûrement du serveur. Préviens son équipe et joins le rapport.'],
  [/CEF renderer|libcef/i, 'L\'interface du serveur a planté', 'Vide le cache et coupe les programmes qui s\'affichent par-dessus le jeu.'],
  [/steam_api|entitlement|Social Club|ros:/i, 'Un souci avec le compte Rockstar ou Steam', 'Relance le launcher Rockstar, vérifie que tu es connecté, puis réessaie.']
];

function explainLog(text) {
  // Le crash est à la fin du journal : on lit de bas en haut, message de crash en priorité.
  const tail = String(text || '').split(/\r?\n/).slice(-400);
  const dialog = tail.findLastIndex(l => /Crash dialog content|FatalError|caused .* to stop working|SIGNAL.*crash/i.test(l));
  const blocks = dialog >= 0 ? [tail.slice(dialog, dialog + 25).join('\n'), tail.slice(-60).join('\n')] : [tail.slice(-60).join('\n')];
  for (const block of blocks) {
    // Social Club et Steam apparaissent dans tous les journaux : seulement si le message de crash en parle.
    for (const [re, title, fix] of CAUSES) {
      if (re === CAUSES.at(-1)[0] && !(dialog >= 0 && block === blocks[0])) continue;
      if (re.test(block)) return { known: true, title, fix };
    }
  }
  return { known: false, title: 'Cause non reconnue', fix: 'Vide le cache et essaie sans mods. Si ça tient, cherche le mod fautif. Sinon, envoie le rapport au support.' };
}

const appDir = (root, name) => path.join(root, 'FiveM.app', name);
function filesByDate(dir, re) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => re.test(f)).map(f => ({ file: path.join(dir, f), time: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.time - a.time);
}
function readEnd(file, bytes = 400000) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd), n = Math.min(size, bytes), buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}
const lastLog = root => filesByDate(appDir(root, 'logs'), /^CitizenFX_log.*\.log$/i)[0] || null;

const explained = new Map();
// Un crash = un fichier .dmp. Les doubles « -full » sont ignorés.
function listCrashes(root) {
  const logs = filesByDate(appDir(root, 'logs'), /^CitizenFX_log.*\.log$/i);
  return filesByDate(appDir(root, 'crashes'), /\.dmp$/i).filter(d => !/-full\.dmp$/i.test(d.file)).slice(0, 10).map(d => {
    const log = logs.filter(l => l.time >= d.time - 60000).at(-1), key = log ? `${log.file}|${log.time}` : '';
    // Un journal déjà lu n'est pas relu à chaque affichage.
    if (!explained.has(key)) { if (explained.size > 50) explained.clear(); explained.set(key, explainLog(log ? readEnd(log.file) : '')); }
    return { time: d.time, ...explained.get(key) };
  });
}
const crashedSince = (root, time) => filesByDate(appDir(root, 'crashes'), /\.dmp$/i).some(d => d.time >= time);

async function clearCrashes(root, olderThan = Infinity) {
  for (const [dir, re] of [['crashes', /./], ['logs', /\.log$/i]]) {
    for (const f of filesByDate(appDir(root, dir), re)) {
      if (f.time < olderThan) await fs.promises.rm(f.file, { recursive: true, force: true });
    }
  }
}

function redact(text, user = process.env.USERNAME) {
  let t = String(text)
    .replace(/([\\/]Users[\\/])[^\\/\r\n"]+/gi, '$1***')
    .replace(/\b(steam|license2?|discord|xbl|live|fivem|ip|hwid|token):[^\s"',\]]+/gi, '$1:***')
    .replace(/\b(\d{1,3}\.){3}\d{1,3}\b/g, '*.*.*.*')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '***')
    .replace(/((?:token|ticket|auth|password|secret|key)\w*["']?\s*[=:]\s*)[^\s,"'}]+/gi, '$1***');
  if (user && user.length > 2) t = t.replaceAll(user, '***');
  return t;
}

/* ---------- Recherche du mod qui fait planter ---------- */

// On teste sans mods d'abord : si ça plante quand même, aucun mod n'est en cause.
const huntStart = mods => ({ suspects: [...mods], testing: [], step: 0, done: null });
function huntAnswer(h, crashed) {
  const split = list => list.slice(0, Math.ceil(list.length / 2));
  let suspects = h.suspects;
  if (h.step === 0) {
    if (crashed) return { ...h, step: 1, done: { innocent: true } };
  } else suspects = crashed ? h.testing : suspects.filter(m => !h.testing.includes(m));
  if (suspects.length === 1) return { suspects, testing: [], step: h.step + 1, done: { mod: suspects[0] } };
  return { suspects, testing: split(suspects), step: h.step + 1, done: null };
}

/* ---------- Partage ---------- */

const SHARE = 'ORION1.';
const encodeShare = data => SHARE + Buffer.from(JSON.stringify(data)).toString('base64url');
function decodeShare(text) {
  const m = String(text || '').match(/(?:ORION1|PLANQUE1)\.([\w-]{4,20000})/);
  try {
    const d = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    if (!core.parseAddress(d.server.address)) throw new Error();
    return d;
  } catch { throw new Error('Ce code de partage n\'est pas valide. Copie-le en entier.'); }
}

/* ---------- Services ---------- */

// Ni Cfx.re ni Rockstar ne publient d'état lisible par un programme : on vérifie nous-mêmes que les sites répondent.
const SERVICES = [
  ['Liste des serveurs FiveM', 'https://frontend.cfx-services.net/api/servers/single/orion'],
  ['Connexion par lien cfx.re', 'https://cfx.re/join/orion']
];
const serviceStatus = (fetchImpl = fetch) => Promise.all(SERVICES.map(async ([name, url]) => {
  const started = Date.now();
  // Un 404 prouve que le service tourne : seul un silence ou une erreur 5xx compte comme une panne.
  const code = await fetchImpl(url, { signal: AbortSignal.timeout(8000) }).then(r => r.status, () => 0);
  const ok = code > 0 && code < 500;
  return { name, ok, text: ok ? `Répond en ${Date.now() - started} ms` : 'Ne répond pas' };
}));

/* ---------- Mises à jour ---------- */

const newer = (a, b) => {
  const [x, y] = [a, b].map(v => String(v).split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

async function checkUpdate(feed, current, fetchImpl = fetch) {
  if (!/^https:\/\//i.test(feed || '')) return null;
  const r = await fetchImpl(feed, { signal: AbortSignal.timeout(10000), cache: 'no-store' });
  if (!r.ok) throw new Error('Impossible de vérifier les mises à jour.');
  const d = await r.json();
  if (!/^\d+\.\d+\.\d+$/.test(d.version) || !/^[0-9a-f]{64}$/i.test(d.sha256) || typeof d.file !== 'string') throw new Error('Le fichier de mise à jour est mal formé.');
  if (!newer(d.version, current)) return null;
  const url = new URL(d.file, feed);
  // L'exe doit venir du même site que la fiche de version.
  if (url.protocol !== 'https:' || url.origin !== new URL(feed).origin) throw new Error('La mise à jour vient d\'une adresse inattendue.');
  return { version: d.version, url: url.href, sha256: d.sha256.toLowerCase(), notes: String(d.notes || '').slice(0, 1000) };
}

async function downloadUpdate(update, dest, fetchImpl = fetch) {
  const r = await fetchImpl(update.url, { signal: AbortSignal.timeout(15 * 60000) });
  if (!r.ok) throw new Error('Le téléchargement de la mise à jour a échoué.');
  const hash = crypto.createHash('sha256');
  try {
    // pipeline rattrape aussi les erreurs du disque : dossier protégé, plus de place…
    await pipeline(r.body, async function* (body) { for await (const chunk of body) { hash.update(chunk); yield chunk; } }, fs.createWriteStream(dest));
    if (hash.digest('hex') !== update.sha256) throw new Error('La mise à jour téléchargée est abîmée. Elle n\'a pas été installée.');
  } catch (e) {
    fs.rmSync(dest, { force: true });
    if (['EPERM', 'EACCES', 'EROFS', 'ENOENT'].includes(e.code)) throw new Error('Orion ne peut pas écrire la mise à jour sur le disque. Vérifie ton antivirus, puis réessaie.');
    if (e.code === 'ENOSPC') throw new Error('Il n\'y a plus assez de place sur le disque pour la mise à jour.');
    throw e;
  }
}

// Orion est installé : la nouvelle version est un installateur qui attend la fermeture d'Orion,
// remplace ses fichiers sans rien demander, puis le rouvre si on le souhaite.
function installWhenClosed(installer, reopen) {
  spawn(installer, ['--updated', '/S', ...(reopen ? ['--force-run'] : [])], { detached: true, stdio: 'ignore', cwd: path.dirname(installer) }).unref();
}

/* ---------- Discord ---------- */

class Discord {
  constructor(pipe = i => `\\\\?\\pipe\\discord-ipc-${i}`) { this.pipe = pipe; }
  frame(op, data) {
    const body = Buffer.from(JSON.stringify(data)), head = Buffer.alloc(8);
    head.writeUInt32LE(op, 0); head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
  }
  async show(clientId, { details, state, start, buttons }) {
    this.clear();
    for (let i = 0; i < 10; i++) {
      const ok = await new Promise(resolve => {
        const s = net.connect(this.pipe(i));
        const fail = () => { s.destroy(); resolve(false); };
        s.setTimeout(3000, fail);
        s.on('error', fail);
        s.once('connect', () => s.write(this.frame(0, { v: 1, client_id: clientId })));
        s.once('data', () => {
          s.setTimeout(0);
          s.write(this.frame(1, { cmd: 'SET_ACTIVITY', nonce: crypto.randomUUID(), args: { pid: process.pid, activity: { details, state, timestamps: { start }, buttons: buttons?.length ? buttons : undefined } } }));
          s.on('data', () => {});
          this.socket = s;
          resolve(true);
        });
      });
      if (ok) return true;
    }
    return false;
  }
  clear() { this.socket?.destroy(); this.socket = null; }
}

module.exports = {
  GFX, gpuAdvice, presetAt, playedSeconds, gfxFile, captureGfx, applyGfx, setTags, parseTimes, nextReboot, findFriends, explainLog, listCrashes, crashedSince, clearCrashes,
  lastLog, readEnd, redact, huntStart, huntAnswer, encodeShare, decodeShare, serviceStatus, newer, checkUpdate, downloadUpdate, installWhenClosed, Discord
};
