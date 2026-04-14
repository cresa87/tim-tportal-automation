/**
 * export-rows.js
 * Esporta le righe attive dal DB in src/data/job_rows.json
 * Usato quando si vuole lanciare i test da CLI senza la GUI:
 *
 *   npm run gui:export && npx playwright test --headed
 */

const path = require('path');
const fs   = require('fs');
const DB   = require('./database');

DB.ready.then(() => {
  const rows     = DB.getAllJobRows().filter(r => r.abilitata);
  const outPath  = path.join(__dirname, '..', 'src', 'data', 'job_rows.json');
  fs.writeFileSync(outPath, JSON.stringify(rows, null, 2), 'utf-8');
  console.log(`Esportate ${rows.length} righe in ${outPath}`);
  process.exit(0);
});
