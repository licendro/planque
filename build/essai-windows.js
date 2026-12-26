// Lance l'exe compilé sur un vrai Windows, avec un faux FiveM, et vérifie ce qu'il fait.
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const { version } = require('../package.json');
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, fn) => {
  for (let i = 0; i < 90; i++) { if (fn()) return console.log('ok :', what); await wait(1000); }
  throw new Error(`Jamais arrivé : ${what}`);
};
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'essai-')), root = path.join(dir, 'local', 'FiveM'), roaming = process.env.APPDATA;
  const write = (p, d) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d); };
  const app = p => path.join(root, 'FiveM.app', p);
  // Le faux FiveM est une copie de ping.exe : il démarre, refuse l'adresse et se ferme.
  fs.mkdirSync(root, { recursive: true });
  fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'ping.exe'), path.join(root, 'FiveM.exe'));
  write(app('CitizenFX.ini'), '[Game]\r\n'); write(app('mods/a.rpf'), 'a'); write(app('mods/b.rpf'), 'b');
  const gfx = path.join(roaming, 'CitizenFX', 'gta5_settings.xml'), id = '11111111-1111-4111-8111-111111111111';
  write(gfx, '<S><LodScale value="1.000000" /></S>');
  const saved = path.join(roaming, 'Planque', 'planque.json');
  write(saved, JSON.stringify({
    root, configs: [{ id: 'c', name: 'Test', mods: ['mods/a.rpf'] }], pseudos: [{ id: 'p', name: 'Grognard' }],
    servers: [{ id, name: 'Essai', address: '127.0.0.1:30120', configId: 'c', pseudoId: 'p', gfx: 'fps' }]
  }));
  const exe = path.join(dir, 'Planque.exe');
  fs.copyFileSync(path.join(__dirname, '..', 'dist', `Planque-Portable-${version}.exe`), exe);
  spawn(exe, [`--serveur=${id}`], { detached: true, stdio: 'ignore' }).unref();
  await until('partie notée dans le journal', () => { try { return JSON.parse(fs.readFileSync(saved, 'utf8')).history?.length === 1; } catch { return false; } });
  assert.deepEqual(fs.readdirSync(app('mods')), ['a.rpf']);
  assert.ok(fs.existsSync(path.join(root, 'Planque-reserve', 'mods', 'b.rpf')));
  assert.match(fs.readFileSync(path.join(roaming, 'CitizenFX', 'fivem.cfg'), 'utf8'), /"Grognard"/);
  assert.match(fs.readFileSync(gfx, 'utf8'), /0\.400000/);
  console.log('ok : mods, pseudo et graphismes');
  // Remplacement de l'exe pendant qu'il tourne, comme le fait une mise à jour.
  fs.copyFileSync(exe, exe + '.nouveau');
  require('../src/tools').swapExe(exe, exe + '.nouveau');
  assert.ok(fs.existsSync(exe) && fs.existsSync(exe + '.ancien'));
  console.log('ok : exe remplacé pendant qu\'il tourne');
  execFileSync('taskkill', ['/F', '/IM', 'Planque.exe', '/T'], { stdio: 'ignore' });
})().catch(e => { console.error(e); process.exit(1); });
