// Vérifie avec de vrais serveurs FiveM que le format de la liste publique n'a pas changé.
// Usage : node build/essai-reseau.js   (n'empêche jamais une publication)
const core = require('../src/core');
(async () => {
  const b = Buffer.from(await (await fetch('https://frontend.cfx-services.net/api/servers/streamRedir/')).arrayBuffer());
  const codes = [];
  // Suite de blocs : longueur sur 4 octets, puis le code du serveur en premier champ.
  for (let o = 0; o + 4 < b.length && codes.length < 3;) { const n = b.readUInt32LE(o), f = b.subarray(o + 4, o + 4 + n); if (f[0] === 10) codes.push(f.subarray(2, 2 + f[1]).toString()); o += 4 + n; }
  for (const code of codes) {
    const st = await core.serverStatus(code);
    const load = async u => { if (!u) return 'aucune'; const r = await fetch(u); return `${r.status} ${r.headers.get('content-type')}`; };
    console.log(`ok : ${code}, en ligne ${st.online}, ${st.players}/${st.max}, logo ${await load(st.icon)}, bannière ${await load(st.banner)}, Discord ${!!st.discord}, noms visibles ${st.names?.length}`);
  }
})().catch(e => console.log('réseau :', e.message));
