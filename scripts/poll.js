// Draait in GitHub Actions: haalt een tijd lang elke 30 s de P2000-feed op en commit
// nieuwe uitrukken in data/meldingen.json. De workflow start dit script elk uur opnieuw.
//   node scripts/poll.js [minuten]      (standaard 55)
'use strict';
const { execSync } = require('child_process');
const core = require('../lib/core');

const MINUTEN = Number(process.argv[2]) || 55;
const eind = Date.now() + MINUTEN * 60e3;
const sh = cmd => execSync(cmd, { stdio: 'inherit' });

function commit(bericht) {
  try {
    sh('git add data/meldingen.json');
    if (execSync('git diff --cached --quiet || echo x').toString().trim() !== 'x') return;
    sh(`git commit -q -m ${JSON.stringify(bericht)}`);
    for (let i = 0; i < 4; i++) {
      try { sh('git pull -q --rebase'); sh('git push -q'); return; }
      catch { execSync(`sleep ${2 ** (i + 1)}`); }
    }
  } catch (e) { console.warn('commit/push mislukt:', e.message); }
}

let laatsteTekst = '';
core.onEvent((type, m) => { if (type === 'melding') laatsteTekst = `${m.soort}: ${m.tekst}`.slice(0, 120); });

(async () => {
  console.log(`Pollen tot ${new Date(eind).toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam' })}`);
  while (Date.now() < eind) {
    await core.poll();
    if (core.isGewijzigd()) commit(`Uitruk: ${laatsteTekst || 'update'}`);
    await new Promise(r => setTimeout(r, core.CONFIG.pollSeconds * 1000));
  }
  core.bewaar();                 // status ('laatst gecontroleerd') bijwerken
  core.isGewijzigd();
  commit('Status bijgewerkt');
})();
