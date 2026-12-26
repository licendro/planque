const { app, BrowserWindow, ipcMain, dialog, shell, Menu, Tray, nativeImage, screen, clipboard, net } = require('electron');
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const core = require('./core');
const tools = require('./tools');
const packs = require('./packs');
const explore = require('./explore');
const favorites = require('./favorites');
const config = require('./config.json');

const POLL_MS = 15000;
const MONITOR_MS = 60000;
const MONITOR_GAME_MS = 5 * 60000; // en jeu, Orion se fait discret
const SAMPLE_MS = 10 * 60000;
const EXE = app.isPackaged ? process.execPath : null; // l'exe installé
let win, tray, data, quitting = false;
let session = null; // { serverId, start, last, misses, seen, retries, hunt }
let waiting = null; // { serverId, busy } : serveur à rejoindre dès qu'il a une place
let update = null;  // { version, notes, ready }
const statuses = new Map();
const discord = new tools.Discord();

// Sans ça, Chromium peut refuser la 3D pour de bon après un plantage du pilote graphique, fréquent en jeu.
app.disableDomainBlockingFor3DAPIs();
if (!app.requestSingleInstanceLock()) app.quit();

/* ---------- Données ---------- */

const dataFile = () => path.join(app.getPath('userData'), 'orion.json');
const id = () => crypto.randomUUID();
const oneOf = (v, list, def) => (list.includes(v) ? v : def);

const UNIVERSES = ['los-santos', 'vice-city', 'liberty-city', 'las-venturas', 'san-fierro', 'north-yankton', 'cayo-perico'];
const CURRENT = 'Mon installation actuelle', ORIGINAL = 'FiveM d\'origine';
const PROGRAM = /^[\w .()+-]{1,80}\.exe$/i;

function normalize(d) {
  const arr = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
  const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
  // Avant la 2.1.3, « FiveM d'origine » était un pack vide, qui rangeait aussi les mods du joueur.
  const isOriginal = c => c.original === true || (c.original === undefined && c.name === ORIGINAL && !c.mods?.length && !c.pack && !c.reshade && c.enb === false);
  const configs = arr(d.configs).map(c => (isOriginal(c) ? { ...c, mods: [], reshade: false, enb: false, pack: null, preset: null, presetNight: null, original: true } : { ...c, original: false })).map(c => ({
    id: str(c.id) || id(), name: str(c.name, 40) || 'Sans nom',
    mods: Array.isArray(c.mods) ? c.mods.filter(m => typeof m === 'string') : [],
    reshade: !!c.reshade, enb: c.enb !== false, pack: /^[0-9a-f]{12}$/.test(c.pack || '') ? c.pack : null, preset: str(c.preset) || null, presetNight: str(c.presetNight) || null, original: c.original,
    note: str(c.note, 1000), stars: oneOf(c.stars, [1, 2, 3, 4, 5], 0)
  }));
  const pseudos = arr(d.pseudos).map(p => ({ id: str(p.id) || id(), name: core.cleanName(p.name), note: str(p.note, 80) })).filter(p => p.name);
  const has = (list, v) => (list.some(x => x.id === v) ? v : null);
  const servers = arr(d.servers).map(s => ({
    id: str(s.id) || id(), name: str(s.name, 60) || 'Serveur', address: str(s.address),
    pseudoId: has(pseudos, s.pseudoId), configId: has(configs, s.configId),
    note: str(s.note, 2000), folder: str(s.folder, 40).trim(), gfx: oneOf(s.gfx, Object.keys(tools.GFX), null), universe: oneOf(s.universe, UNIVERSES, UNIVERSES[0]),
    notify: !!s.notify, reboots: tools.parseTimes(str(s.reboots, 200)).join(', '), discordText: str(s.discordText, 100), discord: str(s.discord), companion: str(s.companion, 1000),
    favorite: !!s.favorite, build: /^\d{3,6}$/.test(s.build || '') ? s.build : null, order: Number.isInteger(s.order) ? s.order : null, seconds: Number(s.seconds) || 0, lastPlayed: Number(s.lastPlayed) || 0
  })).filter(s => core.parseAddress(s.address));
  const st = d.settings || {};
  const huntServer = d.hunt && has(servers, d.hunt.serverId), huntConfig = d.hunt && has(configs, d.hunt.configId);
  return {
    root: str(d.root, 1000) || null, servers, configs, pseudos,
    friends: arr(d.friends).map(f => ({ id: str(f.id) || id(), name: str(f.name, 48).trim() })).filter(f => f.name),
    characters: arr(d.characters).map(c => ({
      id: str(c.id) || id(), name: str(c.name, 60) || 'Sans nom', serverId: has(servers, c.serverId), job: str(c.job, 80), phone: str(c.phone, 40),
      birth: str(c.birth, 40), relations: str(c.relations, 4000), story: str(c.story, 10000)
    })),
    history: arr(d.history).slice(-500).map(h => ({
      serverId: str(h.serverId), name: str(h.name, 60), pseudo: str(h.pseudo, 48), config: str(h.config, 40),
      start: Number(h.start) || 0, seconds: Number(h.seconds) || 0, crashed: !!h.crashed
    })),
    programs: Array.isArray(d.programs) ? d.programs.filter(p => typeof p === 'string' && PROGRAM.test(p)).slice(0, 50) : [],
    gfxPerso: d.gfxPerso && typeof d.gfxPerso === 'object' ? d.gfxPerso : null,
    gfxActive: oneOf(d.gfxActive, Object.keys(tools.GFX), null),
    hunt: huntServer && huntConfig && Array.isArray(d.hunt.state?.suspects) ? d.hunt : null,
    settings: {
      accent: oneOf(st.accent, ['betelgeuse', 'rigel', 'nebuleuse', 'aurore'], 'betelgeuse'), sky: oneOf(st.sky, ['heure', 'jour', 'couchant', 'nuit'], 'heure'), quality: oneOf(st.quality, ['belle', 'legere'], 'belle'),
      minimize: st.minimize !== false, planet: st.planet !== false, stay: st.stay !== false, stayTold: !!st.stayTold, shortcutAsked: !!st.shortcutAsked, autoUpdate: st.autoUpdate !== false, closePrograms: !!st.closePrograms,
      startup: !!st.startup, relaunch: oneOf(st.relaunch, ['off', 'ask', 'auto'], 'ask'), cleanDays: oneOf(st.cleanDays, [0, 3, 7, 14, 30], 0),
      lastClean: Number(st.lastClean) || 0, screen: Number.isInteger(st.screen) && st.screen >= 0 && st.screen < 8 ? st.screen : null,
      discordId: /^\d{15,22}$/.test(st.discordId || '') ? st.discordId : ''
    }
  };
}

// Orion s'appelait Planque : au premier lancement, on reprend les données de l'ancien nom.
function adoptOldData() {
  const old = path.join(app.getPath('appData'), 'Planque');
  if (fs.existsSync(dataFile()) || !fs.existsSync(path.join(old, 'planque.json'))) return;
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  for (const [from, to] of [['affluence.json', 'affluence.json'], ['galerie', 'galerie'], ['planque.json', 'orion.json']]) {
    if (fs.existsSync(path.join(old, from))) fs.cpSync(path.join(old, from), path.join(app.getPath('userData'), to), { recursive: true });
  }
}

function load() {
  adoptOldData();
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') fs.renameSync(dataFile(), `${dataFile()}.abime-${Date.now()}`);
  }
  data = normalize(raw);
  if (!core.resolveRoot(data.root)) data.root = core.detectRoot();
  if (data.root) try { core.adoptOldParking(data.root); } catch { /* dossier occupé : on réessaiera au prochain démarrage */ }
  seedConfigs();
}

// Premier lancement : on photographie l'état actuel pour ne rien perdre.
function seedConfigs() {
  if (!data.root || data.configs.length) return;
  const rs = core.reshadeState(data.root);
  data.configs = [
    { id: id(), name: CURRENT, mods: core.listMods(data.root).filter(m => m.active).map(m => m.id), reshade: rs.active, preset: null },
    { id: id(), name: ORIGINAL, mods: [], reshade: false, enb: false, preset: null, original: true }
  ];
  save();
}

function save() {
  const tmp = dataFile() + '.tmp';
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, dataFile());
  buildTray();
}

const applyFiles = (root, setup) => packs.applyConfig(root, setup, data.configs.find(c => c.name === CURRENT && !c.pack));
const needRoot = () => {
  if (!core.resolveRoot(data.root)) throw new Error('FiveM est introuvable. Indique son dossier dans Réglages.');
  return data.root;
};

// L'installation ne pose aucune question : le raccourci du Bureau est proposé à la première ouverture.
const desktopLink = () => path.join(app.getPath('desktop'), 'Orion.lnk');
const canShortcut = () => process.platform === 'win32' && !!EXE;
function writeDesktopLink() {
  if (!shell.writeShortcutLink(desktopLink(), { target: EXE, icon: EXE, iconIndex: 0, description: 'Orion, launcher FiveM' })) throw new Error('Windows a refusé de créer le raccourci.');
}
// Les raccourcis créés du temps de l'exe portable ouvrent maintenant l'Orion installé.
function repairDesktopLinks() {
  if (!canShortcut()) return;
  const dir = app.getPath('desktop');
  for (const f of fs.readdirSync(dir).filter(n => /\.lnk$/i.test(n))) {
    try {
      const file = path.join(dir, f), link = shell.readShortcutLink(file);
      const ours = /^orion.*\.exe$/i.test(path.basename(link.target)) && (f === 'Orion.lnk' || /^--serveur=[\w-]+$/.test(link.args || ''));
      if (ours && link.target.toLowerCase() !== EXE.toLowerCase()) shell.writeShortcutLink(file, 'update', { target: EXE, icon: EXE, iconIndex: 0 });
    } catch { /* raccourci illisible : on n'y touche pas */ }
  }
}

function snapshot() {
  const ok = !!core.resolveRoot(data.root);
  return {
    ...data, rootOk: ok,
    mods: ok ? core.listMods(data.root) : [],
    packs: ok ? packs.listPacks(data.root) : [],
    reshade: ok ? core.reshadeState(data.root) : null,
    playing: session?.serverId || null, waiting: waiting?.serverId || null,
    statuses: publicStatuses(),
    crashes: ok ? tools.listCrashes(data.root) : [],
    screens: screen.getAllDisplays().map((d, i) => `Écran ${i + 1} (${d.size.width} × ${d.size.height})`),
    gfxReady: fs.existsSync(tools.gfxFile()),
    canShortcut: canShortcut(), askShortcut: canShortcut() && !data.settings.shortcutAsked && !fs.existsSync(desktopLink()),
    version: app.getVersion(), update, updatesOn: !!config.updateFeed, discordOn: !!discordId()
  };
}

/* ---------- Processus FiveM ---------- */

function fivemProcesses() {
  if (process.platform !== 'win32') { // développement sous Linux ou Mac
    return new Promise(r => execFile('pgrep', ['-f', 'FiveM\\.exe'], (_e, out) => r(out.trim() ? ['FiveM.exe'] : [])));
  }
  return new Promise((resolve, reject) => {
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true, maxBuffer: 8e6 }, (err, out) => {
      if (err) return reject(new Error('Impossible de vérifier si FiveM est ouvert.'));
      const names = [...out.matchAll(/^"(FiveM[^"]*\.exe)"/gim)].map(m => m[1]);
      resolve([...new Set(names)]);
    });
  });
}

async function closeFiveM() {
  for (const name of await fivemProcesses()) {
    await new Promise(r => execFile('taskkill', ['/F', '/IM', name], { windowsHide: true }, () => r()));
  }
  for (let i = 0; i < 20; i++) {
    if (!(await fivemProcesses()).length) return;
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error('FiveM refuse de se fermer. Ferme-le depuis le gestionnaire des tâches.');
}

const mustBeClosed = async () => {
  if ((await fivemProcesses()).length) throw new Error('FiveM est ouvert. Ferme-le d\'abord.');
};

/* ---------- Notifications et surveillance des serveurs ---------- */

let balloonServer = null;
function notify(title, content, serverId = null) {
  balloonServer = serverId;
  if (process.platform === 'win32') tray?.displayBalloon({ title, content, icon: icon() });
  else tell('statuses', publicStatuses());
}

// Les noms des joueurs restent ici : l'interface ne reçoit que les amis trouvés.
const publicStatuses = () => Object.fromEntries([...statuses].map(([address, { names, friends, resources, ...s }]) => [address, { ...s, listed: names?.length || 0, friends: friends || [] }]));

const statsFile = () => path.join(app.getPath('userData'), 'affluence.json');
let stats = null, lastSample = 0;
function loadStats() {
  if (!stats) try { stats = JSON.parse(fs.readFileSync(statsFile(), 'utf8')); } catch { stats = {}; }
  return stats;
}
function sample() {
  const now = Date.now();
  if (now - lastSample < SAMPLE_MS) return;
  lastSample = now;
  const all = loadStats(), next = {};
  for (const s of data.servers) {
    const st = statuses.get(s.address);
    const list = (Array.isArray(all[s.id]) ? all[s.id] : []).filter(p => p[0] > now - 24 * 3600000);
    if (st?.online) list.push([now, st.players]);
    next[s.id] = list;
  }
  stats = next;
  fs.writeFile(statsFile(), JSON.stringify(stats), () => {});
}

let monitoring = false, again = false;
async function monitor() {
  // Un serveur ajouté pendant une vérification n'attend pas la suivante.
  if (monitoring) { again = true; return; }
  monitoring = true;
  try {
    const servers = [...data.servers];
    const results = await Promise.all(servers.map(s => core.serverStatus(s.address)));
    // Internet coupé : tout paraît éteint, on ne conclut rien.
    if (servers.length && results.every(r => !r.online) && !net.isOnline()) return;
    let dirty = false;
    servers.forEach((s, i) => {
      const prev = statuses.get(s.address), st = results[i];
      // Le logo et la bannière restent affichés quand le serveur est éteint.
      if (!st.online && prev) Object.assign(st, { icon: prev.icon, banner: prev.banner, discord: prev.discord });
      st.fails = st.online ? 0 : (prev?.fails || 0) + 1;
      st.friends = st.online ? tools.findFriends(data.friends.map(f => f.name), st.names) : [];
      if (s.notify && st.online && prev && prev.fails >= 2) notify(`${s.name} est de retour`, `${st.players} joueurs sur ${st.max}. Clique pour ouvrir.`, s.id);
      if (prev?.online) {
        const fresh = st.friends.filter(f => !prev.friends?.includes(f));
        if (fresh.length) notify(`${fresh.join(', ')} sur ${s.name}`, 'Clique pour ouvrir le serveur.', s.id);
      }
      if (st.build) {
        const live = data.servers.find(x => x.id === s.id);
        if (live && live.build && live.build !== st.build) notify(`${s.name} a changé de version du jeu`, `Il passe de la ${live.build} à la ${st.build}. Certains mods peuvent ne plus marcher.`, s.id);
        if (live && live.build !== st.build) { live.build = st.build; dirty = true; }
      }
      statuses.set(s.address, st);
    });
    if (dirty) save();
    sample();
    tell('statuses', publicStatuses());
  } finally {
    monitoring = false;
    if (again) { again = false; monitor(); }
  }
}

const reminded = new Set();
function reminders() {
  for (const s of data.servers) {
    if (!s.reboots || (!s.notify && session?.serverId !== s.id)) continue;
    const next = tools.nextReboot(tools.parseTimes(s.reboots));
    const minutes = (next - Date.now()) / 60000, key = `${s.id}${+next}`;
    if (minutes > 10 || reminded.has(key)) continue;
    reminded.add(key);
    notify(`${s.name} redémarre bientôt`, `Reboot dans ${Math.max(1, Math.round(minutes))} min.`, s.id);
  }
}

/* ---------- Partie en cours ---------- */

const discordId = () => data.settings.discordId || config.discordClientId;

// Temps de jeu : FiveM redémarre parfois tout seul, d'où la tolérance.
async function tick() {
  if (!session) return;
  const running = await fivemProcesses().then(p => p.length > 0, () => true);
  if (!session) return;
  const now = Date.now();
  if (running) {
    const server = data.servers.find(s => s.id === session.serverId);
    if (server && session.seen) {
      const more = tools.playedSeconds(session.last, now);
      server.seconds += more;
      const entry = data.history.find(h => h.start === session.start);
      if (entry) entry.seconds += more;
      save();
    }
    session.seen = true; session.misses = 0;
  } else if (++session.misses >= (session.seen ? 3 : 8)) return endSession();
  session.last = now;
}

function endSession() {
  const s = session;
  session = null;
  gameMode(false);
  discord.clear();
  const crashed = tools.crashedSince(data.root, s.start);
  const entry = data.history.find(h => h.start === s.start);
  if (entry) entry.crashed = crashed;
  save();
  if (data.settings.minimize) win?.show();
  tell('changed');
  if (!s.seen && !crashed) return notify('FiveM ne s\'est pas ouvert', 'Ouvre FiveM une fois sans Orion. S\'il démarre, réessaie depuis Orion.', s.serverId);
  if (!crashed) return;
  const mode = s.hunt ? 'ask' : data.settings.relaunch;
  if (mode === 'auto' && s.retries < 2) {
    notify('FiveM a planté', 'Reconnexion au serveur dans 10 secondes.', s.serverId);
    setTimeout(() => { if (!session) launch(s.serverId, { retries: s.retries + 1 }).then(() => tell('changed'), () => {}); }, 10000);
  } else if (mode !== 'off') {
    tell('crashed', { serverId: s.serverId, hunt: s.hunt, ...tools.listCrashes(data.root)[0] });
  }
}

async function closePrograms() {
  if (process.platform !== 'win32') return;
  // Sans /F : chaque programme peut encore demander d'enregistrer un travail en cours.
  await Promise.all(data.programs.map(p => new Promise(r => execFile('taskkill', ['/IM', p], { windowsHide: true }, () => r()))));
}

// Les réglages perso sont relevés juste avant de passer sur un profil, puis remis au retour.
function applyGraphics(server) {
  const warnings = [];
  if (server.gfx && !data.gfxActive) data.gfxPerso = tools.captureGfx() || data.gfxPerso;
  const back = !server.gfx && data.gfxActive && data.gfxPerso;
  const ok = tools.applyGfx({ profile: server.gfx || (back ? 'perso' : null), perso: data.gfxPerso, screen: data.settings.screen });
  if (ok) data.gfxActive = server.gfx;
  else warnings.push('Réglages graphiques non appliqués : lance FiveM une première fois pour qu\'il crée son fichier.');
  return warnings;
}

// FiveM refuse d'être démarré par un autre programme (« launched directly from the shell ») :
// l'Explorateur ouvre donc un raccourci, exactement comme un double-clic.
function openFiveM(root, url) {
  const exe = path.join(root, 'FiveM.exe');
  let command = [exe, [url]];
  if (process.platform === 'win32') {
    const link = path.join(app.getPath('userData'), 'FiveM.lnk');
    if (!fs.existsSync(exe) || !shell.writeShortcutLink(link, { target: exe, args: `"${url}"`, cwd: root })) throw new Error('Impossible de démarrer FiveM.exe.');
    command = [path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [link]];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(...command, { cwd: root, detached: true, stdio: 'ignore' });
    child.once('error', () => reject(new Error('Impossible de démarrer FiveM.exe.')));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

// Un seul lancement à la fois : deux clics rapprochés ouvriraient FiveM deux fois.
let launching = false;
async function launch(serverId, options) {
  if (launching) throw new Error('Un lancement est déjà en cours.');
  launching = true;
  try { return await prepareAndOpen(serverId, options); } finally { launching = false; }
}

async function prepareAndOpen(serverId, { force = false, retries = 0, hunt = false } = {}) {
  const root = needRoot();
  const server = data.servers.find(s => s.id === serverId);
  if (!server) throw new Error('Ce serveur n\'existe plus.');
  const url = core.connectUrl(server.address);
  if ((await fivemProcesses()).length) {
    if (!force) return { running: true };
    await closeFiveM();
  }
  let setup = data.configs.find(c => c.id === server.configId);
  if (hunt) {
    if (!data.hunt) throw new Error('Aucune recherche en cours.');
    setup = { ...data.configs.find(c => c.id === data.hunt.configId), mods: data.hunt.state.testing };
  }
  if (setup) setup = { ...setup, preset: tools.presetAt(setup) };
  const result = setup ? applyFiles(root, setup) : { moved: 0, missing: [] };
  const pseudo = data.pseudos.find(p => p.id === server.pseudoId);
  if (pseudo) core.setNickname(pseudo.name);
  const warnings = applyGraphics(server);
  if (result.missing.length) warnings.push(`Mods introuvables, ignorés : ${result.missing.map(m => m.split('/').pop()).join(', ')}`);
  if (data.settings.closePrograms) await closePrograms();
  if (server.companion) {
    const err = await shell.openPath(server.companion);
    if (err) warnings.push(`${path.basename(server.companion)} ne s'est pas ouvert.`);
  }
  await openFiveM(root, url);
  waiting = null;
  const start = Date.now();
  // Les données ont pu être remplacées pendant l'attente.
  const live = data.servers.find(s => s.id === serverId);
  if (live) live.lastPlayed = start;
  session = { serverId, start, last: start, misses: 0, seen: false, retries, hunt };
  data.history.push({ serverId, name: server.name, pseudo: pseudo?.name || '', config: hunt ? 'Recherche de mod' : setup?.name || '', start, seconds: 0, crashed: false });
  data.history = data.history.slice(-500);
  save();
  if (discordId()) {
    discord.show(discordId(), { details: (server.discordText || `Joue sur ${server.name}`).padEnd(2), state: pseudo && pseudo.name.length > 1 ? pseudo.name : undefined, start, buttons: joinButtons(server) }).catch(() => {});
  }
  // On laisse le temps de voir le décollage.
  gameMode(true);
  if (data.settings.minimize) setTimeout(() => { if (session?.start === start && win?.isVisible()) win.minimize(); }, 3000);
  return { ok: true, warnings, steps: [setup && `Pack ${setup.name}`, pseudo && `Pseudo ${pseudo.name}`].filter(Boolean) };
}

// Boutons visibles par les amis sous le statut Discord. Discord n'accepte que des liens web : pas d'IP directe.
function joinButtons(server) {
  const a = core.parseAddress(server.address), link = server.discord || statuses.get(server.address)?.discord, out = [];
  if (a?.type === 'cfx') out.push({ label: 'Rejoindre', url: `https://cfx.re/join/${a.target}` });
  if (/^https:\/\//i.test(link || '')) out.push({ label: 'Discord du serveur', url: link });
  return out;
}

/* ---------- Attendre une place ---------- */

async function checkWaiting() {
  const w = waiting;
  if (!w || w.busy) return;
  const server = data.servers.find(s => s.id === w.serverId);
  if (!server) { waiting = null; return; }
  w.busy = true;
  try {
    const st = await core.serverStatus(server.address);
    if (waiting !== w || !core.hasRoom(st)) return;
    waiting = null;
    notify(`Une place sur ${server.name}`, 'Orion lance FiveM.', server.id);
    launchFromOutside(server.id);
  } finally { w.busy = false; }
}

// Lancement depuis l'icône ou un raccourci du Bureau.
function launchFromOutside(serverId) {
  if (launching) return;
  launch(serverId).then(r => {
    if (r.running) { win.show(); tell('ask-close', serverId); } else {
      tell('changed');
      if (r.warnings.length) notify('Orion', r.warnings.join('\n'), serverId);
    }
  }, err => dialog.showErrorBox('Orion', err.message));
}
const serverFromArgs = argv => argv.map(a => a.match(/^--serveur=([\w-]{8,64})$/)?.[1]).find(Boolean) || null;

/* ---------- Vidage du cache et des crashs ---------- */

async function cleanAll(olderThan) {
  await mustBeClosed();
  await core.clearCache(needRoot());
  await tools.clearCrashes(needRoot(), olderThan);
  data.settings.lastClean = Date.now();
  save();
}
async function autoClean() {
  const { cleanDays, lastClean } = data.settings;
  if (!cleanDays || session || Date.now() - lastClean < cleanDays * 86400000 || !core.resolveRoot(data.root)) return;
  // Les crashs des dernières 24 h sont gardés pour pouvoir encore les expliquer.
  await cleanAll(Date.now() - 86400000).then(() => tell('changed'), () => {});
}

/* ---------- Mises à jour ---------- */

let downloading = null;
const installer = () => path.join(app.getPath('userData'), 'maj', 'Orion.exe');
function fetchUpdate(found) {
  fs.mkdirSync(path.dirname(installer()), { recursive: true });
  downloading ??= tools.downloadUpdate(found, installer())
    .then(() => { update = { version: found.version, notes: found.notes, ready: true }; tell('changed'); })
    .finally(() => { downloading = null; });
  return downloading;
}
async function findUpdate() {
  const found = await tools.checkUpdate(config.updateFeed, app.getVersion());
  if (!found) return null;
  if (update?.ready && update.version === found.version) return found;
  if (update?.version !== found.version && win && !win.isVisible()) notify(`Orion ${found.version} est disponible`, 'Clique pour ouvrir Orion et mettre à jour.');
  update = { version: found.version, notes: found.notes, ready: false };
  tell('changed');
  return found;
}
async function autoUpdate() {
  if (session) return; // jamais de téléchargement pendant une partie
  try {
    const found = await findUpdate();
    if (found && !update.ready && EXE && data.settings.autoUpdate) await fetchUpdate(found);
  } catch { /* pas de réseau : prochain essai plus tard */ }
}

/* ---------- Galerie des presets ---------- */

const shotFile = (preset, side) => path.join(app.getPath('userData'), 'galerie', `${crypto.createHash('sha1').update(preset).digest('hex')}-${side}.jpg`);
// Une paire de captures appartient à un preset, ou à un pack entier (« pack:identifiant »).
const shotKey = key => data.configs.some(c => `pack:${c.id}` === key) || packs.listPacks(needRoot()).some(p => p.presets.includes(key)) || core.reshadeState(needRoot()).presets.includes(key);
const readShot = file => (fs.existsSync(file) ? `data:image/jpeg;base64,${fs.readFileSync(file).toString('base64')}` : null);

async function buildReport() {
  const root = needRoot(), rs = core.reshadeState(root), log = tools.lastLog(root);
  const gpu = await app.getGPUInfo('basic').then(g => g.gpuDevice?.map(d => `${d.vendorId?.toString(16)}:${d.deviceId?.toString(16)} pilote ${d.driverVersion || '?'}`).join(', '), () => '?');
  const mods = core.listMods(root).filter(m => m.active);
  const lines = [
    `Rapport Orion ${app.getVersion()}, ${new Date().toLocaleString('fr-FR')}`,
    `Windows : ${os.version()} ${os.release()}`, `Processeur : ${os.cpus()[0]?.model}`, `Mémoire : ${Math.round(os.totalmem() / 1e9)} Go`, `Carte graphique : ${gpu}`,
    `ReShade : ${rs.installed ? `${rs.version || '?'} ${rs.active ? 'activé' : 'désactivé'}` : 'absent'}`,
    `Profil graphique : ${data.gfxActive || 'réglages du jeu'}`,
    '', `Mods actifs (${mods.length})`, ...mods.map(m => `- ${m.name}`),
    '', 'Derniers crashs', ...tools.listCrashes(root).map(c => `- ${new Date(c.time).toLocaleString('fr-FR')} : ${c.title}`),
    '', 'Fin du journal FiveM', log ? tools.readEnd(log.file).split(/\r?\n/).slice(-400).join('\n') : 'Aucun journal'
  ];
  return tools.redact(lines.join('\r\n'));
}

/* ---------- Actions appelées par l'interface ---------- */

const LISTS = ['servers', 'configs', 'pseudos', 'friends', 'characters'];
const api = {
  state: () => snapshot(),
  put(list, item) {
    if (!LISTS.includes(list)) throw new Error('Liste inconnue.');
    if (list === 'servers' && !core.parseAddress(item.address)) throw new Error('Adresse invalide. Colle un lien cfx.re/join/… ou une IP avec son port.');
    if (list === 'pseudos' && !core.cleanName(item.name)) throw new Error('Écris un pseudo.');
    const i = data[list].findIndex(x => x.id === item.id);
    const full = { ...(i >= 0 ? data[list][i] : {}), ...item, id: i >= 0 ? item.id : id() };
    if (i >= 0) data[list][i] = full; else data[list].push(full);
    data = normalize(data);
    save();
    if (list === 'servers' && !statuses.has(item.address) || list === 'friends') monitor();
    return full.id;
  },
  remove(list, itemId) {
    if (!LISTS.includes(list)) throw new Error('Liste inconnue.');
    data[list] = data[list].filter(x => x.id !== itemId);
    data = normalize(data);
    save();
  },
  setting(key, value) {
    if (!Object.hasOwn(data.settings, key) || ['lastClean', 'stayTold', 'shortcutAsked'].includes(key)) return;
    if (key === 'discordId' && value && !/^\d{15,22}$/.test(value)) throw new Error('L\'identifiant Discord est une suite de 15 à 22 chiffres.');
    data = normalize({ ...data, settings: { ...data.settings, [key]: value } });
    // Activer le vidage automatique ne vide pas tout de suite : le compte à rebours part de maintenant.
    if (key === 'cleanDays' && value) data.settings.lastClean = Date.now();
    if (key === 'startup' && EXE) app.setLoginItemSettings({ openAtLogin: data.settings.startup, path: EXE, args: ['--discret'] });
    save();
  },
  status: async address => { const { names, resources, ...s } = await core.serverStatus(address); return s; },
  launch: (serverId, o = {}) => launch(serverId, { force: !!o.force, hunt: !!o.hunt }),
  wait(serverId) {
    if (serverId && !data.servers.some(s => s.id === serverId)) throw new Error('Ce serveur n\'existe plus.');
    if (serverId) needRoot();
    waiting = serverId ? { serverId, busy: false } : null;
    checkWaiting();
  },
  async players(serverId) {
    const s = data.servers.find(x => x.id === serverId);
    if (!s) throw new Error('Ce serveur n\'existe plus.');
    const st = await core.serverStatus(s.address);
    return (st.names || []).sort((a, b) => a.localeCompare(b));
  },
  explore: async f => {
    const r = explore.filter(await explore.load(), f || {}), have = new Set(data.servers.map(s => core.parseAddress(s.address)?.target));
    return { ...r, list: r.list.map(s => ({ ...s, added: have.has(core.parseAddress(s.address)?.target) })) };
  },
  favorites() {
    const have = new Set(data.servers.map(s => core.parseAddress(s.address)?.target));
    return favorites.findFavorites(needRoot()).filter(f => !have.has(core.parseAddress(f.address).target)).slice(0, 200);
  },
  // Les noms manquants sont demandés aux serveurs eux-mêmes.
  async addServers(list) {
    const fresh = (Array.isArray(list) ? list : []).slice(0, 200).filter(s => core.parseAddress(s?.address));
    const names = await Promise.all(fresh.map(s => s.name || core.serverStatus(s.address).then(r => r.name)));
    fresh.forEach((s, i) => data.servers.push({ id: id(), address: s.address, name: String(names[i] || s.address).slice(0, 60) }));
    data = normalize(data);
    save();
    monitor();
    return data.servers.at(-1)?.id;
  },
  orderServers(ids) {
    data.servers.forEach(s => { const i = Array.isArray(ids) ? ids.indexOf(s.id) : -1; s.order = i < 0 ? null : i; });
    save();
  },
  async resources(serverId) {
    const s = data.servers.find(x => x.id === serverId);
    if (!s) throw new Error('Ce serveur n\'existe plus.');
    return ((await core.serverStatus(s.address)).resources || []).sort((a, b) => a.localeCompare(b));
  },
  gpuAdvice: renderer => tools.gpuAdvice(renderer),
  packShots(configId) { return { avant: readShot(shotFile(`pack:${configId}`, 'avant')), apres: readShot(shotFile(`pack:${configId}`, 'apres')) }; },
  enb(configId) { const c = data.configs.find(x => x.id === configId); return c && core.resolveRoot(data.root) ? packs.enbSettings(data.root, c.pack) : []; },
  async setEnb(configId, key, value) {
    await mustBeClosed();
    const c = data.configs.find(x => x.id === configId);
    if (!c) throw new Error('Ce pack n\'existe plus.');
    packs.setEnb(needRoot(), c.pack, key, value);
  },
  async combinePacks(configId, otherId) {
    const [a, b] = [configId, otherId].map(i => data.configs.find(c => c.id === i));
    if (!a?.pack || !b?.pack || a.pack === b.pack) throw new Error('Choisis deux packs importés différents.');
    const p = await packs.combine(needRoot(), a.pack, b.pack, `${a.name} + ${b.name}`.slice(0, 40));
    const config = { id: id(), name: p.label, mods: [...new Set([...a.mods, ...b.mods])], pack: p.id, enb: a.enb || b.enb, reshade: (a.reshade || b.reshade) && !!p.reshade, preset: b.preset || a.preset };
    data.configs.push(config);
    data = normalize(data);
    save();
    return config.id;
  },
  // Nouvelle version d'un pack : nom, note, serveurs et réglages retouchés restent.
  async updatePack(configId, sources) {
    const root = needRoot(), old = data.configs.find(c => c.id === configId)?.pack;
    if (!old) throw new Error('Ce pack n\'a pas de fichiers à remplacer.');
    await mustBeClosed();
    const p = await packs.importPack(root, sources.filter(f => typeof f === 'string' && path.isAbsolute(f)));
    if (packs.activePack(root) === old) packs.release(root);
    const kept = packs.keepSettings(root, old, p.id);
    for (const c of data.configs) if (c.pack === old) { c.pack = p.id; if (!p.reshade) c.reshade = false; if (c.preset && !p.presets.includes(c.preset)) c.preset = p.presets[0] || null; }
    save();
    const dir = packs.packDir(root, old);
    if (fs.existsSync(dir)) await shell.trashItem(dir).catch(() => {});
    return { kept, refused: p.refused };
  },
  samples: serverId => loadStats()[serverId] || [],
  shortcut(serverId) {
    const s = data.servers.find(x => x.id === serverId);
    if (!s) throw new Error('Ce serveur n\'existe plus.');
    if (process.platform !== 'win32') throw new Error('Les raccourcis ne marchent que sous Windows.');
    const name = s.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim().slice(0, 60) || 'Serveur FiveM';
    const target = EXE || process.execPath;
    if (!shell.writeShortcutLink(path.join(app.getPath('desktop'), `${name}.lnk`), { target, args: `--serveur=${s.id}`, icon: target, iconIndex: 0, description: `Jouer sur ${s.name}` })) {
      throw new Error('Windows a refusé de créer le raccourci.');
    }
  },
  // Réponse à la question du premier démarrage, ou bouton des réglages.
  appShortcut(yes) {
    if (yes) {
      if (!canShortcut()) throw new Error('Le raccourci marche seulement avec Orion installé, sous Windows.');
      writeDesktopLink();
    }
    data.settings.shortcutAsked = true;
    save();
  },
  share(serverId) {
    const s = data.servers.find(x => x.id === serverId), c = data.configs.find(x => x.id === s?.configId);
    if (!s) throw new Error('Ce serveur n\'existe plus.');
    // Ni pseudo, ni notes, ni programme : seulement ce qui sert à rejoindre.
    const code = tools.encodeShare({
      server: { name: s.name, address: s.address, discord: s.discord, reboots: s.reboots, gfx: s.gfx, universe: s.universe },
      config: c && { name: c.name, mods: c.mods, reshade: c.reshade, enb: c.enb, preset: c.preset, packName: c.pack ? c.name : undefined, original: c.original }
    });
    clipboard.writeText(`${s.name}\n${s.address}\nCode à coller dans Orion :\n${code}`);
  },
  readShare(text) {
    const d = tools.decodeShare(text), have = new Set(core.resolveRoot(data.root) ? core.listMods(data.root).map(m => m.id.toLowerCase()) : []);
    const [server] = normalize({ servers: [{ ...d.server, id: 'x', companion: '' }] }).servers;
    const cfg = d.config && normalize({ configs: [d.config] }).configs[0];
    return { server, config: cfg, missing: cfg ? [typeof d.config.packName === 'string' && `le pack ${d.config.packName.slice(0, 40)}`, ...cfg.mods.filter(m => !have.has(m.toLowerCase())).map(m => m.split('/').pop())].filter(Boolean) : [] };
  },
  addShare(text) {
    const { server, config: cfg } = api.readShare(text);
    // « FiveM d'origine » existe déjà ici : inutile d'en ajouter un deuxième.
    const same = cfg?.original && data.configs.find(c => c.original);
    if (cfg && !same) { cfg.id = id(); data.configs.push(cfg); }
    const s = { ...server, id: id(), configId: (same || cfg)?.id || null, seconds: 0, lastPlayed: 0, favorite: false };
    data.servers.push(s);
    save();
    monitor();
    return s.id;
  },
  async programList() {
    if (process.platform !== 'win32') return [];
    const out = await new Promise(r => execFile('powershell', ['-NoProfile', '-Command',
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Process | Where-Object { $_.MainWindowTitle } | Group-Object ProcessName | ForEach-Object { [pscustomobject]@{ name=$_.Name; memory=($_.Group | Measure-Object WorkingSet64 -Sum).Sum } } | ConvertTo-Json -Compress'],
    { windowsHide: true, timeout: 15000 }, (_e, o) => r(o)));
    let list = [];
    try { list = [].concat(JSON.parse(out)); } catch { /* aucun programme lisible */ }
    const keep = /^(explorer|orion.*|planque.*|fivem.*|steam.*|gta.*|playgtav|rockstar.*|launcher|socialclub.*|epicgames.*|textinputhost|applicationframehost|systemsettings|shellexperiencehost|taskmgr)$/i;
    return list.filter(p => p && !keep.test(p.name)).map(p => ({ name: `${p.name}.exe`, memory: Number(p.memory) || 0 })).filter(p => PROGRAM.test(p.name));
  },
  setPrograms(list) { data = normalize({ ...data, programs: list }); save(); },
  async cleanSize() {
    const root = needRoot();
    let total = await core.cacheSize(root);
    for (const dir of ['crashes', 'logs']) {
      const d = path.join(root, 'FiveM.app', dir);
      if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) total += fs.statSync(path.join(d, f)).size;
    }
    return total;
  },
  cleanAll: () => cleanAll(),
  services: () => tools.serviceStatus(),
  async report() {
    const text = await buildReport();
    const r = await dialog.showSaveDialog(win, { defaultPath: `rapport-fivem-${new Date().toISOString().slice(0, 10)}.txt`, filters: [{ name: 'Texte', extensions: ['txt'] }] });
    if (r.canceled) return false;
    fs.writeFileSync(r.filePath, '\ufeff' + text);
    return true;
  },
  huntStart(configId, serverId) {
    const c = data.configs.find(x => x.id === configId);
    if (!c?.mods.length) throw new Error('Ce pack n\'a aucun mod à tester.');
    if (!data.servers.some(s => s.id === serverId)) throw new Error('Choisis un serveur pour les tests.');
    data.hunt = { configId, serverId, state: tools.huntStart(c.mods) };
    save();
  },
  huntAnswer(crashed) {
    if (!data.hunt || data.hunt.state.done) return;
    data.hunt.state = tools.huntAnswer(data.hunt.state, !!crashed);
    save();
  },
  huntStop(removeMod) {
    const h = data.hunt, c = h && data.configs.find(x => x.id === h.configId);
    if (removeMod && c && h.state.done?.mod) c.mods = c.mods.filter(m => m !== h.state.done.mod);
    data.hunt = null;
    save();
  },
  gallery: () => Object.fromEntries(core.reshadeState(needRoot()).presets.map(p => [p, { avant: readShot(shotFile(p, 'avant')), apres: readShot(shotFile(p, 'apres')) }])),
  async pickShots(preset) {
    if (!shotKey(preset)) throw new Error('Ce preset n\'existe plus.');
    const r = await dialog.showOpenDialog(win, { title: 'Choisis les deux captures, avant et après', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp'] }] });
    if (r.canceled) return false;
    if (r.filePaths.length !== 2) throw new Error('Choisis exactement deux images : une avant, une après.');
    // ReShade nomme ses captures « Before » et « After ».
    const files = [...r.filePaths].sort((a, b) => /after|apr[eè]s/i.test(path.basename(a)) - /after|apr[eè]s/i.test(path.basename(b)));
    fs.mkdirSync(path.dirname(shotFile(preset, 'avant')), { recursive: true });
    files.forEach((f, i) => {
      const img = nativeImage.createFromPath(f);
      if (img.isEmpty()) throw new Error(`${path.basename(f)} n'est pas une image lisible.`);
      fs.writeFileSync(shotFile(preset, i ? 'apres' : 'avant'), img.resize({ width: Math.min(1280, img.getSize().width) }).toJPEG(82));
    });
    return true;
  },
  swapShots(preset) {
    const [a, b] = [shotFile(preset, 'avant'), shotFile(preset, 'apres')];
    if (!fs.existsSync(a) || !fs.existsSync(b)) return;
    fs.renameSync(a, a + '.tmp'); fs.renameSync(b, a); fs.renameSync(a + '.tmp', b);
  },
  async beforeAfter() { await mustBeClosed(); core.enableBeforeShot(needRoot()); },
  async checkUpdate() {
    if (!config.updateFeed) throw new Error('Les mises à jour ne sont pas encore reliées à un site.');
    return (await findUpdate())?.version || null;
  },
  async installUpdate() {
    if (session) throw new Error('Termine ta partie avant de mettre à jour.');
    if (!EXE) throw new Error('La mise à jour marche seulement avec Orion installé.');
    const found = await findUpdate();
    if (!found && !update?.ready) throw new Error('Tu as déjà la dernière version.');
    if (!update.ready) await fetchUpdate(found);
    tools.installWhenClosed(installer(), true);
    update.installed = true;
    quitting = true;
    app.quit();
  },

  async closeFiveM() { await closeFiveM(); },
  async applyConfig(configId) {
    await mustBeClosed();
    const config = data.configs.find(c => c.id === configId);
    if (!config) throw new Error('Ce pack n\'existe plus.');
    return applyFiles(needRoot(), { ...config, preset: tools.presetAt(config) });
  },
  async pickRoot() {
    const r = await dialog.showOpenDialog(win, { title: 'Dossier qui contient FiveM.exe', properties: ['openDirectory'] });
    if (r.canceled) return false;
    const root = core.resolveRoot(r.filePaths[0]);
    if (!root) throw new Error('Pas de FiveM.exe ni de FiveM.app dans ce dossier.');
    data.root = root;
    core.adoptOldParking(root);
    seedConfigs();
    save();
    return true;
  },
  async pickPack(kind) {
    needRoot();
    const r = await dialog.showOpenDialog(win, kind === 'folder'
      ? { title: 'Choisis le dossier du pack', properties: ['openDirectory'] }
      : { title: 'Choisis l\'archive du pack', properties: ['openFile'], filters: [{ name: 'Archives', extensions: ['zip', 'rar', '7z'] }] });
    return r.canceled ? null : r.filePaths;
  },
  // Chaque pack importé devient une entrée de la liste, prête à être choisie sur un serveur.
  async importPack(sources) {
    const p = await packs.importPack(needRoot(), sources.filter(f => typeof f === 'string' && path.isAbsolute(f)));
    const config = { id: id(), name: p.label.slice(0, 40), mods: [], pack: p.id, enb: true, reshade: !!p.reshade, preset: p.reshade ? p.presets[0] || null : null };
    data.configs.push(config);
    data = normalize(data);
    save();
    return { configId: config.id, refused: p.refused };
  },
  async removeConfig(configId) {
    const c = data.configs.find(x => x.id === configId);
    if (!c) return;
    // Une copie du pack peut encore se servir des mêmes fichiers.
    if (c.pack && core.resolveRoot(data.root) && !data.configs.some(x => x !== c && x.pack === c.pack)) {
      if (packs.activePack(data.root) === c.pack) { await mustBeClosed(); packs.release(data.root); }
      const dir = packs.packDir(data.root, c.pack);
      if (fs.existsSync(dir)) await shell.trashItem(dir);
    }
    data.configs = data.configs.filter(x => x !== c);
    data = normalize(data);
    save();
  },
  async separateReshade() { await mustBeClosed(); core.separateReshade(needRoot()); },
  async importMods(files) {
    const root = needRoot();
    if (!files) {
      const r = await dialog.showOpenDialog(win, {
        title: 'Ajouter des mods', properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Mods FiveM', extensions: ['rpf', 'asi'] }]
      });
      if (r.canceled) return { added: [], refused: [] };
      files = r.filePaths;
    }
    return core.importMods(root, files.filter(f => typeof f === 'string'));
  },
  async trashMod(modId) {
    await mustBeClosed();
    await shell.trashItem(core.modPath(needRoot(), modId));
    for (const c of data.configs) c.mods = c.mods.filter(m => m !== modId);
    save();
  },
  async allowReshade() { await mustBeClosed(); core.acknowledgeReshade(needRoot()); },
  async pickCompanion() {
    const r = await dialog.showOpenDialog(win, {
      title: 'Programme à ouvrir avec ce serveur', properties: ['openFile'],
      filters: [{ name: 'Programmes', extensions: ['exe', 'lnk'] }]
    });
    return r.canceled ? null : r.filePaths[0];
  },
  openFolder(kind) {
    const dir = kind === 'reserve' ? path.join(needRoot(), core.PARKING) : core.activeDir(needRoot(), kind === 'mods' ? 'mods' : 'plugins');
    fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
  },
  openLink(url) {
    // enbdev.com, le site officiel d'ENB, n'est donné qu'en http.
    if (/^(https:\/\/|http:\/\/enbdev\.com\/)/i.test(url)) shell.openExternal(url);
  },
  async exportData() {
    const r = await dialog.showSaveDialog(win, { defaultPath: 'orion-sauvegarde.json', filters: [{ name: 'Sauvegarde', extensions: ['json'] }] });
    if (r.canceled) return false;
    fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2));
    return true;
  },
  async importData() {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Sauvegarde', extensions: ['json'] }] });
    if (r.canceled) return false;
    let raw;
    try { raw = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch { throw new Error('Ce fichier n\'est pas une sauvegarde d\'Orion.'); }
    if (!Array.isArray(raw?.servers)) throw new Error('Ce fichier n\'est pas une sauvegarde d\'Orion.');
    // Une sauvegarde peut venir de quelqu'un d'autre : elle ne choisit ni le dossier ni les programmes à ouvrir.
    raw.servers = raw.servers.map(s => ({ ...s, companion: '' }));
    raw.programs = [];
    const next = { ...normalize(raw), root: data.root, gfxPerso: data.gfxPerso, gfxActive: data.gfxActive };
    fs.copyFileSync(dataFile(), dataFile() + '.avant-import');
    data = next;
    save();
    return true;
  }
};

ipcMain.handle('call', async (e, method, ...args) => {
  if (e.senderFrame !== win.webContents.mainFrame || !Object.hasOwn(api, method)) return { error: 'Action refusée.' };
  try { return { value: await api[method](...args) }; } catch (err) { return { error: err.message }; }
});

/* ---------- Fenêtre et zone de notification ---------- */

// En jeu ou cachée, la page d'Orion est déchargée : plus de 3D, presque plus de mémoire. Elle revient à l'ouverture.
let asleep = false, ready = Promise.resolve(), hiddenAt = 0;
function tell(channel, ...args) {
  if (!win || win.isDestroyed()) return;
  if (asleep) { if (['statuses', 'changed'].includes(channel)) return; wake(); }
  ready.then(() => win.webContents.send(channel, ...args), () => {});
}
async function sleep() {
  if (asleep || !win || (win.isVisible() && !win.isMinimized())) return;
  // Un texte en cours de saisie est enregistré avant.
  await win.webContents.executeJavaScript('document.activeElement?.blur()').catch(() => {});
  await new Promise(r => setTimeout(r, 300));
  if (asleep || (win.isVisible() && !win.isMinimized())) return;
  asleep = true;
  await win.loadFile(path.join(__dirname, 'ui', 'veille.html')).catch(() => {});
}
function wake() {
  hiddenAt = 0;
  if (!asleep) return;
  asleep = false;
  ready = win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  ready.catch(() => {});
}
function drowse() {
  if (!win || asleep) return;
  const away = !win.isVisible() || win.isMinimized();
  if (!away) { hiddenAt = 0; return; }
  hiddenAt ||= Date.now();
  if (Date.now() - hiddenAt > (session ? 5000 : 60000)) sleep();
}
// Le jeu passe avant Orion : priorité basse et vérifications espacées.
let monitorTimer = null;
function gameMode(on) {
  try { os.setPriority(on ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_NORMAL); } catch { /* droits insuffisants */ }
  if (on) explore.forget();
  clearInterval(monitorTimer);
  monitorTimer = setInterval(monitor, on ? MONITOR_GAME_MS : MONITOR_MS);
}

const icon = () => nativeImage.createFromPath(path.join(__dirname, 'ui', 'icon.png'));

function buildTray() {
  if (!tray) return;
  const servers = [...data.servers].sort((a, b) => b.favorite - a.favorite || b.lastPlayed - a.lastPlayed).slice(0, 10);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Ouvrir Orion', click: () => win.show() },
    { type: 'separator' },
    ...servers.map(s => ({
      label: `Jouer sur ${s.name.replace(/&/g, '&&')}`,
      click: () => launchFromOutside(s.id)
    })),
    { type: 'separator' },
    { label: 'Quitter', click: () => { quitting = true; app.quit(); } }
  ]));
}

app.whenReady().then(() => {
  load();
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 1040, minHeight: 640, show: false,
    backgroundColor: '#050813', icon: icon(), title: 'Orion',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.once('ready-to-show', () => {
    const wanted = serverFromArgs(process.argv);
    if (!process.argv.includes('--discret')) win.show();
    if (wanted) launchFromOutside(wanted);
  });
  win.on('close', e => {
    if (quitting || !data.settings.stay) return;
    e.preventDefault();
    win.hide();
    if (!data.settings.stayTold) {
      data.settings.stayTold = true;
      save();
      notify('Orion reste ouvert', 'Il surveille tes serveurs depuis l\'icône près de l\'horloge.');
    }
  });
  ready = win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  for (const e of ['show', 'restore', 'focus']) win.on(e, wake);
  setInterval(drowse, 5000);
  tray = new Tray(icon().resize({ width: 16, height: 16 }));
  tray.setToolTip('Orion');
  tray.on('click', () => win.show());
  buildTray();
  tray.on('balloon-click', () => { win.show(); if (balloonServer) tell('open-server', balloonServer); });
  setInterval(tick, POLL_MS);
  gameMode(false);
  monitor();
  setInterval(reminders, 30000);
  setInterval(checkWaiting, 15000);
  autoClean();
  setInterval(autoClean, 3600000);
  // Réécrit à chaque démarrage : l'exe a pu être déplacé ou renommé.
  if (EXE && data.settings.startup) app.setLoginItemSettings({ openAtLogin: true, path: EXE, args: ['--discret'] });
  try { repairDesktopLinks(); } catch { /* Bureau inaccessible */ }
  // Le reste attend que la fenêtre soit affichée : l'installateur déjà passé est effacé, puis on cherche la suite.
  setTimeout(() => fs.promises.rm(path.dirname(installer()), { recursive: true, force: true }).catch(() => {}).then(autoUpdate), process.argv.includes('--discret') ? 60000 : 8000);
  setInterval(autoUpdate, 6 * 3600000);
});
app.on('second-instance', (_e, argv) => {
  if (!win) return;
  const wanted = serverFromArgs(argv);
  if (wanted) return launchFromOutside(wanted);
  win.show(); win.restore(); win.focus();
});
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  discord.clear();
  // Une mise à jour déjà téléchargée s'installe en quittant.
  if (update?.ready && !update.installed) tools.installWhenClosed(installer(), false);
});
app.on('window-all-closed', () => app.quit());
