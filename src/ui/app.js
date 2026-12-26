const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const call = window.orion.call;

let state, page = 'play', serverId = null, configId = null, characterId = null, launching = false;
let importing = false;
let services = null, cleanSize = null, gallery = null;
const charts = new Map(); // serveur -> relevés d'affluence

/* ---------- Outils ---------- */

function toast(text, bad) {
  const el = document.createElement('div');
  el.className = 'toast' + (bad ? ' bad' : '');
  el.textContent = text;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), bad ? 8000 : 4000);
}
setInterval(() => { if (page === 'play' && state && !busy()) render(); }, 60000); // heure du prochain reboot

// Exécute une action, affiche l'erreur s'il y en a une, puis redessine.
async function run(fn) {
  try { await fn(); } catch (e) { toast(e.message, true); }
  await refresh();
}
async function refresh() {
  state = await call('state');
  render();
  prompts();
}

// Questions affichées d'elles-mêmes, une à la fois, jamais pendant une partie ou une saisie.
let shortcutSeen = false, updateSeen = null;
function prompts() {
  if ($('dialog[open]') || launching || state.playing || document.activeElement?.matches('#page input[type=text], #page textarea')) return;
  if (state.askShortcut && !shortcutSeen) { shortcutSeen = true; return shortcutDialog(); }
  if (state.update && updateSeen !== state.update.version) { updateSeen = state.update.version; updateScreen(state.update); }
}
function shortcutDialog() {
  openDialog(`<h2>Mettre Orion sur le Bureau ?</h2><p>Un raccourci te permettra d'ouvrir Orion sans rechercher le fichier Orion.exe.</p>
    <div class="row foot"><button type="button" class="btn quiet" id="noShortcut">Non merci</button><button class="btn primary">Créer le raccourci</button></div>`,
    async () => { await call('appShortcut', true); toast('Raccourci ajouté sur le Bureau'); setTimeout(refresh); });
  $('#noShortcut').onclick = async () => { $('#dialog').close(); await call('appShortcut', false); refresh(); };
}
function updateScreen(u) {
  const d = $('#maj');
  d.innerHTML = `<img src="icon.png" alt=""><p class="kicker">Mise à jour disponible</p><h2>Orion ${esc(u.version)}</h2><p class="notes">${esc(u.notes)}</p>
    <button class="btn primary" id="majYes">Mettre à jour maintenant</button><button class="btn quiet" id="majNo">Plus tard</button><p class="muted" id="majInfo" role="status">Orion se ferme, puis se rouvre tout seul.</p>`;
  $('#majNo').onclick = () => d.close();
  $('#majYes').onclick = async () => {
    const buttons = d.querySelectorAll('button');
    buttons.forEach(b => { b.disabled = true; });
    $('#majYes').textContent = 'Mise à jour en cours…';
    $('#majInfo').textContent = 'Le téléchargement peut prendre une minute ou deux. Ne ferme pas Orion.';
    try { await call('installUpdate'); } catch (e) {
      buttons.forEach(b => { b.disabled = false; });
      $('#majYes').textContent = 'Réessayer';
      $('#majInfo').textContent = e.message;
    }
  };
  if (!d.open) d.showModal();
}

function openDialog(html, onSubmit) {
  const d = $('#dialog');
  d.innerHTML = `<form method="dialog">${html}</form>`;
  $('form', d).onsubmit = async e => {
    e.preventDefault();
    try {
      if ((await onSubmit(new FormData(e.target), e.submitter?.value)) !== false) d.close();
    } catch (err) { toast(err.message, true); }
  };
  $('[data-cancel]', d)?.addEventListener('click', () => d.close());
  d.showModal();
}
const confirmDialog = (title, text, yes, fn) => openDialog(`
  <h2>${esc(title)}</h2><p>${esc(text)}</p>
  <div class="row foot"><button type="button" class="btn quiet" data-cancel>Annuler</button><button class="btn primary">${esc(yes)}</button></div>`,
  async () => { await fn(); await refresh(); });

const size = b => b >= 1e9 ? (b / 1e9).toFixed(1).replace('.', ',') + ' Go' : b >= 1e6 ? Math.round(b / 1e6) + ' Mo' : Math.max(1, Math.round(b / 1e3)) + ' Ko';
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const playtime = s => s < 60 ? '' : s < 3600 ? `${Math.floor(s / 60)} min de jeu` : `${Math.floor(s / 3600)} h ${String(Math.floor(s / 60) % 60).padStart(2, '0')} de jeu`;
const bundle = c => state.packs.find(p => p.id === c?.pack);
const enbOf = c => bundle(c)?.enb || state.reshade?.enb[0];
const reshadeOf = c => bundle(c)?.reshade || (state.reshade?.installed ? state.reshade : null);
const presetsOf = c => [...new Set([...(bundle(c)?.presets || []), ...(state.reshade?.presets || [])])];
const starsOf = c => (c.stars ? `<span class="stars" role="img" aria-label="${c.stars} étoiles sur 5">${'★'.repeat(c.stars)}</span>` : '');
const configSummary = c => {
  if (c.original) return 'Tes propres mods, sans pack';
  const b = bundle(c), n = c.mods.length + (b?.textures.length || 0);
  return [c.enb && enbOf(c) && 'ENB', c.reshade && 'ReShade', n && plural(n, 'mod'), b?.citizen && 'visuels du jeu'].filter(Boolean).join(', ') || 'Rien d\'ajouté';
};
const presetName = p => p.split('/').pop().replace(/\.(ini|txt)$/i, '');
const byId = (list, id) => state[list].find(x => x.id === id);
const manual = () => state.servers.some(s => s.order != null);
const sortedServers = () => [...state.servers].sort((a, b) => manual() ? (a.order ?? 1e9) - (b.order ?? 1e9) || a.name.localeCompare(b.name) : b.favorite - a.favorite || b.lastPlayed - a.lastPlayed || a.name.localeCompare(b.name));

const statusOf = s => state.statuses[s.address];
const clock = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const day = t => new Date(t).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const GFX_NAMES = { fps: 'FPS', equilibre: 'Équilibré', beau: 'Beau' };
const options = (list, current) => list.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(current ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('');
const busy = () => $('#dialog').open || document.activeElement?.matches('select, input[type=text], textarea');

window.orion.on('statuses', v => {
  if (!state) return;
  state.statuses = v;
  charts.clear();
  if (['play', 'pseudos'].includes(page) && !busy()) render();
});

/* ---------- Pages ---------- */

// Redessiner pendant qu'un bouton est enfoncé ferait perdre le clic : on attend qu'il soit relâché.
let pressed = false, late = false;
const letGo = () => { pressed = false; if (late) render(); };
document.addEventListener('pointerdown', e => { pressed = !!e.target.closest?.('button'); }, true);
for (const name of ['pointerup', 'pointercancel']) document.addEventListener(name, () => setTimeout(letGo), true);
window.addEventListener('blur', letGo);

function render() {
  late = pressed;
  if (pressed) return;
  document.documentElement.dataset.accent = state.settings.accent;
  document.querySelectorAll('#nav button').forEach(b => b.toggleAttribute('aria-current', b.dataset.page === (page === 'gallery' ? 'configs' : page)));
  const main = $('#page');
  const scroll = $('.scroll, .stack', main)?.scrollTop, open = [...main.querySelectorAll('details[open][data-key]')].map(d => d.dataset.key), focus = document.activeElement?.dataset?.key;
  const moved = main.dataset.page !== page;
  main.dataset.page = page;
  main.className = ['play', 'configs', 'characters'].includes(page) ? page : 'single';
  document.body.classList.toggle('ingame', !!state.playing);
  $('#update').innerHTML = updateBar();
  main.innerHTML = { play: playPage, configs: configsPage, characters: charactersPage, pseudos: pseudosPage, history: historyPage, explore: explorePage, repair: repairPage, gallery: galleryPage, settings: settingsPage }[page]();
  for (const k of open) main.querySelector(`details[data-key="${CSS.escape(k)}"]`)?.setAttribute('open', '');
  if (scroll && !moved && $('.scroll, .stack', main)) $('.scroll, .stack', main).scrollTop = scroll;
  if (focus) main.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus();
  syncPlanet();
  afterRender();
}

// La planète suit la page ouverte, le serveur choisi et la partie en cours.
const VIEWS = { explore: 'los-santos', configs: 'vice-city', gallery: 'vice-city', characters: 'san-fierro', pseudos: 'cayo-perico', history: 'las-venturas', repair: 'north-yankton', settings: 'liberty-city' };
const CITIES = { 'los-santos': 'Los Santos', 'vice-city': 'Vice City', 'liberty-city': 'Liberty City', 'las-venturas': 'Las Venturas', 'san-fierro': 'San Fierro', 'north-yankton': 'North Yankton', 'cayo-perico': 'Cayo Perico' };
// La bande que l'interface laisse libre : c'est là que se place la planète.
function freeSpace() {
  const left = $('#side').getBoundingClientRect().right;
  if (looking) return { x0: left, x1: innerWidth };
  const kids = [...$('#page').children].map(k => k.getBoundingClientRect());
  if (page === 'play' && kids.length > 1) return { x0: Math.round(kids[0].right), x1: Math.round(kids[1].left) };
  return { x0: Math.round(Math.max(left, ...kids.map(k => k.right))), x1: innerWidth };
}
// Cache les panneaux pour profiter de la planète.
let looking = false;
function look(on) {
  looking = on;
  document.body.classList.toggle('looking', on);
  $('#look').setAttribute('aria-pressed', on);
  syncPlanet();
}
// La 3D se charge après l'interface : la fenêtre s'ouvre sans l'attendre.
let planetAsked = false;
function loadPlanet() {
  if (planetAsked || !state.settings.planet || state.playing) return;
  planetAsked = true;
  const s = document.createElement('script');
  s.src = 'scene.js';
  s.onload = () => bootPlanet();
  s.onerror = () => { window.planet = null; planetError = 'fichier de la planète illisible'; syncPlanet(); };
  setTimeout(() => document.body.append(s), 60);
}
// La 3D peut échouer au démarrage : on réessaie trois fois, puis le bouton Planète permet de relancer.
let planetError = '';
function bootPlanet(tries = 0) {
  if (tries) { // une toile déjà refusée ne peut pas resservir
    const old = $('#sky'), fresh = old.cloneNode();
    fresh.hidden = false;
    old.replaceWith(fresh); $('#labels').replaceChildren();
  }
  try {
    window.planet = window.startPlanet(tries > 0);
    window.planet.onSelect(id => { look(false); actions.server(id); });
    planetError = '';
  } catch (e) {
    window.planet = null; planetError = e.message;
    console.warn('3D indisponible', e.message);
    if (tries < 3) setTimeout(() => bootPlanet(tries + 1), 1500 * (tries + 1));
  }
  syncPlanet();
  if (page === 'settings' && !busy()) render();
}
async function planetButton() {
  if (!state.settings.planet) { await run(() => call('setting', 'planet', true)); return; }
  if (window.planet !== null) return look(!looking);
  bootPlanet(3);
  if (planetError) toast(`La 3D ne démarre pas sur ce PC : ${planetError}`, true);
}
function syncPlanet() {
  loadPlanet();
  const hiddenPlanet = !state.settings.planet || window.planet === null;
  if (hiddenPlanet && looking) look(false);
  document.body.classList.toggle('no-planet', hiddenPlanet);
  $('#look span').textContent = hiddenPlanet ? 'Afficher la planète' : 'Planète';
  $('#look').title = hiddenPlanet ? 'Afficher la planète 3D' : 'Cacher les panneaux (Échap pour revenir)';
  window.planet?.update({
    servers: state.servers.map(s => ({ id: s.id, universe: s.universe, online: !!statusOf(s)?.online, label: s.name + (statusOf(s)?.online ? `, ${plural(statusOf(s).players, 'joueur')}` : '') })),
    selected: serverId, page: page === 'play' ? 'play' : page, view: VIEWS[page], space: freeSpace(), on: state.settings.planet, busy: !!state.playing, sky: state.settings.sky, quality: state.settings.quality
  });
}

function updateBar() {
  const u = state.update;
  if (!u) return '';
  return `<p><b>Orion ${esc(u.version)} est ${u.ready ? 'prête' : 'disponible'}.</b> ${esc(u.notes)}</p><button class="btn primary" data-do="installUpdate">Mettre à jour</button>`;
}

const missingRoot = () => state.rootOk ? '' : `<div class="alert"><p>FiveM est introuvable sur ce PC. Indique le dossier qui contient FiveM.exe.</p><button class="btn" data-do="pickRoot">Choisir le dossier</button></div>`;

function reshadeAlert(c) {
  const version = reshadeOf(c)?.version, major = parseInt(version, 10);
  if (!c?.reshade || !version) return '';
  if (/^5\.9\.0/.test(version)) return `<div class="alert"><p>Cette version de ReShade (5.9.0) est bloquée par FiveM car elle fait planter le jeu. Installe une version plus récente.</p></div>`;
  if (!(major >= 5) || state.reshade?.acked) return '';
  return `<div class="alert"><p>FiveM bloque ReShade ${esc(version)} par défaut, car les versions 5 et plus peuvent faire planter le jeu. Tu peux l'autoriser à tes risques.</p><button class="btn" data-do="allowReshade">Autoriser ReShade</button></div>`;
}
function enbAlert(c) {
  const b = bundle(c), e = enbOf(c);
  if (!c?.enb) return '';
  if (b?.enbMissing && !e) return `<div class="alert"><p>Ce pack contient les réglages ENB, mais pas ENB lui-même. Télécharge-le sur enbdev.com, puis mets d3d11.dll et d3dcompiler_46e.dll dans le dossier plugins de FiveM.</p><div class="row"><button class="btn" data-do="enbSite">Ouvrir enbdev.com</button><button class="btn quiet" data-do="folder" data-id="plugins">Dossier plugins</button></div></div>`;
  if (e?.blocked) return `<div class="alert"><p>FiveM refuse cette version d'ENB${e.version ? ` (${esc(e.version)})` : ''}. Il faut la 0.3.8.7 ou plus récente, sauf celles de 2019.</p></div>`;
  const clash = e && c.reshade && !b?.reshade && state.reshade?.dlls.some(d => d.name.toLowerCase() === 'd3d11.dll');
  return clash ? `<div class="alert"><p>ENB et ReShade utilisent tous les deux d3d11.dll : un seul des deux marchera. Orion peut renommer celui de ReShade en dxgi.dll.</p><button class="btn" data-do="separateReshade">Les faire marcher ensemble</button></div>` : '';
}

// Le logo du serveur, ou ses initiales sur la couleur de sa ville
const broken = new Set(); // images qui n'ont pas pu être chargées
document.addEventListener('error', e => { if (e.target.matches?.('.logo, .banner')) { broken.add(e.target.getAttribute('src')); render(); } }, true);
const logo = s => {
  const icon = statusOf(s)?.icon;
  if (icon && !broken.has(icon)) return `<img class="logo" src="${esc(icon)}" alt="">`;
  const letters = s.name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  return `<span class="logo" data-city="${s.universe}" aria-hidden="true">${esc(letters || '?')}</span>`;
};

function playPage() {
  const servers = sortedServers();
  if (!byId('servers', serverId)) serverId = servers[0]?.id || null;
  const item = s => {
    const st = statusOf(s), p = byId('pseudos', s.pseudoId);
    return `<button class="item" data-do="server" draggable="true" data-id="${s.id}" data-key="s${s.id}" ${s.id === serverId ? 'aria-current="true"' : ''}>
      ${logo(s)}<span class="name"><i class="star${st?.online ? ' on' : ''}"></i>${esc(s.name)}${s.favorite ? '<svg class="fav" viewBox="0 0 16 16" role="img" aria-label="Favori"><path d="M8 1l2.1 4.6 4.9.6-3.6 3.4.9 5L8 12.2 3.7 14.6l.9-5L1 6.2l4.9-.6z"/></svg>' : ''}</span>
      <span class="count">${st?.online ? `${st.players}/${st.max}` : ''}</span>
      <span class="sub">${st?.friends.length ? `<b class="friend">${esc(st.friends.join(', '))}</b>` : esc([p?.name, byId('configs', s.configId)?.name].filter(Boolean).join(', ') || 'Pseudo et pack inchangés')}</span></button>`;
  };
  const folders = [...new Set(servers.map(s => s.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const loose = servers.filter(s => !s.folder).map(item).join('');
  const rail = loose + folders.map(f => `<h3>${esc(f)}</h3>${servers.filter(s => s.folder === f).map(item).join('')}`).join('');
  return `<aside class="rail">${rail}<button class="btn" data-do="editServer">Ajouter un serveur</button><button class="btn quiet" data-do="favorites" ${state.rootOk ? '' : 'disabled'}>Importer mes favoris FiveM</button><button class="btn quiet" data-do="addShare">Coller un code de partage</button>${manual() ? '<button class="btn quiet" data-do="autoOrder">Trier automatiquement</button>' : ''}</aside>${serverDetail()}`;
}

function statusLine(s) {
  const st = statusOf(s);
  if (!st) return 'Vérification du serveur…';
  if (!st.online) return 'Statut indisponible. Le serveur est éteint ou masque ses infos.';
  return `${plural(st.players, 'joueur')} sur ${st.max}${st.ping != null ? `, réponse en ${st.ping} ms` : ''}`;
}
function rebootLine(s) {
  const now = new Date();
  const next = s.reboots.split(', ').filter(Boolean).flatMap(t => [0, 1].map(d => {
    const [h, m] = t.split(':').map(Number);
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + d, h, m);
  })).filter(d => d > now).sort((a, b) => a - b)[0];
  if (!next) return '';
  const min = Math.round((next - now) / 60000);
  return `Prochain reboot à ${clock(next)}, dans ${min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`}`;
}

function pureAlert(s, c) {
  const pure = statusOf(s)?.pure;
  if (!pure || !c || !(c.mods.length || c.pack)) return '';
  return `<div class="alert"><p>${pure >= 2
    ? 'Ce serveur interdit les fichiers modifiés : tes textures, plugins et visuels peuvent être ignorés ou te bloquer à la connexion.'
    : 'Ce serveur limite les fichiers modifiés : une partie de ton pack peut être ignorée ou te bloquer à la connexion.'}</p></div>`;
}

function crowd(s) {
  const st = statusOf(s);
  if (state.waiting === s.id) return `<div class="wait"><p><b>${st?.online ? 'J\'attends une place.' : 'J\'attends que le serveur réponde.'}</b> FiveM se lancera tout seul.</p><button class="btn" data-do="stopWait" data-key="wait">Arrêter</button></div>`;
  if (!st) return '';
  const full = st.online && st.max && st.players >= st.max;
  const bar = st.online && st.max ? `<div class="crowd"><progress max="${st.max}" value="${Math.min(st.players, st.max)}" aria-label="Places prises"></progress>${st.listed ? '<button class="btn quiet" data-do="players" data-key="players">Voir les joueurs</button>' : ''}</div>` : '';
  return bar + (full || !st.online ? `<div class="wait"><p>${full ? 'Le serveur est plein.' : ''}</p><button class="btn" data-do="wait" data-key="wait" ${state.rootOk && !state.playing ? '' : 'disabled'}>${full ? 'Attendre une place' : 'Jouer dès qu\'il répond'}</button></div>` : '');
}

// Premier démarrage : trois étapes, cochées au fur et à mesure
function welcome() {
  const step = (done, title, text, button) => `<li class="${done ? 'done' : ''}"><div><b>${title}</b><p class="muted">${text}</p></div>${done ? '<span class="ok">Fait</span>' : button}</li>`;
  return `<section class="detail"><div class="scroll"><div><h1>Prêt à décoller</h1><p class="muted">Trois étapes, et tu n'auras plus qu'à cliquer sur Jouer.</p></div><ol class="steps">
    ${step(state.rootOk, 'Trouver FiveM', state.rootOk ? esc(state.root) : 'Indique le dossier qui contient FiveM.exe.', '<button class="btn" data-do="pickRoot">Choisir</button>')}
    ${step(state.pseudos.length, 'Choisir un pseudo', state.pseudos.length ? esc(state.pseudos[0].name) : 'Tu pourras en changer selon le serveur.', '<button class="btn" data-do="editPseudo">Ajouter un pseudo</button>')}
    ${step(false, 'Ajouter un serveur', 'Avec son lien cfx.re ou son adresse IP.', '<button class="btn primary" data-do="editServer">Ajouter un serveur</button>')}</ol>
    <p class="muted">Un ami utilise déjà Orion ? Demande-lui son code de partage, puis clique à gauche sur Coller un code de partage.</p></div></section>`;
}

function serverDetail() {
  const s = byId('servers', serverId);
  if (!s) return welcome();
  const p = byId('pseudos', s.pseudoId), c = byId('configs', s.configId);
  const playing = state.playing === s.id, banner = statusOf(s)?.banner;
  const choice = (id, name, sub) => `<button class="choice" data-do="useConfig" data-id="${id || ''}" data-key="c${id || ''}" aria-pressed="${(s.configId || '') === (id || '')}"><b>${esc(name)}</b><span>${esc(sub)}</span></button>`;
  return `<section class="detail"><div class="scroll">
    ${missingRoot()}${banner && !broken.has(banner) ? `<img class="banner" src="${esc(banner)}" alt="">` : ''}
    <div class="top"><div class="title">${logo(s)}<div><h1 class="${s.name.length > 22 ? 'long' : ''}">${esc(s.name)}</h1><p class="status muted">${esc(statusLine(s))}</p></div></div><div>
      ${crowd(s)}${s.reboots ? `<p class="muted">${esc(rebootLine(s))}</p>` : ''}
      ${statusOf(s)?.friends.length ? `<p class="friend">En ligne : ${esc(statusOf(s).friends.join(', '))}</p>` : ''}</div>
      <div class="row">
        <button class="btn" data-do="favorite" data-key="fav" aria-pressed="${s.favorite}">${s.favorite ? 'Favori' : 'Mettre en favori'}</button>
        ${s.discord || statusOf(s)?.discord ? '<button class="btn" data-do="discord">Discord</button>' : ''}
        <button class="btn" data-do="editServer" data-id="${s.id}">Modifier</button>
      </div></div>
    <div class="callsign"><h2>Pseudo</h2><strong>${esc(p?.name || 'Celui de FiveM')}</strong><span class="hint">Changer</span>
      <select data-change="usePseudo" data-key="pseudo" aria-label="Pseudo sur ce serveur">
        <option value="">Garder le pseudo de FiveM</option>
        ${state.pseudos.map(x => `<option value="${x.id}" ${x.id === s.pseudoId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
        <option value="+">Nouveau pseudo…</option>
      </select></div>
    <div><h2>Pack graphique</h2><div class="choices">
      ${state.configs.map(x => choice(x.id, x.name, configSummary(x))).join('')}
      ${choice('', 'Ne rien changer', 'Garde les fichiers en place')}</div></div>
    ${pureAlert(s, c)}${enbAlert(c)}${reshadeAlert(c)}
    <div><h2>Réglages du jeu</h2><div class="choices"><select class="field" data-change="gfx" data-key="gfx" aria-label="Profil graphique">
      ${options([['', 'Mes réglages du jeu'], ['fps', 'FPS : le plus fluide'], ['equilibre', 'Équilibré'], ['beau', 'Beau : tout au maximum']], s.gfx)}</select></div>
      ${s.gfx && !state.gfxReady ? '<p class="warn">Lance FiveM une première fois : le profil s\'appliquera au lancement suivant.</p>' : ''}
      ${gpu && gpu.profile !== s.gfx ? `<div class="advice"><p>Conseillé pour ta ${esc(gpu.name)} : <b>${GFX_NAMES[gpu.profile]}</b></p><button class="btn" data-do="takeAdvice">Utiliser</button></div>` : ''}</div>
    <div><h2>Ce serveur</h2><label class="line"><input type="checkbox" class="switch" data-change="notifyServer" data-key="notify" ${s.notify ? 'checked' : ''}>M'avertir des retours et des reboots</label>
      ${s.build ? `<p class="muted">Version du jeu : ${esc(s.build)}. Tu seras prévenu si elle change.</p>` : ''}
      <div class="choices"><button class="btn" data-do="compare" ${state.servers.length > 1 ? '' : 'disabled'}>Comparer</button><button class="btn" data-do="resources">Ressources</button><button class="btn" data-do="share">Partager</button><button class="btn" data-do="shortcut">Raccourci sur le Bureau</button></div></div>
    <div><h2>Affluence sur 24 h</h2><div id="chart" data-id="${s.id}"></div></div>
    ${s.note ? `<div><h2>Notes</h2><p class="note">${esc(s.note)}</p></div>` : ''}
  </div>
  <div class="go"><p class="muted">${playing ? 'Partie en cours' : esc([c ? configSummary(c) : 'Fichiers inchangés', c?.reshade && c.preset ? `preset ${presetName(c.preset)}` : '', s.gfx && `graphismes ${GFX_NAMES[s.gfx]}`, playtime(s.seconds)].filter(Boolean).join(', '))}</p>
    <button class="btn primary" data-do="play" data-key="play" ${launching || !state.rootOk ? 'disabled' : ''}>${launching ? 'Préparation…' : 'Jouer'}</button></div></section>`;
}

function configsPage() {
  if (!byId('configs', configId)) configId = state.configs[0]?.id || null;
  const c = byId('configs', configId), off = state.rootOk && !importing ? '' : 'disabled';
  const rail = state.configs.map(x => `<button class="item" data-do="config" data-id="${x.id}" data-key="k${x.id}" ${x.id === configId ? 'aria-current="true"' : ''}><span class="name">${esc(x.name)} ${starsOf(x)}</span><span class="sub">${esc(configSummary(x))}</span></button>`).join('');
  const aside = `<aside class="rail">${rail}<button class="btn" data-do="importPack" data-id="folder" ${off}>${importing ? 'Import en cours…' : 'Importer un dossier'}</button><button class="btn" data-do="importPack" data-id="archive" ${off}>Importer une archive</button><button class="btn quiet" data-do="newConfig">Pack vide</button></aside>`;
  if (!c) return `${aside}<section class="detail"><div class="empty">${missingRoot()}<h1>Aucun pack</h1><p class="muted">Glisse ici le dossier ou l'archive d'un pack graphique FiveM. Orion range l'ENB, ReShade, les textures et les visuels au bon endroit.</p></div></section>`;
  const b = bundle(c), enb = enbOf(c), rs = reshadeOf(c), presets = presetsOf(c);
  const on = new Set(c.mods.map(m => m.toLowerCase()));
  const gone = c.mods.filter(id => !state.mods.some(m => m.id.toLowerCase() === id.toLowerCase()));
  const rows = state.mods.map(m => `<tr><td><input type="checkbox" class="switch" data-change="toggleMod" data-id="${esc(m.id)}" data-key="m${esc(m.id)}" aria-label="${esc(m.name)}" ${on.has(m.id.toLowerCase()) ? 'checked' : ''}></td>
    <td class="file">${esc(m.name)}</td><td class="muted">${m.kind === 'mods' ? 'Texture ou mod' : 'Plugin'}</td><td class="num">${size(m.size)}</td>
    <td><button class="btn quiet" data-do="trashMod" data-id="${esc(m.id)}">Supprimer</button></td></tr>`).join('');
  const used = state.servers.filter(s => s.configId === c.id).map(s => s.name);
  return `${aside}<section class="detail"><div class="scroll">
    ${missingRoot()}
    <div><input type="text" class="title-input" data-change="renameConfig" data-key="cname" aria-label="Nom du pack" maxlength="40" value="${esc(c.name)}">
      <p class="muted">${used.length ? `Utilisé sur ${esc(used.join(', '))}` : 'Utilisé sur aucun serveur pour le moment'}</p>
      <div class="rate" role="group" aria-label="Ma note">${[1, 2, 3, 4, 5].map(n => `<button data-do="rate" data-id="${n}" data-key="r${n}" aria-label="${plural(n, 'étoile')}" aria-pressed="${c.stars === n}" class="${n <= c.stars ? 'on' : ''}">★</button>`).join('')}</div></div>
    ${packPhotos(c)}
    ${c.pack && !b ? '<div class="alert"><p>Les fichiers de ce pack ont disparu du disque. Importe-le à nouveau.</p></div>' : ''}
    ${b ? `<div><h2>Contenu du pack</h2><p class="muted sentence">${esc([b.enb && `ENB ${b.enb.version}`, b.reshade && `ReShade ${b.reshade.version}`, b.presets.length && plural(b.presets.length, 'preset'), b.textures.length && `textures et mods : ${b.textures.join(', ')}`, b.citizen && `${plural(b.citizen, 'fichier')} de visuels (dossier citizen)`].filter(Boolean).join('. ') || `${b.files} fichiers`)}. ${size(b.size)}.</p></div>` : ''}
    ${c.original ? '<p>Retire le pack en place et remet tes propres mods, ton ENB et ton ReShade comme avant.</p>' : `<div class="switches"><h2>ENB et ReShade</h2>
      ${enb ? `<label class="line"><input type="checkbox" class="switch" data-change="toggleEnb" data-key="enb" ${c.enb ? 'checked' : ''}>Activer ENB ${esc(enb.version)}</label>` : ''}
      ${rs ? `<div class="row"><label class="line"><input type="checkbox" class="switch" data-change="toggleReshade" data-key="rs" ${c.reshade ? 'checked' : ''}>Activer ReShade ${esc(rs.version || '')}</label>
      ${c.reshade ? `<select class="field" data-change="preset" data-key="preset" aria-label="Preset ReShade"><option value="">Garder le dernier preset utilisé</option>
        ${[...new Set([...presets, ...(c.preset ? [c.preset] : [])])].map(p => `<option value="${esc(p)}" ${p === c.preset ? 'selected' : ''}>${esc(presetName(p))}${presets.includes(p) ? '' : ' (introuvable)'}</option>`).join('')}</select><button class="btn" data-do="gallery">Galerie des presets</button></div><div class="row"><label class="line">La nuit, de 20 h à 7 h<select class="field" data-change="presetNight" data-key="night">${options([['', 'Le même preset'], ...presets.map(p => [p, presetName(p)])], c.presetNight)}</select></label>` : ''}</div>` : ''}
      ${enb || rs ? '' : '<p class="muted">Ni ENB ni ReShade ici. Importe un pack qui en contient, ou installe-les dans le dossier plugins de FiveM.</p><div><button class="btn" data-do="folder" data-id="plugins">Ouvrir le dossier plugins</button></div>'}</div>
    ${enbAlert(c)}${reshadeAlert(c)}${enbPanel(c)}
    <div><div class="row spread"><h2>Textures et mods ajoutés à la main</h2><button class="btn" data-do="importMods" ${state.rootOk ? '' : 'disabled'}>Ajouter des fichiers</button></div>
      ${rows ? `<table>${rows}</table>` : '<p class="muted">Aucun fichier. Glisse des .rpf ou .asi seuls dans cette fenêtre pour les ajouter à ce pack.</p>'}
      ${gone.length ? `<p class="warn">Introuvables sur le disque : ${esc(gone.map(g => g.split('/').pop()).join(', '))}</p>` : ''}</div>`}
    <label class="noted"><h2>Ma note sur ce pack</h2><textarea data-change="packNote" data-key="pnote" maxlength="1000" placeholder="Beau la nuit, mais 10 FPS de moins">${esc(c.note)}</textarea></label>
    <div><h2>Gérer ce pack</h2><div class="choices">${b ? `<button class="btn" data-do="updatePack">Installer une nouvelle version</button><button class="btn" data-do="combine" ${state.configs.some(x => x.pack && x.pack !== c.pack) ? '' : 'disabled'}>Combiner avec un autre</button>` : ''}
      <button class="btn" data-do="copyConfig">Dupliquer</button><button class="btn quiet" data-do="removeConfig">Supprimer</button></div></div>
  </div><div class="go"><p class="muted">${c.original ? '' : esc(configSummary(c))}</p>
    <button class="btn" data-do="applyConfig" ${state.rootOk ? '' : 'disabled'}>Appliquer sans jouer</button></div></section>`;
}

function pseudosPage() {
  return `<div class="stack"><h1>Pseudos et amis</h1><h2>Mes pseudos</h2>
    ${state.pseudos.length ? `<table>${state.pseudos.map(p => {
      const used = state.servers.filter(s => s.pseudoId === p.id).map(s => s.name).join(', ');
      return `<tr><td class="file"><b>${esc(p.name)}</b><br><span class="muted">${esc([p.note, used && `Utilisé sur ${used}`].filter(Boolean).join('. ') || 'Utilisé sur aucun serveur')}</span></td>
        <td><button class="btn quiet" data-do="editPseudo" data-id="${p.id}">Modifier</button><button class="btn quiet" data-do="removePseudo" data-id="${p.id}">Supprimer</button></td></tr>`;
    }).join('')}</table>` : '<p class="muted">Enregistre les noms que tu utilises, puis choisis lequel prendre sur chaque serveur.</p>'}
    <div><button class="btn primary" data-do="editPseudo">Ajouter un pseudo</button></div>
    <p class="muted">Si Steam est ouvert ou si un pseudo est déjà écrit dans les réglages de FiveM, FiveM peut le garder à la place du tien. Certains serveurs utilisent aussi le nom de ton personnage.</p>
    <h2>Mes amis</h2>
    ${state.friends.length ? `<table>${state.friends.map(f => {
      const there = sortedServers().filter(s => statusOf(s)?.friends.includes(f.name)), where = there[0], on = there.map(s => s.name).join(', ');
      return `<tr><td class="file"><b>${esc(f.name)}</b><br><span class="${on ? 'friend' : 'muted'}">${esc(on ? `Sur ${on}` : 'Pas vu sur tes serveurs')}</span></td><td>${where ? `<button class="btn primary" data-do="joinFriend" data-id="${where.id}" ${state.rootOk ? '' : 'disabled'}>Rejoindre</button>` : ''}<button class="btn quiet" data-do="removeFriend" data-id="${f.id}">Retirer</button></td></tr>`;
    }).join('')}</table>` : ''}
    <p class="muted">Écris le nom qu'ils utilisent sur FiveM. Tu es prévenu quand ils arrivent sur un de tes serveurs, sauf si les noms sont masqués. FiveM les masque sur les liens cfx.re : si tu connais l'adresse IP du serveur, utilise-la à la place.</p>
    <div><button class="btn" data-do="addFriend">Ajouter un ami</button></div></div>`;
}

function charactersPage() {
  if (!byId('characters', characterId)) characterId = state.characters[0]?.id || null;
  const c = byId('characters', characterId);
  const rail = state.characters.map(x => `<button class="item" data-do="character" data-id="${x.id}" data-key="p${x.id}" ${x.id === characterId ? 'aria-current="true"' : ''}><span class="name">${esc(x.name)}</span><span class="sub">${esc([x.job, byId('servers', x.serverId)?.name].filter(Boolean).join(', ') || 'Fiche à remplir')}</span></button>`).join('');
  const aside = `<aside class="rail">${rail}<button class="btn" data-do="newCharacter">Nouveau personnage</button></aside>`;
  if (!c) return `${aside}<section class="detail"><div class="empty"><h1>Aucun personnage</h1><p class="muted">Garde ici l'histoire, le métier, le numéro et les relations de chacun de tes personnages RP.</p><button class="btn primary" data-do="newCharacter">Créer un personnage</button></div></section>`;
  const field = (k, label, hint) => `<label>${label}<input type="text" data-change="character" data-field="${k}" data-key="f${k}" placeholder="${hint}" value="${esc(c[k])}"></label>`;
  const area = (k, label, hint) => `<label>${label}<textarea data-change="character" data-field="${k}" data-key="f${k}" placeholder="${hint}">${esc(c[k])}</textarea></label>`;
  return `${aside}<section class="detail"><div class="scroll form">
    <input type="text" class="title-input" data-change="character" data-field="name" data-key="fname" aria-label="Nom du personnage" maxlength="60" value="${esc(c.name)}">
    <div class="fields"><label>Serveur<select class="field" data-change="character" data-field="serverId" data-key="fserver">${options([['', 'Aucun'], ...state.servers.map(s => [s.id, s.name])], c.serverId)}</select></label>
      ${field('job', 'Métier', 'Mécano, LSPD…')}${field('phone', 'Téléphone', '555-0142')}${field('birth', 'Naissance', '14/07/1989, Marseille')}</div>
    ${area('relations', 'Relations', 'Famille, associés, ennemis, dettes…')}${area('story', 'Histoire', 'D\'où vient ton personnage, ce qu\'il cherche…')}
  </div><div class="go"><p class="muted">Tout est enregistré automatiquement</p><button class="btn quiet" data-do="removeCharacter">Supprimer la fiche</button></div></section>`;
}

// Temps de jeu des 14 derniers jours et serveurs les plus joués
function timePanel() {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() - 13 + i); return { d, key: d.toDateString(), n: 0 }; });
  for (const h of state.history) { const x = days.find(v => v.key === new Date(h.start).toDateString()); if (x) x.n += h.seconds; }
  const total = days.reduce((n, x) => n + x.n, 0), week = days.slice(7).reduce((n, x) => n + x.n, 0);
  if (total < 60) return '';
  const top = Math.max(1, Math.ceil(Math.max(...days.map(x => x.n)) / 3600)), W = 640, H = 170, B = 26, L = 44, slot = (W - L) / 14, y = n => H - B - n / 3600 / top * (H - B - 12);
  const label = n => playtime(n).replace(' de jeu', '') || (n ? 'moins d\'une minute' : 'pas joué');
  const served = [...state.servers].filter(s => s.seconds >= 60).sort((a, b) => b.seconds - a.seconds).slice(0, 5);
  return `<div class="time"><div><h2>14 derniers jours</h2><p class="muted">${week >= 60 ? `${label(week)} sur les 7 derniers jours` : 'Pas joué ces 7 derniers jours'}</p>
    <div class="plot bars"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Temps de jeu par jour. ${esc(days.map(x => `${day(+x.d)} : ${label(x.n)}`).join('. '))}">
      ${[0, top].map(v => `<line class="grid" x1="${L}" x2="${W}" y1="${y(v * 3600)}" y2="${y(v * 3600)}"/><text x="${L - 8}" y="${y(v * 3600) + 4}" text-anchor="end">${v} h</text>`).join('')}
      ${days.map((x, i) => { const cx = L + slot * i + slot / 2, h = H - B - y(x.n); return `<g data-tip="${esc(`${day(+x.d)} : ${label(x.n)}`)}" data-at="${(cx / W * 100).toFixed(1)}"><rect class="hit" x="${L + slot * i}" y="0" width="${slot}" height="${H}"/>${x.n ? `<path class="bar" d="M${cx - 12} ${H - B}v${-Math.max(1, h - 4)}q0 -4 4 -4h16q4 0 4 4v${Math.max(1, h - 4)}z"/>` : ''}${i % 2 ? `<text x="${cx}" y="${H - 6}" text-anchor="middle">${x.d.getDate()}/${x.d.getMonth() + 1}</text>` : ''}</g>`; }).join('')}
    </svg><div class="tip" hidden></div></div></div>
    ${served.length ? `<div><h2>Serveurs les plus joués</h2><ul class="tops">${served.map(s => `<li>${logo(s)}<span>${esc(s.name)}</span><span class="muted">${label(s.seconds)}</span><progress max="${served[0].seconds}" value="${s.seconds}" aria-hidden="true"></progress></li>`).join('')}</ul></div>` : ''}</div>`;
}

function historyPage() {
  const list = [...state.history].reverse(), total = list.reduce((n, h) => n + h.seconds, 0);
  return `<div class="stack wide"><div><h1>Journal</h1><p class="muted">${list.length ? `${plural(list.length, 'partie')}, ${playtime(total) || 'moins d\'une minute de jeu'}` : 'Tes parties lancées depuis Orion apparaîtront ici.'}</p></div>${timePanel()}
    ${list.length ? `<table class="log">${list.slice(0, 200).map(h => `<tr><td>${esc(day(h.start))}, ${clock(h.start)}</td><td class="file"><b>${esc(h.name)}</b></td><td class="muted">${esc([h.pseudo, h.config].filter(Boolean).join(', '))}</td>
      <td class="num">${h.crashed ? '<span class="warn">Crash</span> ' : ''}${esc(playtime(h.seconds).replace(' de jeu', '') || '< 1 min')}</td>
      <td>${byId('servers', h.serverId) ? `<button class="btn quiet" data-do="openServer" data-id="${esc(h.serverId)}">Ouvrir</button>` : ''}</td></tr>`).join('')}</table>` : ''}</div>`;
}

function huntPanel() {
  const h = state.hunt;
  if (!h) {
    const ready = state.configs.filter(c => c.mods.length);
    if (!ready.length || !state.servers.length) return '<p class="muted">Il faut au moins un pack avec des fichiers ajoutés à la main et un serveur enregistré.</p>';
    return `<p class="muted">Orion lance le jeu avec une moitié des mods, puis la moitié de la moitié, jusqu'à trouver le fautif. Compte 4 à 6 lancements pour 20 mods.</p>
      <div class="row choices"><select class="field" id="huntConfig" aria-label="Pack à tester">${options(ready.map(c => [c.id, `${c.name} (${plural(c.mods.length, 'mod')})`]))}</select>
      <select class="field" id="huntServer" aria-label="Serveur pour les tests">${options(sortedServers().map(s => [s.id, s.name]))}</select><button class="btn" data-do="huntStart">Commencer</button></div>`;
  }
  const st = h.state, name = m => m.split('/').pop();
  if (st.done?.innocent) return `<p><b>Tes mods ne sont pas en cause.</b> Le jeu plante aussi sans eux. Vide le cache, essaie sans ReShade, ou préviens l'équipe du serveur.</p><div class="choices"><button class="btn" data-do="huntStop">Terminer</button></div>`;
  if (st.done) return `<p><b>Le fautif est sûrement ${esc(name(st.done.mod))}.</b> Retire-le du pack, puis joue normalement pour confirmer.</p><div class="choices"><button class="btn primary" data-do="huntRemove">Retirer ce mod</button><button class="btn quiet" data-do="huntStop">Le garder</button></div>`;
  return `<p><b>Test ${st.step + 1} : ${st.step ? `${plural(st.testing.length, 'mod')} sur ${st.suspects.length} suspects` : 'sans aucun mod'}</b></p>
    ${st.testing.length ? `<p class="muted">${esc(st.testing.map(name).join(', '))}</p>` : ''}
    <p class="muted">Lance le test et joue assez longtemps pour que le crash ait le temps d'arriver, puis réponds.</p>
    <div class="choices"><button class="btn primary" data-do="huntPlay" ${launching ? 'disabled' : ''}>Lancer le test</button><button class="btn" data-do="huntYes">Ça a planté</button><button class="btn" data-do="huntNo">Tout va bien</button><button class="btn quiet" data-do="huntStop">Abandonner</button></div>`;
}

function repairPage() {
  return `<div class="stack"><h1>Dépannage</h1>${missingRoot()}
    <div><h2>Cache et crashs</h2><p class="muted">Vider règle beaucoup de plantages. Les ressources des serveurs seront retéléchargées à la prochaine connexion.</p>
      <div class="row choices"><button class="btn primary" data-do="cleanAll" ${state.rootOk ? '' : 'disabled'}>Vider le cache et les crashs${cleanSize ? ` (${size(cleanSize)})` : ''}</button>
      <label class="line">Tout seul<select class="field" data-change="setting" data-field="cleanDays" data-key="clean">${options([[0, 'Jamais'], [3, 'Tous les 3 jours'], [7, 'Toutes les semaines'], [14, 'Toutes les 2 semaines'], [30, 'Tous les mois']], state.settings.cleanDays)}</select></label></div>
      ${state.settings.lastClean && state.settings.cleanDays ? `<p class="muted">Prochain vidage à partir du ${esc(day(state.settings.lastClean + state.settings.cleanDays * 86400000))}</p>` : ''}</div>
    <div><h2>Derniers crashs</h2>${state.crashes.length ? `<table>${state.crashes.slice(0, 5).map(c => `<tr><td class="when">${esc(day(c.time))}, ${clock(c.time)}</td><td><b>${esc(c.title)}</b><br><span class="muted">${esc(c.fix)}</span></td></tr>`).join('')}</table>` : '<p class="muted">Aucun crash enregistré.</p>'}
      <div class="row choices"><button class="btn" data-do="report" ${state.rootOk ? '' : 'disabled'}>Créer un rapport pour le support</button>
      <label class="line">Après un crash<select class="field" data-change="setting" data-field="relaunch" data-key="relaunch">${options([['ask', 'Me demander'], ['auto', 'Se reconnecter tout seul'], ['off', 'Ne rien faire']], state.settings.relaunch)}</select></label></div></div>
    <div><h2>Trouver le mod qui fait planter</h2>${huntPanel()}</div>
    <div><h2>État des services</h2>${services ? `<table>${services.map(x => `<tr><td class="file">${esc(x.name)}</td><td class="${x.ok ? 'muted' : 'warn'}">${esc(x.text)}</td></tr>`).join('')}</table>` : '<p class="muted">Vérification…</p>'}
      <div class="choices"><button class="btn" data-do="checkServices">Vérifier à nouveau</button><button class="btn quiet" data-do="rockstar">Page officielle Rockstar et FiveM</button></div></div>
    <div><h2>FiveM bloqué</h2><div class="choices"><button class="btn" data-do="closeFiveM">Forcer la fermeture de FiveM</button></div></div></div>`;
}

function galleryPage() {
  const presets = presetsOf(byId('configs', configId));
  return `<div class="stack wide"><div><h1>Galerie des presets</h1><p class="muted">Compare chaque preset avec et sans effets, pour choisir sans relancer le jeu.</p>
    <div class="choices"><button class="btn" data-do="backConfigs">Retour au pack</button><button class="btn quiet" data-do="beforeAfter">Faire doubler les captures par ReShade</button></div></div>
    ${presets.length ? '' : '<p class="muted">Aucun preset trouvé dans le dossier plugins.</p>'}
    <div class="gallery">${presets.map((p, i) => {
      const g = gallery?.[p], full = g?.avant && g?.apres;
      return `<figure>${full ? `<div class="compare"><img src="${g.apres}" alt="Avec ${esc(presetName(p))}"><img class="before" src="${g.avant}" alt="Sans effets"><input type="range" min="0" max="100" value="50" data-compare aria-label="Comparer avant et après"></div>` : '<div class="compare none"><p class="muted">Pas encore de captures</p></div>'}
        <figcaption><h2>${esc(presetName(p))}</h2><div class="row"><button class="btn" data-do="pickShots" data-id="${i}">${full ? 'Changer les captures' : 'Ajouter deux captures'}</button>${full ? `<button class="btn quiet" data-do="swapShots" data-id="${i}">Inverser</button>` : ''}</div></figcaption></figure>`;
    }).join('')}</div></div>`;
}

const toggle = (key, text) => `<label class="line"><input type="checkbox" class="switch" data-change="setting" data-field="${key}" data-key="t${key}" ${state.settings[key] ? 'checked' : ''}>${text}</label>`;

function settingsPage() {
  return `<div class="stack"><h1>Réglages</h1>
    <div><h2>Dossier de FiveM</h2><p class="${state.rootOk ? 'muted' : 'warn'}">${esc(state.rootOk ? state.root : 'Introuvable')}</p>
      <div class="choices"><button class="btn" data-do="pickRoot">Changer</button><button class="btn" data-do="folder" data-id="mods">Dossier mods</button><button class="btn" data-do="folder" data-id="plugins">Dossier plugins</button><button class="btn" data-do="folder" data-id="reserve">Mods désactivés</button></div></div>
    <div><h2>Couleur</h2><div class="row choices">${[['betelgeuse', 'Bételgeuse'], ['rigel', 'Rigel'], ['nebuleuse', 'Nébuleuse'], ['aurore', 'Aurore']].map(([k, n]) => `<button class="swatch" data-do="accent" data-id="${k}" data-key="a${k}" data-accent="${k}" aria-pressed="${state.settings.accent === k}"><i></i>${n}</button>`).join('')}</div></div>
    <div><h2>Planète</h2><div class="row choices"><label class="line">Ciel<select class="field" data-change="setting" data-field="sky" data-key="sky">${options([['heure', 'Suit l\'heure du PC'], ['jour', 'Toujours le jour'], ['couchant', 'Toujours le coucher de soleil'], ['nuit', 'Toujours la nuit']], state.settings.sky)}</select></label>
      <label class="line">Qualité<select class="field" data-change="setting" data-field="quality" data-key="quality">${options([['belle', 'Belle, avec les ombres'], ['legere', 'Légère, pour un petit PC']], state.settings.quality)}</select></label></div></div>
    <div class="switches"><h2>Launcher</h2>
      ${toggle('planet', 'Afficher la planète 3D (à couper sur un petit PC)')}
      ${state.settings.planet && planetError ? `<p class="warn">La planète n'a pas pu démarrer : ${esc(planetError)}</p>` : ''}
      ${toggle('minimize', 'Réduire Orion quand le jeu démarre')}
      ${toggle('stay', 'Rester près de l\'horloge quand je ferme la fenêtre, pour les alertes et l\'affluence')}
      ${toggle('startup', 'Démarrer avec Windows')}</div>
    <div><h2>Avant de jouer</h2><div class="switches">${toggle('closePrograms', 'Fermer les programmes gourmands')}</div>
      <p class="muted">${state.programs.length ? esc(state.programs.map(p => p.replace(/\.exe$/i, '')).join(', ')) : 'Aucun programme choisi'}</p>
      <div class="row choices"><button class="btn" data-do="programs">Choisir les programmes</button>
      <label class="line">Écran du jeu<select class="field" data-change="setting" data-field="screen" data-key="screen">${options([['', 'Celui du jeu'], ...state.screens.map((n, i) => [i, n])], state.settings.screen)}</select></label></div></div>
    <div><h2>Statut Discord</h2><p class="muted">${state.discordOn ? 'Ton statut affiche le serveur sur lequel tu joues.' : 'Colle l\'identifiant d\'une application créée sur discord.com/developers pour afficher ton serveur dans ton statut.'}</p>
      <input type="text" data-change="setting" data-field="discordId" data-key="discord" placeholder="Identifiant de l'application" aria-label="Identifiant de l'application Discord" value="${esc(state.settings.discordId)}"></div>
    <div><h2>Mises à jour</h2><p class="muted">Tu utilises Orion ${esc(state.version)}.${state.updatesOn ? '' : ' Les mises à jour ne sont pas encore reliées à un site.'}</p>
      <div class="switches">${toggle('autoUpdate', 'Installer les mises à jour toutes seules, en quittant')}</div>
      <div class="choices"><button class="btn" data-do="checkUpdate" ${state.updatesOn ? '' : 'disabled'}>Chercher une mise à jour</button>${state.canShortcut ? '<button class="btn" data-do="appShortcut">Mettre Orion sur le Bureau</button>' : ''}</div></div>
    <div><h2>Sauvegarde</h2><p class="muted">Contient tes serveurs, pseudos, personnages et packs. Les fichiers des packs ne sont pas inclus.</p>
      <div class="choices"><button class="btn" data-do="exportData">Exporter</button><button class="btn" data-do="importData">Importer</button></div></div></div>`;
}

/* ---------- Affluence et galerie ---------- */

async function afterRender() {
  extras();
  document.querySelectorAll('[data-compare]').forEach(el => setCompare(el));
  const box = $('#chart');
  if (box) {
    const id = box.dataset.id;
    if (!charts.has(id)) charts.set(id, await call('samples', id));
    if (box.isConnected) drawChart(box, charts.get(id));
  }
}
const setCompare = el => { el.previousElementSibling.style.clipPath = `inset(0 ${100 - el.value}% 0 0)`; el.style.setProperty('--x', `${el.value}%`); };

function drawChart(box, points) {
  if (points.length < 2) {
    box.innerHTML = '<p class="muted">Orion relève le nombre de joueurs toutes les 10 minutes tant qu\'il est ouvert. La courbe arrive bientôt.</p>';
    return;
  }
  const W = 640, H = 170, L = 44, R = 12, T = 12, B = 26, end = Date.now(), start = end - 24 * 3600000;
  const peak = points.reduce((a, b) => (b[1] > a[1] ? b : a));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find(s => s * 3 >= peak[1]) || Math.ceil(peak[1] / 3000) * 1000, max = step * 3;
  const x = t => L + (t - start) / (end - start) * (W - L - R), y = v => H - B - v / max * (H - T - B);
  // Un trou de plus de 25 min (Orion fermé ou serveur éteint) coupe la ligne.
  const path = points.map((p, i) => `${i && p[0] - points[i - 1][0] < 25 * 60000 ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('');
  const hours = [];
  for (const d = new Date(start); d <= end; d.setHours(d.getHours() + 1)) { d.setMinutes(0, 0, 0); if (d > start && d.getHours() % 6 === 0) hours.push(+d); }
  box.innerHTML = `<p class="muted">Pic à ${clock(peak[0])} avec ${plural(peak[1], 'joueur')}</p>
    <div class="plot"><svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="Nombre de joueurs sur 24 heures. Pic à ${clock(peak[0])} avec ${peak[1]} joueurs.">
      ${[0, 1, 2, 3].map(i => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(i * step)}" y2="${y(i * step)}"/><text x="${L - 8}" y="${y(i * step) + 4}" text-anchor="end">${i * step}</text>`).join('')}
      ${hours.map(t => `<text x="${x(t)}" y="${H - 6}" text-anchor="middle">${new Date(t).getHours()} h</text>`).join('')}
      <path d="${path}"/><g class="cursor" visibility="hidden"><line y1="${T}" y2="${H - B}"/><circle r="5"/></g></svg><div class="tip" hidden></div></div>
    <details><summary>Voir les chiffres</summary><table>${points.filter((_, i) => i % 6 === 0).reverse().map(p => `<tr><td class="when">${clock(p[0])}</td><td>${plural(p[1], 'joueur')}</td></tr>`).join('')}</table></details>`;
  const svg = $('svg', box), cur = $('.cursor', box), tip = $('.tip', box);
  let at = points.length - 1;
  const show = i => {
    at = Math.max(0, Math.min(points.length - 1, i));
    const [t, v] = points[at], px = x(t);
    cur.setAttribute('visibility', 'visible');
    $('line', cur).setAttribute('x1', px); $('line', cur).setAttribute('x2', px);
    $('circle', cur).setAttribute('cx', px); $('circle', cur).setAttribute('cy', y(v));
    tip.hidden = false;
    tip.replaceChildren(Object.assign(document.createElement('b'), { textContent: plural(v, 'joueur') }), ` à ${clock(t)}`);
    tip.style.left = `${Math.min(80, Math.max(12, px / W * 100))}%`;
  };
  const hide = () => { cur.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  svg.onpointermove = e => {
    const r = svg.getBoundingClientRect(), t = start + ((e.clientX - r.left) / r.width * W - L) / (W - L - R) * (end - start);
    show(points.reduce((best, p, i) => (Math.abs(p[0] - t) < Math.abs(points[best][0] - t) ? i : best), 0));
  };
  svg.onpointerleave = hide; svg.onblur = hide; svg.onfocus = () => show(at);
  svg.onkeydown = e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); show(at + d); } };
}

/* ---------- Actions ---------- */

const saveServer = patch => run(() => call('put', 'servers', { ...byId('servers', serverId), ...patch }));
const saveConfig = patch => run(() => call('put', 'configs', { ...byId('configs', configId), ...patch }));

async function play(id, force, hunt) {
  if (launching) return;
  launching = true; render();
  try {
    const r = await call('launch', id, { force, hunt });
    if (r.running) confirmDialog('FiveM est déjà ouvert', 'Il faut le fermer pour changer de pack et de pseudo.', 'Fermer et jouer', () => { play(id, true, hunt); });
    else { r.warnings.forEach(w => toast(w, true)); window.planet?.launch(); takeoff(byId('servers', id), r.steps); }
  } catch (e) { toast(e.message, true); }
  launching = false;
  await refresh();
}

function takeoff(s, steps) {
  const el = $('#takeoff');
  el.innerHTML = `${logo(s)}<strong>${esc(s.name)}</strong><p>${steps.map(x => `<span>${esc(x)}</span>`).join('')}<span>FiveM s'ouvre</span></p>`;
  el.hidden = false;
  clearTimeout(takeoff.timer);
  takeoff.timer = setTimeout(() => { el.hidden = true; }, 4200);
}

async function playersDialog() {
  const s = byId('servers', serverId), names = await call('players', s.id);
  if (!names.length) return toast('Ce serveur ne donne plus sa liste de joueurs.', true);
  const row = n => `<li><span>${esc(n)}</span>${state.friends.some(f => n.toLowerCase().includes(f.name.toLowerCase())) ? '<span class="friend">Ami</span>' : `<button type="button" class="btn quiet" data-friend="${esc(n)}">Ajouter en ami</button>`}</li>`;
  openDialog(`<h2>${plural(names.length, 'joueur')} sur ${esc(s.name)}</h2><input type="text" id="who" placeholder="Chercher un nom" aria-label="Chercher un nom"><ul class="people"></ul>
    <div class="row foot"><button class="btn">Fermer</button></div>`, async () => {});
  const list = $('.people'), show = () => {
    const q = $('#who').value.trim().toLowerCase(), found = names.filter(n => n.toLowerCase().includes(q));
    list.innerHTML = found.map(row).join('') || '<li class="muted">Personne avec ce nom.</li>';
  };
  $('#who').oninput = show; show();
  list.onclick = async e => {
    const n = e.target.dataset.friend;
    if (!n) return;
    try { await call('put', 'friends', { name: n.slice(0, 48) }); state = await call('state'); show(); toast(`${n} est dans tes amis`); } catch (err) { toast(err.message, true); }
  };
}

// Ctrl K : tout faire au clavier
function findDialog() {
  if (!state || $('dialog[open]')) return;
  const go = p => () => $(`#nav [data-page="${p}"]`).click();
  const items = [
    ...sortedServers().map(s => ({ text: `Jouer sur ${s.name}`, side: statusOf(s)?.online ? `${statusOf(s).players}/${statusOf(s).max}` : '', off: !state.rootOk, run: () => { page = 'play'; serverId = s.id; render(); play(s.id); } })),
    ...sortedServers().map(s => ({ text: `Ouvrir ${s.name}`, run: () => actions.openServer(s.id) })),
    ...state.configs.map(c => ({ text: `Pack ${c.name}`, side: configSummary(c), run: () => { page = 'configs'; configId = c.id; refresh(); } })),
    ...[...document.querySelectorAll('#nav button')].map(b => ({ text: b.textContent, side: 'Page', run: go(b.dataset.page) })),
    { text: 'Ajouter un serveur', run: () => serverDialog() }, { text: 'Coller un code de partage', run: shareDialog },
    { text: 'Vider le cache et les crashs', off: !state.rootOk, run: () => actions.cleanAll() }, { text: 'Chercher une mise à jour', off: !state.updatesOn, run: () => actions.checkUpdate() },
    { text: 'Forcer la fermeture de FiveM', run: () => actions.closeFiveM() }
  ].filter(x => !x.off);
  const plain = t => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  let found = items, at = 0;
  // L'action part après la fermeture : elle peut ouvrir sa propre fenêtre.
  const choose = i => { const x = found[i]; if (!x) return; $('#dialog').close(); setTimeout(x.run); };
  openDialog(`<input type="text" id="q" role="combobox" aria-expanded="true" aria-controls="found" aria-label="Rechercher" placeholder="Un serveur, un pack, une action…" autocomplete="off"><ul id="found" role="listbox"></ul>`, async () => { choose(at); return false; });
  const show = () => {
    $('#found').innerHTML = found.slice(0, 9).map((x, i) => `<li role="option" id="o${i}" data-i="${i}" aria-selected="${i === at}"><span>${esc(x.text)}</span><span class="muted">${esc(x.side)}</span></li>`).join('') || '<li class="muted">Rien trouvé.</li>';
    $('#q').setAttribute('aria-activedescendant', `o${at}`);
  };
  $('#q').oninput = e => { const w = plain(e.target.value).split(/\s+/).filter(Boolean); found = items.filter(x => w.every(k => plain(x.text).includes(k))); at = 0; show(); };
  $('#q').onkeydown = e => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key], n = Math.min(9, found.length); if (d && n) { e.preventDefault(); at = (at + d + n) % n; show(); } };
  $('#found').onclick = e => { const li = e.target.closest('[data-i]'); if (li) choose(Number(li.dataset.i)); };
  show();
}

function pseudoDialog(p, after) {
  openDialog(`<h2>${p ? 'Modifier le pseudo' : 'Nouveau pseudo'}</h2>
    <label>Pseudo<input type="text" name="name" maxlength="48" required value="${esc(p?.name)}"></label>
    <label>Note<input type="text" name="note" maxlength="80" placeholder="Perso police, serveur WL…" value="${esc(p?.note)}"></label>
    <div class="row foot"><button type="button" class="btn quiet" data-cancel>Annuler</button><button class="btn primary">Enregistrer</button></div>`,
    async f => { const id = await call('put', 'pseudos', { ...p, name: f.get('name'), note: f.get('note') }); await after?.(id); await refresh(); });
}

function serverDialog(s) {
  let companion = s?.companion || '';
  openDialog(`<h2>${s ? 'Modifier le serveur' : 'Ajouter un serveur'}</h2>
    <label>Adresse<input type="text" name="address" required placeholder="cfx.re/join/abc123 ou 1.2.3.4:30120" value="${esc(s?.address)}"></label>
    <label>Nom<input type="text" name="name" maxlength="60" placeholder="Laisse vide pour reprendre celui du serveur" value="${esc(s?.name)}"></label>
    <div class="fields"><label>Dossier<input type="text" name="folder" maxlength="40" list="folders" placeholder="RP, PVP, drift…" value="${esc(s?.folder)}"></label>
    <datalist id="folders">${[...new Set(state.servers.map(x => x.folder).filter(Boolean))].map(f => `<option value="${esc(f)}">`).join('')}</datalist>
    <label>Heures de reboot<input type="text" name="reboots" maxlength="200" placeholder="6h, 18h30" value="${esc(s?.reboots)}"></label></div>
    <label>Ville sur la planète<select class="field" name="universe">${options(Object.entries(CITIES), s?.universe || 'los-santos')}</select></label>
    <label>Texte du statut Discord<input type="text" name="discordText" maxlength="100" placeholder="Patrouille à Los Santos" value="${esc(s?.discordText)}"></label>
    <label>Lien Discord<input type="text" name="discord" placeholder="https://discord.gg/…" value="${esc(s?.discord)}"></label>
    <label>Notes<textarea name="note" maxlength="2000" placeholder="Règles, touches, nom du perso…">${esc(s?.note)}</textarea></label>
    <div>Ouvrir aussi un programme (TeamSpeak, par exemple)<div class="row choices"><button type="button" class="btn" id="comp"></button><button type="button" class="btn quiet" id="compx">Retirer</button></div></div>
    <div class="row foot">${s ? '<button type="button" class="btn quiet" id="del">Supprimer le serveur</button>' : ''}<button type="button" class="btn quiet" data-cancel>Annuler</button><button class="btn primary">Enregistrer</button></div>`,
    async f => {
      const address = f.get('address').trim(), discord = f.get('discord').trim();
      if (discord && !/^https:\/\//i.test(discord)) throw new Error('Le lien Discord doit commencer par https://');
      let name = f.get('name').trim();
      if (!name) name = (await call('status', address)).name || address.replace(/^https?:\/\//, '');
      serverId = await call('put', 'servers', { ...s, address, name: name.slice(0, 60), discord, note: f.get('note'), folder: f.get('folder'), universe: f.get('universe'), reboots: f.get('reboots'), discordText: f.get('discordText'), companion });
      await refresh();
    });
  const show = () => { $('#comp').textContent = companion ? companion.split(/[\\/]/).pop() : 'Choisir un programme'; $('#compx').hidden = !companion; };
  show();
  $('#comp').onclick = async () => { companion = (await call('pickCompanion')) || companion; show(); };
  $('#compx').onclick = () => { companion = ''; show(); };
  if (s) $('#del').onclick = () => { $('#dialog').close(); confirmDialog(`Supprimer ${s.name} ?`, 'Son temps de jeu et ses notes seront perdus.', 'Supprimer', () => call('remove', 'servers', s.id)); };
}

const REFUSED = {
  solo: 'prévu pour GTA V solo', programme: 'programme ou script, jamais installé par sécurité',
  citizen: 'fichier interne de FiveM', archive: 'archive à importer à part si tu en as besoin', inconnu: 'type de fichier inconnu'
};
async function importPack(sources) {
  if (!sources || importing) return;
  importing = true; page = 'configs'; render();
  try {
    const r = await call('importPack', sources);
    configId = r.configId;
    toast('Pack importé. Choisis-le sur un serveur pour jouer avec.');
    if (r.refused.length) {
      const by = Object.entries(REFUSED).map(([k, t]) => [t, r.refused.filter(x => x.reason === k)]).filter(x => x[1].length);
      openDialog(`<h2>Fichiers laissés de côté</h2><p class="muted">Le reste du pack est importé.</p>${by.map(([t, l]) => `<p><b>${esc(plural(l.length, 'fichier'))} : ${esc(t)}</b><br><span class="muted">${esc(l.slice(0, 5).map(x => x.name.split('/').pop()).join(', '))}${l.length > 5 ? '…' : ''}</span></p>`).join('')}
        <div class="row foot"><button class="btn primary">Compris</button></div>`, async () => {});
    }
  } finally { importing = false; }
}

async function importFiles(files) {
  // « FiveM d'origine » n'a pas de liste à lui : les fichiers vont dans le premier pack modifiable.
  const own = state.configs.filter(x => !x.original), c = own.find(x => x.id === configId) || own[0];
  const r = await call('importMods', files);
  if (r.added.length) {
    if (c) await call('put', 'configs', { ...c, mods: [...c.mods, ...r.added] });
    if (c) configId = c.id;
    toast(`${plural(r.added.length, 'mod')} ajouté${r.added.length > 1 ? 's' : ''}${c ? ` et activé${r.added.length > 1 ? 's' : ''} dans ${c.name}` : ''}`);
  }
  for (const x of r.refused) toast(x.reason === 'doublon' ? `${x.name} est déjà dans ta liste.` : `${x.name} n'est pas un .rpf ou un .asi. Décompresse l'archive d'abord.`, true);
}

function shareDialog() {
  openDialog(`<h2>Ajouter avec un code</h2><label>Code de partage<textarea name="code" required placeholder="ORION1.…"></textarea></label>
    <div class="row foot"><button type="button" class="btn quiet" data-cancel>Annuler</button><button class="btn primary">Continuer</button></div>`, async f => {
    const code = f.get('code'), d = await call('readShare', code);
    setTimeout(() => confirmDialog(`Ajouter ${d.server.name} ?`,
      [`Adresse : ${d.server.address}.`, d.config && `Le pack « ${d.config.name} » sera ajouté (${configSummary(d.config)}).`, d.missing.length && `À installer toi-même : ${d.missing.join(', ')}.`].filter(Boolean).join(' '),
      'Ajouter', async () => { serverId = await call('addShare', code); page = 'play'; }));
  });
}

async function programsDialog() {
  const running = await call('programList'), names = new Map(running.map(p => [p.name.toLowerCase(), p]));
  for (const p of state.programs) if (!names.has(p.toLowerCase())) names.set(p.toLowerCase(), { name: p, memory: 0 });
  const on = new Set(state.programs.map(p => p.toLowerCase()));
  const list = [...names.values()].sort((a, b) => b.memory - a.memory);
  openDialog(`<h2>Programmes à fermer avant de jouer</h2>
    <p class="muted">Voici ce qui est ouvert en ce moment. Chaque programme peut te demander d'enregistrer avant de se fermer.</p>
    <div class="switches">${list.map(p => `<label class="line"><input type="checkbox" class="switch" name="p" value="${esc(p.name)}" ${on.has(p.name.toLowerCase()) ? 'checked' : ''}><span>${esc(p.name.replace(/\.exe$/i, ''))} <span class="muted">${p.memory ? size(p.memory) : 'fermé'}</span></span></label>`).join('') || '<p>Aucun programme ouvert à proposer.</p>'}</div>
    <div class="row foot"><button type="button" class="btn quiet" data-cancel>Annuler</button><button class="btn primary">Enregistrer</button></div>`,
    async f => { await call('setPrograms', f.getAll('p')); if (f.getAll('p').length) await call('setting', 'closePrograms', true); await refresh(); });
}

function crashDialog(c) {
  openDialog(`<h2>FiveM a planté</h2><p><b>${esc(c.title || 'Cause non reconnue')}</b></p><p>${esc(c.fix || '')}</p>
    <div class="row foot"><button type="button" class="btn quiet" data-cancel>Fermer</button><button class="btn primary">${c.hunt ? 'Continuer la recherche' : 'Se reconnecter'}</button></div>`,
  async () => {
    if (!c.hunt) { setTimeout(() => play(c.serverId)); return; }
    await call('huntAnswer', true); page = 'repair'; await refresh();
  });
}

const loadServices = async () => { services = null; render(); services = await call('services').catch(() => []); if (page === 'repair' && !busy()) render(); };
const loadRepair = () => { loadServices(); if (state.rootOk) call('cleanSize').then(n => { cleanSize = n; if (page === 'repair' && !busy()) render(); }, () => {}); };
const loadGallery = () => run(async () => { gallery = await call('gallery'); });
const hunt = fn => run(fn);

const actions = {
  character: id => { characterId = id; render(); },
  newCharacter: () => run(async () => { characterId = await call('put', 'characters', { name: 'Nouveau personnage', serverId }); }),
  removeCharacter: () => { const c = byId('characters', characterId); confirmDialog(`Supprimer ${c.name} ?`, 'Son histoire et ses relations seront perdues.', 'Supprimer', () => call('remove', 'characters', c.id)); },
  addFriend: () => openDialog(`<h2>Ajouter un ami</h2><label>Son nom sur FiveM<input type="text" name="name" maxlength="48" required></label>
    <div class="row foot"><button type="button" class="btn quiet" data-cancel>Annuler</button><button class="btn primary">Ajouter</button></div>`, async f => { await call('put', 'friends', { name: f.get('name') }); await refresh(); }),
  removeFriend: id => run(() => call('remove', 'friends', id)),
  openServer: id => { serverId = id; page = 'play'; refresh(); },
  share: () => run(async () => { await call('share', serverId); toast('Lien et code copiés. Colle-les à tes amis.'); }),
  addShare: shareDialog,
  shortcut: () => run(async () => { await call('shortcut', serverId); toast('Raccourci ajouté sur le Bureau'); }),
  accent: k => run(() => call('setting', 'accent', k)),
  players: () => run(playersDialog),
  wait: () => run(async () => { await call('wait', serverId); toast('C\'est noté. Laisse Orion ouvert, il s\'occupe du reste.'); }),
  stopWait: () => run(() => call('wait', null)),
  gallery: () => { page = 'gallery'; loadGallery(); },
  backConfigs: () => { page = 'configs'; render(); },
  pickShots: i => run(async () => { if (await call('pickShots', presetsOf(byId('configs', configId))[i])) gallery = await call('gallery'); }),
  swapShots: i => run(async () => { await call('swapShots', presetsOf(byId('configs', configId))[i]); gallery = await call('gallery'); }),
  beforeAfter: () => run(async () => { await call('beforeAfter'); toast('C\'est réglé : chaque capture ReShade sera faite sans et avec les effets.'); }),
  huntStart: () => { const c = $('#huntConfig').value, s = $('#huntServer').value; hunt(() => call('huntStart', c, s)); },
  huntPlay: () => play(state.hunt.serverId, false, true),
  huntYes: () => hunt(() => call('huntAnswer', true)),
  huntNo: () => hunt(() => call('huntAnswer', false)),
  huntStop: () => hunt(() => call('huntStop', false)),
  huntRemove: () => hunt(() => call('huntStop', true)),
  checkServices: loadServices,
  rockstar: () => call('openLink', 'https://support.rockstargames.com/servicestatus'),
  report: () => run(async () => { if (await call('report')) toast('Rapport créé, sans tes identifiants ni ton adresse IP'); }),
  cleanAll: () => confirmDialog('Vider le cache et les crashs ?', `${cleanSize ? `${size(cleanSize)} seront libérés. ` : ''}Les journaux et rapports de crash partent aussi. La prochaine connexion sera plus longue.`, 'Tout vider', async () => { await call('cleanAll'); cleanSize = 0; toast('Cache et crashs vidés'); }),
  programs: () => run(programsDialog),
  checkUpdate: () => run(async () => { const v = await call('checkUpdate'); if (v) updateSeen = null; else toast('Tu as la dernière version'); }),
  installUpdate: () => updateScreen(state.update),
  appShortcut: () => run(async () => { await call('appShortcut', true); toast('Raccourci ajouté sur le Bureau'); }),
  server: id => { serverId = id; render(); },
  config: id => { configId = id; render(); },
  play: () => play(serverId),
  editServer: id => serverDialog(byId('servers', id)),
  favorite: () => saveServer({ favorite: !byId('servers', serverId).favorite }),
  discord: () => { const s = byId('servers', serverId); call('openLink', s.discord || statusOf(s).discord); },
  useConfig: id => saveServer({ configId: id || null }),
  rate: n => saveConfig({ stars: byId('configs', configId).stars === +n ? 0 : +n }),
  packShots: () => run(async () => { if (await call('pickShots', `pack:${configId}`)) photos.delete(configId); }),
  swapPack: () => run(async () => { await call('swapShots', `pack:${configId}`); photos.delete(configId); }),
  updatePack: () => openDialog(`<h2>Installer une nouvelle version</h2><p>Le nom, ta note, les serveurs et les réglages que tu as retouchés sont gardés. L'ancienne version part à la corbeille.</p>
    <div class="row foot"><button type="button" class="btn quiet" data-cancel>Annuler</button><button class="btn" name="kind" value="folder">Un dossier</button><button class="btn primary" name="kind" value="archive">Une archive</button></div>`,
    async (_f, kind) => { const id = configId, files = await call('pickPack', kind); if (!files) return; const r = await call('updatePack', id, files); enbCache.delete(id); toast(`Pack mis à jour.${r.kept.length ? ` Réglages gardés : ${r.kept.join(', ')}.` : ''}`); await refresh(); }),
  combine: () => { const c = byId('configs', configId); openDialog(`<h2>Combiner ${esc(c.name)}</h2><p>Orion crée un nouveau pack avec les fichiers des deux. Les packs d'origine ne changent pas.</p>
    <label>Avec<select class="field" name="other">${options(state.configs.filter(x => x.pack && x.pack !== c.pack).map(x => [x.id, x.name]))}</select></label><p class="muted">Si un fichier existe dans les deux, celui du pack choisi ici est gardé.</p>
    <div class="row foot"><button type="button" class="btn quiet" data-cancel>Annuler</button><button class="btn primary">Créer le pack</button></div>`, async f => { configId = await call('combinePacks', configId, f.get('other')); toast('Nouveau pack créé'); await refresh(); }); },
  joinFriend: id => { page = 'play'; serverId = id; render(); play(id); },
  takeAdvice: () => saveServer({ gfx: gpu.profile }),
  autoOrder: () => run(() => call('orderServers', [])),
  favorites: () => run(favoritesDialog),
  compare: () => compareDialog(),
  resources: () => run(resourcesDialog),
  exploreAdd: address => run(async () => { const s = explored.list.find(x => x.address === address); await call('addServers', [{ address, name: s.name }]); s.added = true; toast(`${s.name} est dans tes serveurs`); }),
  exploreAgain: () => loadExplore(),
  newConfig: () => run(async () => { configId = await call('put', 'configs', { name: 'Nouveau pack', mods: [], reshade: false, enb: true }); }),
  copyConfig: () => run(async () => { const c = byId('configs', configId); configId = await call('put', 'configs', { ...c, id: undefined, name: `${c.name} (copie)` }); }),
  removeConfig: () => { const c = byId('configs', configId); confirmDialog(`Supprimer ${c.name} ?`, c.pack ? 'Les fichiers du pack partent à la corbeille et FiveM retrouve ses fichiers d\'origine.' : 'Les fichiers ajoutés à la main restent sur ton PC.', 'Supprimer', () => call('removeConfig', c.id)); },
  applyConfig: () => run(async () => { await call('applyConfig', configId); toast(`${byId('configs', configId).name} est en place`); }),
  importPack: kind => run(async () => importPack(await call('pickPack', kind))),
  separateReshade: () => run(async () => { await call('separateReshade'); toast('ReShade utilise maintenant dxgi.dll'); }),
  enbSite: () => call('openLink', 'http://enbdev.com/download_mod_gta5.htm'),
  importMods: () => run(() => importFiles()),
  trashMod: id => confirmDialog(`Supprimer ${id.split('/').pop()} ?`, 'Le fichier part à la corbeille et sort de tous tes packs.', 'Supprimer', () => call('trashMod', id)),
  editPseudo: id => pseudoDialog(byId('pseudos', id)),
  removePseudo: id => confirmDialog(`Supprimer ${byId('pseudos', id).name} ?`, 'Les serveurs qui l\'utilisent garderont le pseudo de FiveM.', 'Supprimer', () => call('remove', 'pseudos', id)),
  pickRoot: () => run(() => call('pickRoot')),
  folder: id => run(() => call('openFolder', id)),
  allowReshade: () => run(async () => { await call('allowReshade'); toast('ReShade est autorisé'); }),
  closeFiveM: () => confirmDialog('Fermer FiveM ?', 'Le jeu se coupe tout de suite, même en pleine partie.', 'Fermer FiveM', async () => { await call('closeFiveM'); toast('FiveM est fermé'); }),
  exportData: () => run(async () => { if (await call('exportData')) toast('Sauvegarde exportée'); }),
  importData: () => confirmDialog('Importer une sauvegarde ?', 'Elle remplace tes serveurs, pseudos et packs actuels.', 'Choisir le fichier', async () => { if (await call('importData')) toast('Sauvegarde importée'); })
};
const changes = {
  usePseudo: el => el.value === '+' ? (render(), pseudoDialog(null, id => call('put', 'servers', { ...byId('servers', serverId), pseudoId: id }))) : saveServer({ pseudoId: el.value || null }),
  toggleMod: el => {
    const c = byId('configs', configId), rest = c.mods.filter(m => m.toLowerCase() !== el.dataset.id.toLowerCase());
    saveConfig({ mods: el.checked ? [...rest, el.dataset.id] : rest });
  },
  presetNight: el => saveConfig({ presetNight: el.value || null }),
  packNote: el => saveConfig({ note: el.value }),
  enbKey: el => run(async () => { try { await call('setEnb', configId, el.dataset.id, el.type === 'checkbox' ? el.checked : Number(el.value)); } finally { enbCache.set(configId, await call('enb', configId)); } }),
  explore: el => { filters[el.dataset.field] = el.type === 'checkbox' ? el.checked : el.value; loadExplore(); },
  toggleEnb: el => saveConfig({ enb: el.checked }),
  toggleReshade: el => saveConfig({ reshade: el.checked }),
  preset: el => saveConfig({ preset: el.value || null }),
  renameConfig: el => saveConfig({ name: el.value.trim() || 'Sans nom' }),
  notifyServer: el => saveServer({ notify: el.checked }),
  gfx: el => saveServer({ gfx: el.value || null }),
  character: el => run(() => call('put', 'characters', { ...byId('characters', characterId), [el.dataset.field]: el.value || null })),
  setting: el => {
    const v = el.type === 'checkbox' ? el.checked : ['cleanDays', 'screen'].includes(el.dataset.field) ? (el.value === '' ? null : Number(el.value)) : el.value.trim();
    run(() => call('setting', el.dataset.field, v));
  }
};

$('#nav').onclick = e => { const p = e.target.closest('button')?.dataset.page; if (p) { page = p; if (looking) look(false); refresh(); if (p === 'repair') loadRepair(); } };
$('#update').addEventListener('click', e => { if (e.target.closest('[data-do]')) actions.installUpdate(); });
$('#page').addEventListener('input', e => { if (e.target.matches('[data-compare]')) setCompare(e.target); });
$('#page').addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (b && !b.disabled) actions[b.dataset.do](b.dataset.id); });
$('#page').addEventListener('change', e => changes[e.target.dataset.change]?.(e.target));

$('#page').addEventListener('pointerover', e => {
  const g = e.target.closest?.('[data-tip]'), tip = $('.bars .tip');
  if (!tip) return;
  tip.hidden = !g;
  if (g) { tip.textContent = g.dataset.tip; tip.style.left = `${Math.min(86, Math.max(14, g.dataset.at))}%`; }
});
$('#find').onclick = findDialog;
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); findDialog(); } });

document.addEventListener('dragover', e => { e.preventDefault(); $('#page').classList.toggle('dropping', !!state?.rootOk); });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) $('#page').classList.remove('dropping'); });
document.addEventListener('drop', e => {
  e.preventDefault();
  $('#page').classList.remove('dropping');
  const files = [...e.dataTransfer.files].map(window.orion.pathOf).filter(Boolean);
  // Des .rpf ou .asi seuls s'ajoutent au pack ouvert. Tout le reste est un pack à trier.
  if (files.length) { page = 'configs'; run(() => (files.every(f => /\.(rpf|asi)$/i.test(f)) ? importFiles(files) : importPack(files))); }
});
window.addEventListener('focus', () => { if (state && !$('#dialog').open && !document.activeElement?.matches('select,input,textarea')) refresh(); });
addEventListener('resize', () => { if (state) syncPlanet(); });
$('#look').onclick = planetButton;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && looking && !$('dialog[open]')) look(false); });
// Redessiner pendant une saisie effacerait le texte pas encore enregistré : on attend la fin.
let owed = false;
window.orion.onChanged(() => { if (document.activeElement?.matches('#page input[type=text], #page textarea')) owed = true; else refresh(); });
$('#page').addEventListener('focusout', () => { if (owed) setTimeout(() => { owed = false; refresh(); }); });
window.orion.on('open-server', id => actions.openServer(id));
window.orion.on('crashed', c => refresh().then(() => { if (!$('#dialog').open) crashDialog(c); }));
window.orion.onAskClose(id => { page = 'play'; serverId = id; play(id); });
