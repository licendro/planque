// Lance l'exe compilé sur un vrai Windows, avec un faux FiveM, et vérifie ce qu'il fait.
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, fn) => {
  for (let i = 0; i < 90; i++) { if (fn()) return console.log('ok :', what); await wait(1000); }
  throw new Error(`Jamais arrivé : ${what}`);
};
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'essai-')), root = path.join(dir, 'local', 'FiveM'), roaming = process.env.APPDATA;
  const write = (p, d) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d); };
  const app = p => path.join(root, 'FiveM.app', p);
  // Le faux FiveM note l'adresse reçue et le programme qui l'a ouvert.
  fs.mkdirSync(root, { recursive: true });
  const seen = path.join(dir, 'vu.txt'), source = path.join(dir, 'faux.cs');
  fs.writeFileSync(source, `using System; using System.IO; using System.Diagnostics; using System.Management;
class F { static void Main(string[] a) {
  string parent = "?";
  foreach (var o in new ManagementObjectSearcher("SELECT ParentProcessId FROM Win32_Process WHERE ProcessId=" + Process.GetCurrentProcess().Id).Get())
    try { parent = Process.GetProcessById(Convert.ToInt32(o["ParentProcessId"])).ProcessName; } catch { parent = "fermé"; }
  File.WriteAllText(@"${seen}", parent + "|" + string.Join(" ", a));
} }`);
  execFileSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/r:System.Management.dll', `/out:${path.join(root, 'FiveM.exe')}`, source]);
  write(app('CitizenFX.ini'), '[Game]\r\n'); write(app('mods/a.rpf'), 'a'); write(app('mods/b.rpf'), 'b');
  const gfx = path.join(roaming, 'CitizenFX', 'gta5_settings.xml'), id = '11111111-1111-4111-8111-111111111111', id2 = '22222222-2222-4222-8222-222222222222';
  write(gfx, '<S><LodScale value="1.000000" /></S>');
  const saved = path.join(roaming, 'Orion', 'orion.json');
  // Les données sont encore sous l'ancien nom : Orion doit les reprendre tout seul.
  write(path.join(roaming, 'Planque', 'planque.json'), JSON.stringify({
    root, configs: [{ id: 'c', name: 'Test', mods: ['mods/a.rpf'] }, { id: 'o', name: 'FiveM d\'origine', mods: [], reshade: false, enb: false }], pseudos: [{ id: 'p', name: 'Grognard' }],
    servers: [{ id, name: 'Essai', address: '127.0.0.1:30120', configId: 'c', pseudoId: 'p', gfx: 'fps' }, { id: id2, name: 'Origine', address: '127.0.0.1:30121', configId: 'o' }]
  }));
  // L'installateur remplace l'ancien exe portable : même nom, même endroit, sans question.
  const setup = path.join(dir, 'Orion.exe'), exe = path.join(process.env.LOCALAPPDATA, 'Programs', 'orion', 'orion-launcher.exe'), desktop = path.join(os.homedir(), 'Desktop');
  fs.copyFileSync(path.join(__dirname, '..', 'dist', 'Orion.exe'), setup);
  const running = () => execFileSync('tasklist', ['/FI', 'IMAGENAME eq orion-launcher.exe', '/NH']).toString().includes('orion-launcher.exe');
  const stop = async () => { try { execFileSync('taskkill', ['/F', '/T', '/IM', 'orion-launcher.exe'], { stdio: 'ignore' }); } catch { /* déjà fermé */ } await wait(1500); };
  const link = (name, js) => execFileSync('powershell', ['-NoProfile', '-Command', `$l=(New-Object -ComObject WScript.Shell).CreateShortcut('${path.join(desktop, name)}');${js}`]).toString().trim();
  const same = (a, b) => assert.equal(fs.realpathSync.native(a).toLowerCase(), fs.realpathSync.native(b).toLowerCase());
  fs.mkdirSync(desktop, { recursive: true });
  link('Mon serveur.lnk', `$l.TargetPath='${setup}';$l.Arguments='--serveur=${id}';$l.Save()`);
  spawn(setup, [], { detached: true, stdio: 'ignore' }).unref();
  await until('installé puis ouvert tout seul', () => fs.existsSync(exe) && fs.existsSync(saved) && running());
  await wait(4000);
  same(link('Mon serveur.lnk', '$l.TargetPath'), exe);
  assert.equal(link('Mon serveur.lnk', '$l.Arguments'), `--serveur=${id}`);
  console.log('ok : ancien raccourci de serveur redirigé vers Orion installé');
  await stop();
  // Temps entre le double-clic et une page prête, trois fois
  const opening = async (file, port) => {
    const from = Date.now();
    spawn(file, [`--remote-debugging-port=${port}`], { detached: true, stdio: 'ignore' }).unref();
    for (;;) {
      try { if ((await (await fetch(`http://127.0.0.1:${port}/json`)).json()).some(p => p.type === 'page' && p.title === 'Orion')) return Date.now() - from; } catch { /* pas encore */ }
      if (Date.now() - from > 90000) throw new Error('Orion ne s\'ouvre pas');
      await wait(50);
    }
  };
  const times = [];
  for (let i = 0; i < 3; i++) { times.push(await opening(exe, 9340 + i)); await stop(); }
  console.log(`mesure : Orion installé s'ouvre en ${times.join(', ')} ms`);
  // Même mesure avec la dernière version portable publiée (information seulement)
  try {
    const old = path.join(dir, 'ancien.exe'), r = await fetch('https://github.com/licendro/planque/releases/download/v2.1.3/Orion.exe');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    fs.writeFileSync(old, Buffer.from(await r.arrayBuffer()));
    const was = [];
    for (let i = 0; i < 2; i++) { was.push(await opening(old, 9350 + i)); for (const n of ['ancien.exe', 'Orion.exe']) try { execFileSync('taskkill', ['/F', '/T', '/IM', n], { stdio: 'ignore' }); } catch { /* déjà fermé */ } await wait(3000); }
    console.log(`mesure : l'ancien Orion portable s'ouvrait en ${was.join(', ')} ms`);
  } catch (e) { console.log('mesure de l\'ancienne version impossible :', e.message); }
  spawn(exe, [`--serveur=${id}`, '--remote-debugging-port=9333'], { detached: true, stdio: 'ignore' }).unref();
  await until('partie notée dans le journal', () => { try { return JSON.parse(fs.readFileSync(saved, 'utf8')).history?.length === 1; } catch { return false; } });
  assert.deepEqual(fs.readdirSync(app('mods')), ['a.rpf']);
  assert.ok(fs.existsSync(path.join(root, 'Orion-reserve', 'mods', 'b.rpf')));
  assert.match(fs.readFileSync(path.join(roaming, 'CitizenFX', 'fivem.cfg'), 'utf8'), /"Grognard"/);
  assert.match(fs.readFileSync(gfx, 'utf8'), /0\.400000/);
  console.log('ok : mods, pseudo et graphismes');
  await until('FiveM démarré', () => fs.existsSync(seen) && fs.readFileSync(seen, 'utf8').includes('|'));
  console.log('ok : ouvert par', fs.readFileSync(seen, 'utf8'));
  assert.match(fs.readFileSync(seen, 'utf8'), /^explorer\|fivem:\/\/connect\/127\.0\.0\.1:30120$/i);
  // « FiveM d'origine », demandé par un raccourci alors qu'Orion est déjà ouvert : les mods du joueur reviennent.
  fs.rmSync(seen);
  spawn(exe, [`--serveur=${id2}`], { detached: true, stdio: 'ignore' }).unref();
  await until('FiveM d\'origine ouvert', () => fs.existsSync(seen) && fs.readFileSync(seen, 'utf8').includes('30121'));
  assert.match(fs.readFileSync(seen, 'utf8'), /^explorer\|/i);
  assert.deepEqual(fs.readdirSync(app('mods')).sort(), ['a.rpf', 'b.rpf']);
  assert.match(fs.readFileSync(gfx, 'utf8'), /1\.000000/);
  console.log('ok : mods du joueur et graphismes revenus');
  // En partie et réduit, Orion se met en veille ; rouvert, il revient.
  const pages = async () => (await (await fetch('http://127.0.0.1:9333/json')).json()).filter(p => p.type === 'page').map(p => p.url);
  let where = [];
  for (let i = 0; i < 40 && !where.some(u => u.endsWith('veille.html')); i++) { await wait(1000); where = await pages(); }
  console.log(where.some(u => u.endsWith('veille.html')) ? 'ok : Orion réduit est en veille' : `pas de veille : ${where}`);
  spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 20 && !where.some(u => u.endsWith('index.html')); i++) { await wait(1000); where = await pages(); }
  assert.ok(where.some(u => u.endsWith('index.html')), `Orion ne se réveille pas : ${where}`);
  await wait(1500);
  console.log('ok : Orion réveillé');
  // Raccourci du Bureau : on parle à la vraie fenêtre d'Orion.
  const page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find(p => p.type === 'page'), ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = ko; });
  const ask = expression => new Promise((ok, ko) => {
    ws.onmessage = m => { const r = JSON.parse(m.data).result; if (r.exceptionDetails) ko(new Error(JSON.stringify(r.exceptionDetails))); else ok(r.result.value); };
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  assert.equal(await ask("window.orion.call('state').then(s => s.askShortcut)"), true);
  await ask("window.orion.call('appShortcut', true)");
  assert.equal(await ask("window.orion.call('state').then(s => s.askShortcut)"), false);
  ws.close();
  same(link('Orion.lnk', '$l.TargetPath'), exe);
  console.log('ok : raccourci du Bureau proposé, créé, et plus demandé');
  // Mise à jour : l'installateur lancé par Orion remplace les fichiers sans rien demander, puis rouvre Orion.
  await stop();
  const licence = path.join(path.dirname(exe), 'LICENSES.chromium.html'), whole = fs.statSync(licence).size;
  fs.writeFileSync(licence, 'vieux');
  require('../src/tools').installWhenClosed(setup, true);
  await until('fichiers remplacés', () => fs.existsSync(licence) && fs.statSync(licence).size === whole);
  await until('launcher rouvert', running);
  assert.ok(JSON.parse(fs.readFileSync(saved, 'utf8')).servers.length === 2);
  console.log('ok : données gardées après la mise à jour');
  await stop();
})().catch(e => { console.error(e); process.exit(1); });
