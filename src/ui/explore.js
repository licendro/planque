// Explorer la liste publique, comparer, importer les favoris, et compléments de la page Packs.

const filters = { q: '', lang: 'fr', type: '', size: '', room: true };
let explored = null, exploring = 0, gpu = null, gpuAsked = false;
const enbCache = new Map(), photos = new Map();
const LANGS = [['', 'Toutes les langues'], ['fr', 'Français'], ['en', 'Anglais'], ['es', 'Espagnol'], ['de', 'Allemand'], ['pt', 'Portugais'], ['it', 'Italien'], ['nl', 'Néerlandais'], ['pl', 'Polonais'], ['ar', 'Arabe'], ['tr', 'Turc'], ['ro', 'Roumain'], ['ru', 'Russe']];
const TYPES = { rp: 'RP', pvp: 'PVP', course: 'Drift et course', libre: 'Freeroam' };

function explorePage() {
  const pick = (k, label, list) => `<label>${label}<select class="field" data-change="explore" data-field="${k}" data-key="x${k}">${options(list, filters[k])}</select></label>`;
  return `<div class="stack scroll" id="explore"><div><h1>Explorer les serveurs</h1><p class="muted">Tous les serveurs publics de FiveM, les plus remplis d'abord.</p></div>
    <div class="filters"><input type="text" id="exq" data-key="xq" placeholder="Nom, thème, mot du descriptif" aria-label="Chercher un serveur" value="${esc(filters.q)}">
      <div class="fields three">${pick('lang', 'Langue', LANGS)}${pick('type', 'Style', [['', 'Tous'], ...Object.entries(TYPES)])}${pick('size', 'Joueurs', [['', 'Peu importe'], ['petit', 'Moins de 50'], ['moyen', 'De 50 à 199'], ['grand', '200 et plus']])}</div>
      <label class="line"><input type="checkbox" class="switch" data-change="explore" data-field="room" data-key="xroom" ${filters.room ? 'checked' : ''}>Seulement s'il reste une place</label></div>
    <div id="results" aria-live="polite">${results()}</div></div>`;
}
function results() {
  if (explored?.error) return `<div class="alert"><p>${esc(explored.error)}</p><button class="btn" data-do="exploreAgain">Réessayer</button></div>`;
  if (!explored) return '<p class="muted">Chargement de la liste…</p>';
  if (!explored.total) return '<p class="muted">Aucun serveur ne correspond. Enlève un filtre ou change de mot.</p>';
  return `<p class="muted">${explored.total.toLocaleString('fr-FR')} serveur${explored.total > 1 ? 's' : ''}${explored.total > explored.list.length ? `, les ${explored.list.length} premiers affichés` : ''}</p>
    <ul class="found">${explored.list.map(s => `<li>${s.icon && !broken.has(s.icon) ? `<img class="logo" loading="lazy" src="${esc(s.icon)}" alt="">` : `<span class="logo" aria-hidden="true">${esc([...s.name.replace(/[^\p{L}\p{N}]/gu, '')][0]?.toUpperCase() || '?')}</span>`}
      <div><b>${esc(s.name)}</b><p class="muted">${esc([s.types.map(t => TYPES[t]).join(', '), s.desc].filter(Boolean).join('. '))}</p></div><span class="count">${s.players}/${s.max}</span>
      <button class="btn" data-do="exploreAdd" data-id="${esc(s.address)}" ${s.added ? 'disabled' : ''}>${s.added ? 'Ajouté' : 'Ajouter'}</button></li>`).join('')}</ul>`;
}
async function loadExplore() {
  const turn = ++exploring;
  try { const r = await call('explore', filters); if (turn === exploring) explored = r; } catch (e) { if (turn === exploring) explored = { error: e.message }; }
  if (turn === exploring && $('#results')) $('#results').innerHTML = results();
}
let typing = null;
$('#page').addEventListener('input', e => {
  if (e.target.id !== 'exq') return;
  filters.q = e.target.value;
  clearTimeout(typing); typing = setTimeout(loadExplore, 250);
});

/* ---------- Packs : captures et réglages ENB ---------- */

function packPhotos(c) {
  const g = photos.get(c.id);
  if (!g) return '';
  return g.avant && g.apres ? `<figure><div class="compare"><img src="${g.apres}" alt="Avec le pack"><img class="before" src="${g.avant}" alt="Sans le pack"><input type="range" min="0" max="100" value="50" data-compare aria-label="Comparer avant et après"></div>
      <figcaption><p class="muted">Fais glisser pour comparer</p><div class="row"><button class="btn quiet" data-do="swapPack">Inverser</button><button class="btn quiet" data-do="packShots">Changer</button></div></figcaption></figure>`
    : `<div class="hint-box"><p>Ajoute une capture sans le pack et une avec, pour le comparer d'un coup d'œil.</p><button class="btn" data-do="packShots">Ajouter deux captures</button></div>`;
}
function enbPanel(c) {
  const list = enbCache.get(c.id);
  if (!c.enb || !list?.length) return '';
  return `<details data-key="enb-panel" class="fold"><summary>Réglages ENB</summary><div class="switches">${list.map(k => typeof k.value === 'boolean'
    ? `<label class="line"><input type="checkbox" class="switch" data-change="enbKey" data-id="${k.key}" data-key="e${k.key}" ${k.value ? 'checked' : ''}>${esc(k.label)}</label>`
    : `<label class="slide">${esc(k.label)}<input type="range" min="0" max="${Math.max(2, Math.ceil(k.value))}" step="0.05" value="${k.value}" data-change="enbKey" data-id="${k.key}" data-key="e${k.key}"><output>${String(k.value).replace('.', ',')}</output></label>`).join('')}</div></details>`;
}
$('#page').addEventListener('input', e => { const o = e.target.closest('.slide')?.querySelector('output'); if (o) o.textContent = e.target.value.replace('.', ','); });

// Appelé après chaque affichage : va chercher ce qui manque, puis redessine une fois.
async function extras() {
  if (page === 'explore' && !explored) { explored = null; loadExplore(); }
  if (page === 'play' && !gpuAsked) {
    gpuAsked = true;
    try {
      const gl = document.createElement('canvas').getContext('webgl'), x = gl?.getExtension('WEBGL_debug_renderer_info');
      gpu = x ? await call('gpuAdvice', gl.getParameter(x.UNMASKED_RENDERER_WEBGL)) : null;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      if (gpu && page === 'play' && !busy()) render();
    } catch { gpu = null; }
  }
  const c = page === 'configs' && byId('configs', configId);
  if (c && !c.original && (!photos.has(c.id) || !enbCache.has(c.id))) {
    const [g, k] = await Promise.all([call('packShots', c.id).catch(() => ({})), call('enb', c.id).catch(() => [])]);
    photos.set(c.id, g || {}); enbCache.set(c.id, k || []);
    if (page === 'configs' && configId === c.id && !busy()) render();
  }
}

/* ---------- Serveurs : favoris, comparaison, ressources, ordre ---------- */

async function favoritesDialog() {
  const list = await call('favorites');
  if (!list.length) return openDialog(`<h2>Aucun favori trouvé</h2><p>Orion n'a trouvé aucun nouveau favori dans les fichiers de FiveM. Ouvre FiveM une fois, vérifie que tes favoris s'affichent, ferme-le, puis réessaie.</p><div class="row foot"><button class="btn primary">Compris</button></div>`, async () => {});
  openDialog(`<h2>${plural(list.length, 'favori')} trouvé${list.length > 1 ? 's' : ''} dans FiveM</h2><div class="switches picks">${list.map((f, i) => `<label class="line"><input type="checkbox" class="switch" name="f" value="${i}" checked><span>${esc(f.name || f.address)}${f.name ? ` <span class="muted">${esc(f.address)}</span>` : ''}</span></label>`).join('')}</div>
    <div class="row foot"><button type="button" class="btn quiet" data-cancel>Annuler</button><button class="btn primary">Ajouter</button></div>`, async f => {
    const picked = f.getAll('f').map(i => list[i]);
    if (picked.length) { await call('addServers', picked); toast(`${plural(picked.length, 'serveur')} ajouté${picked.length > 1 ? 's' : ''}`); }
    await refresh();
  });
}

async function resourcesDialog() {
  const s = byId('servers', serverId), all = await call('resources', s.id);
  if (!all.length) return toast('Ce serveur ne donne pas la liste de ses ressources.', true);
  openDialog(`<h2>${plural(all.length, 'ressource')} sur ${esc(s.name)}</h2><input type="text" id="who" placeholder="Chercher une ressource" aria-label="Chercher une ressource"><ul class="people"></ul><div class="row foot"><button class="btn">Fermer</button></div>`, async () => {});
  const show = () => { const q = $('#who').value.trim().toLowerCase(); $('.people').innerHTML = all.filter(r => r.toLowerCase().includes(q)).map(r => `<li>${esc(r)}</li>`).join('') || '<li class="muted">Rien avec ce nom.</li>'; };
  $('#who').oninput = show; show();
}

function compareDialog() {
  const a = byId('servers', serverId), others = sortedServers().filter(s => s !== a);
  const ping = s => (statusOf(s)?.ping != null ? `${statusOf(s).ping} ms` : 'Inconnu'), st = s => statusOf(s) || {};
  const ROWS = [
    ['Joueurs', s => (st(s).online ? `${st(s).players} sur ${st(s).max}` : 'Hors ligne ou masqué')], ['Places libres', s => (st(s).online ? Math.max(0, st(s).max - st(s).players) : 'Inconnu')], ['Temps de réponse', ping],
    ['Langue', s => LANGS.find(l => l[0] && l[0] === (st(s).lang || '').slice(0, 2).toLowerCase())?.[1] || st(s).lang || 'Inconnue'], ['Version du jeu', s => s.build || 'Inconnue'],
    ['Mods acceptés', s => (!st(s).online ? 'Inconnu' : st(s).pure ? 'Limités' : 'Oui')], ['Mes amis en ligne', s => st(s).friends?.join(', ') || 'Aucun'], ['Mon temps de jeu', s => playtime(s.seconds).replace(' de jeu', '') || 'Jamais joué'], ['Reboots', s => s.reboots || 'Non renseignés']
  ];
  openDialog(`<h2>Comparer deux serveurs</h2><table class="versus"><thead><tr><td></td><th>${esc(a.name)}</th><th><select class="field" id="other" aria-label="Deuxième serveur">${options(others.map(s => [s.id, s.name]))}</select></th></tr></thead><tbody></tbody></table>
    <div class="row foot"><button class="btn">Fermer</button></div>`, async () => {});
  $('#dialog').classList.add('large');
  $('#dialog').addEventListener('close', () => $('#dialog').classList.remove('large'), { once: true });
  const show = () => { const b = byId('servers', $('#other').value); $('.versus tbody').innerHTML = ROWS.map(([n, f]) => `<tr><td class="muted">${n}</td><td>${esc(f(a))}</td><td>${esc(f(b))}</td></tr>`).join(''); };
  $('#other').onchange = show; show();
}

// Glisser un serveur pour le ranger, ou Alt + flèches au clavier
let dragged = null;
const rails = '.play .rail .item[data-id]';
const saveOrder = ids => run(() => call('orderServers', ids));
const order = () => [...document.querySelectorAll(rails)].map(b => b.dataset.id);
$('#page').addEventListener('dragstart', e => { const b = e.target.closest?.(rails); if (!b) return; dragged = b.dataset.id; pressed = false; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragged); });
document.addEventListener('dragover', e => {
  if (!dragged) return;
  e.preventDefault(); e.stopImmediatePropagation();
  document.querySelectorAll('.drop').forEach(x => x.classList.remove('drop'));
  e.target.closest?.(rails)?.classList.add('drop');
}, true);
document.addEventListener('drop', e => {
  if (!dragged) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const to = e.target.closest?.(rails)?.dataset.id, ids = order(), from = dragged;
  dragged = null;
  if (!to || to === from) return render();
  const down = ids.indexOf(to) > ids.indexOf(from), rest = ids.filter(i => i !== from);
  rest.splice(rest.indexOf(to) + (down ? 1 : 0), 0, from);
  saveOrder(rest);
}, true);
document.addEventListener('dragend', () => { dragged = null; document.querySelectorAll('.drop').forEach(x => x.classList.remove('drop')); });
$('#page').addEventListener('keydown', e => {
  const b = e.target.closest?.(rails), d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!b || !d || !e.altKey) return;
  e.preventDefault();
  const ids = order(), i = ids.indexOf(b.dataset.id), j = i + d;
  if (j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  saveOrder(ids);
});

refresh();
