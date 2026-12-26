// Vérifie avec de vrais serveurs FiveM que le format de la liste publique n'a pas changé.
// Usage : npx electron build/essai-reseau.js   (n'empêche jamais une publication)
const { app, BrowserWindow } = require('electron');
const path = require('path');
const core = require('../src/core');
app.whenReady().then(async () => {
  // La vraie page d'Orion, avec ses règles de sécurité : c'est elle qui doit accepter les images.
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await win.loadFile(path.join(__dirname, '..', 'src', 'ui', 'index.html')).catch(() => {});
  const shown = u => (u ? win.webContents.executeJavaScript(`new Promise(r => { const i = new Image(); i.onload = () => r('affichée ' + i.naturalWidth + 'x' + i.naturalHeight); i.onerror = () => r('REFUSÉE'); i.src = ${JSON.stringify(u)}; setTimeout(() => r('trop lente'), 9000); })`) : 'aucune');
  const b = Buffer.from(await (await fetch('https://frontend.cfx-services.net/api/servers/streamRedir/')).arrayBuffer());
  const codes = [];
  // Suite de blocs : longueur sur 4 octets, puis le code du serveur en premier champ.
  for (let o = 0; o + 4 < b.length && codes.length < 3;) { const n = b.readUInt32LE(o), f = b.subarray(o + 4, o + 4 + n); if (f[0] === 10) codes.push(f.subarray(2, 2 + f[1]).toString()); o += 4 + n; }
  for (const code of codes) {
    const st = await core.serverStatus(code);
    const load = async u => { if (!u) return 'aucune'; const r = await fetch(u), b = Buffer.from(await r.arrayBuffer()); return `${await shown(u)} (${r.status} ${r.headers.get('content-type')} ${r.headers.get('x-content-type-options')} ${r.headers.get('content-disposition')} ${b.length} ${JSON.stringify(b.subarray(0, 8).toString('latin1'))})`; };
    console.log(`ok : ${code}, en ligne ${st.online}, ${st.players}/${st.max}, logo ${await load(st.icon)}, bannière ${await load(st.banner)}, Discord ${!!st.discord}, noms visibles ${st.names?.length}`);
  }
}).catch(e => console.log('réseau :', e.message)).finally(() => app.exit());
