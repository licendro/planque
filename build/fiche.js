// Écrit dist/latest.json, la fiche lue par tous les launchers installés, à partir de NOUVEAUTES.txt.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { version } = require('../package.json');
const file = `Planque-Portable-${version}.exe`, dist = path.join(__dirname, '..', 'dist');
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(dist, file))).digest('hex');
fs.writeFileSync(path.join(dist, 'latest.json'), JSON.stringify({ version, file, sha256, notes: fs.readFileSync(path.join(__dirname, '..', 'NOUVEAUTES.txt'), 'utf8').trim() }, null, 2));
console.log(`latest.json prêt pour ${version}`);
