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
  const exe = path.join(dir, 'Orion.exe');
  fs.copyFileSync(path.join(__dirname, '..', 'dist', 'Orion.exe'), exe);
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
  const target = execFileSync('powershell', ['-NoProfile', '-Command', "(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop') + '\\Orion.lnk').TargetPath"]).toString().trim();
  assert.equal(fs.realpathSync.native(target).toLowerCase(), fs.realpathSync.native(exe).toLowerCase());
  console.log('ok : raccourci du Bureau proposé, créé, et plus demandé');
  // Mise à jour : l'exe est verrouillé tant qu'il tourne, puis remplacé et rouvert une fois fermé.
  const running = () => execFileSync('tasklist', ['/FI', 'IMAGENAME eq Orion.exe', '/NH']).toString().includes('Orion.exe');
  const stop = () => { try { execFileSync('taskkill', ['/F', '/T', '/IM', 'Orion.exe'], { stdio: 'ignore' }); } catch { /* déjà fermé */ } };
  assert.ok(running());
  // Quelques octets à la fin ne gênent pas un exe : ils permettent de reconnaître le nouveau.
  fs.writeFileSync(exe + '.nouveau', Buffer.concat([fs.readFileSync(exe), Buffer.from('NOUVEAU')]));
  const fresh = fs.statSync(exe + '.nouveau').size;
  require('../src/tools').swapWhenClosed(exe, exe + '.nouveau', true);
  await wait(4000);
  assert.notEqual(fs.statSync(exe).size, fresh);
  stop();
  await until('nouvel exe en place', () => fs.statSync(exe).size === fresh && !fs.existsSync(exe + '.nouveau'));
  await until('launcher rouvert', running);
  assert.ok(!fs.existsSync(exe + '.ancien'));
  stop();
})().catch(e => { console.error(e); process.exit(1); });
