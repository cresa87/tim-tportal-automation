/**
 * server.js — GUI Server per TIM T-PORTAL Automation
 *
 * Avvio: npm run gui  (oppure: node gui/server.js)
 * URL:   http://localhost:3000
 *
 * FIX applicati:
 *  1. spawn senza shell:true — risolve DEP0190 e vulnerabilità sicurezza
 *  2. Headless via env GUI_HEADLESS — letto da playwright.config.ts
 *  3. Storico: tail del file automation.log invece di stdout
 *     (Winston scrive su file, non su stdout — TICKET_EVENT era invisibile)
 */

const express  = require('express');
const http     = require('http');
const path     = require('path');
const fs       = require('fs');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');
const DB = require('./database');

// ─── Configurazione ───────────────────────────────────────────────────────────
const PORT         = process.env.GUI_PORT || 3000;
const ROOT         = path.resolve(__dirname, '..');
const OUTPUT_PATH  = path.join(ROOT, 'src', 'output', 'ticket_number.txt');
const LOG_PATH     = path.join(ROOT, 'src', 'output', 'automation.log');
const HISTORY_PATH = path.join(ROOT, 'src', 'output', 'ticket_history.json');
const CONFIG_JSON  = path.join(ROOT, 'src', 'config', 'app-config.json');

// Migrazione eseguita dopo DB.ready (vedi fine file)

// Campi di una riga job_rows (usati dall'API /api/rows per costruire le risposte)
const ROW_FIELDS = [
  'sistemi', 'ambiente', 'sistema', 'attivita',
  'priorita', 'codiceScenario', 'tag', 'descrizioneBase', 'telefono',
];

// Valori del portale TIM T-PORTAL (dal codice HTML della modale reale)
// Gruppo Supporto: datasource inline nel JS della modale
// Ambiente/Sistema/Attività/Severità: caricati da API Kendo — questi sono i valori noti
// I valori reali possono variare per ambiente; la GUI mostra queste opzioni come default
// e l'utente può aggiungere valori manuali nel campo testo
const DROPDOWN_OPTIONS = {
  // datasource inline: {"Text":"Sistemi di QA","Value":"QA"}, {"Text":"Sistemi CCC","Value":"CCC"}
  sistemi: ['Sistemi CCC', 'Sistemi di QA'],

  // GetAmbienti — valori tipici TIM T-PORTAL (il portale mostrava CONSOLIDATO nell'HTML)
  ambiente: ['CONSOLIDATO', 'EVO', 'EVO2', 'EVO3', 'CONS', 'SIT', 'PREP', 'PROD'],

  // GetSistemi — dipende dall'ambiente selezionato; valori noti per CCC
  sistema: [
    'DBSS-CHF',
    'DBSS-CHF-CRM',
    'CCC',
    'CCC-FE',
    'CCC-BE',
    'OMS',
    'BSS',
    'TIBCO',
  ],

  // GetAttivita — valore fisso per Sistemi CCC
  attivita: ['Attività estemporanee'],

  // GetSeveritaProblema — index:1 nel widget significa che il primo valore reale
  // (dopo l'optionLabel "Selezionare la Severità") è il default
  priorita: [
    'DISSERVIZIO BLOCCANTE PER TEST AUTOMATION',
    'DISSERVIZIO NON BLOCCANTE',
    'RICHIESTA DI SUPPORTO',
    'RICHIESTA DI INFORMAZIONI',
  ],
};

// ─── App + WebSocket ──────────────────────────────────────────────────────────
const app    = express();
const server = http.createServer(app);
const wss    = new WebSocketServer({ server });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let runningProcess = null;
let isRunning      = false;

function broadcast(type, payload) {
  const msg = JSON.stringify({ type, ...payload });
  wss.clients.forEach(c => { if (c.readyState === 1) c.send(msg); });
}

wss.on('connection', ws => {
  ws.send(JSON.stringify({ type: 'connected', message: 'Connesso al server TIM Automation' }));
  ws.send(JSON.stringify({ type: 'status', running: isRunning }));
});

// ─── Log tail ─────────────────────────────────────────────────────────────────
// Winston scrive su file — leggiamo il log con fs.watch per catturare
// le righe TICKET_EVENT e trasmetterle via WebSocket in tempo reale.
// Questo è l'UNICO modo affidabile per leggere i log strutturati di Winston.

let logFileOffset  = 0;   // posizione ultima lettura nel file di log
let logWatcher     = null; // fs.watch handle

function startLogTail() {
  // Assicura che la directory output esista
  const dir = path.dirname(LOG_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  // Assicura che il file di log esista — fs.watch crasha se il file non esiste
  const logDir = path.dirname(LOG_PATH);
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
  if (!fs.existsSync(LOG_PATH)) fs.writeFileSync(LOG_PATH, '', 'utf-8');

  // Ricomincia dall'inizio del file ad ogni nuova esecuzione
  logFileOffset = fs.statSync(LOG_PATH).size; // salta le righe già scritte in precedenza

  // Rimuovi watcher precedente se presente
  if (logWatcher) { logWatcher.close(); logWatcher = null; }

  // fs.watch si attiva ad ogni scrittura sul file
  logWatcher = fs.watch(LOG_PATH, { persistent: false }, (eventType) => {
    if (eventType !== 'change') return;
    try {
      const stat = fs.statSync(LOG_PATH);
      if (stat.size <= logFileOffset) return; // file troncato o nessuna novità

      // Legge solo le nuove righe aggiunte dall'ultima lettura
      const fd  = fs.openSync(LOG_PATH, 'r');
      const len = stat.size - logFileOffset;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, logFileOffset);
      fs.closeSync(fd);
      logFileOffset = stat.size;

      const newText = buf.toString('utf-8');
      const lines   = newText.split('\n').filter(l => l.trim());

      lines.forEach(line => {
        // ── Determina il livello log dal formato Winston ─────────────────────
        // Formato: [2026-04-01T10:00:00.000Z] [INFO ] messaggio
        let level = 'INFO';
        if      (line.includes('[ERROR]'))  level = 'ERROR';
        else if (line.includes('[WARN ]'))  level = 'WARN';
        else if (line.includes('[DEBUG]'))  level = 'DEBUG';
        else if (line.includes('TICKET CREATO') || line.includes('✅')) level = 'SUCCESS';

        // Trasmette la riga grezza come log (rimuove il prefisso timestamp/livello
        // per una visualizzazione più pulita in UI)
        const cleanLine = line.replace(/^\[\d{4}-\d{2}-\d{2}T[^\]]+\]\s*\[\w+\s*\]\s*/, '');
        broadcast('log', { level, message: cleanLine || line });

        // ── Intercetta TICKET_EVENT ──────────────────────────────────────────
        // Questa riga viene emessa da ticketPage.ts subito dopo la creazione
        // del ticket e contiene tutti i metadati serializzati in JSON.
        const evtIdx = line.indexOf('TICKET_EVENT:');
        if (evtIdx !== -1) {
          try {
            const jsonStr = line.slice(evtIdx + 'TICKET_EVENT:'.length).trim();
            const evt = JSON.parse(jsonStr);
            const entry = {
              timestamp:           new Date().toISOString(),
              ticketNumber:        evt.ticketNumber        || '',
              codiceScenario:      evt.codiceScenario      || '',
              tag:                 evt.tag                 || '(nessun tag)',
              ambiente:            evt.ambiente            || '',
              sistema:             evt.sistema             || '',
              resultDescription:   evt.resultDescription   || '',
              bid:                 evt.bid                 || '',
              ultimoStepKO:        evt.ultimoStepKO        || '',
              ultimoStepOK:        evt.ultimoStepOK        || '',
              executionScenarioId: evt.executionScenarioId || '',
            };
            appendHistory(entry);
            broadcast('ticket', { number: evt.ticketNumber, entry });
          } catch (parseErr) {
            // JSON malformato — ignora silenziosamente
          }
        }
      });
    } catch (err) {
      // Errore lettura file — ignora (può accadere se il file viene ruotato)
    }
  });
}

function stopLogTail() {
  if (logWatcher) { logWatcher.close(); logWatcher = null; }
}

// ─── Job rows helpers — delegati al DB ───────────────────────────────────────
// Il CSV non viene più usato — le righe sono salvate nel DB SQLite.

// ─── History helpers — delegati al DB SQLite ─────────────────────────────────

function readHistory()        { return DB.getAllTickets(); }
function appendHistory(entry) { DB.upsertTicket(entry); }

// ─── REST API ─────────────────────────────────────────────────────────────────

app.get('/api/status', (req, res) => {
  res.json({ running: isRunning, pid: runningProcess?.pid || null });
});

app.get('/api/options', (req, res) => {
  res.json(DROPDOWN_OPTIONS);
});

// GET /api/rows — legge le righe da DB
app.get('/api/rows', (req, res) => {
  try { res.json({ rows: DB.getAllJobRows(), headers: ROW_FIELDS }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/rows — salva tutte le righe in blocco
app.post('/api/rows', (req, res) => {
  try {
    const { rows } = req.body;
    if (!Array.isArray(rows)) return res.status(400).json({ error: 'rows deve essere un array' });
    DB.saveAllJobRows(rows);
    res.json({ ok: true, count: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/rows/add — aggiunge una riga
app.post('/api/rows/add', (req, res) => {
  try {
    const id = DB.insertJobRow(req.body);
    res.json({ ok: true, id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PUT /api/rows/:id — aggiorna una riga
app.put('/api/rows/:id', (req, res) => {
  try {
    DB.updateJobRow(parseInt(req.params.id), req.body);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// DELETE /api/rows/:id — elimina una riga
app.delete('/api/rows/:id', (req, res) => {
  try {
    DB.deleteJobRow(parseInt(req.params.id));
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});


// POST /api/run — avvia i test Playwright
app.post('/api/run', (req, res) => {
  if (isRunning) return res.status(409).json({ error: 'Test già in esecuzione' });

  const { headed = true } = req.body;

  // Avvisa se Chromium non è installato
  if (!checkChromium()) {
    broadcast('log', { level: 'ERROR', message: '❌ Chromium non installato! Esegui: npx playwright install chromium' });
    isRunning = false;
    return res.status(500).json({ error: 'Chromium non installato. Esegui: npx playwright install chromium' });
  }

  broadcast('log', { level: 'INFO', message: `▶  Avvio test Playwright (browser: ${headed ? 'visibile' : 'headless'})` });
  broadcast('status', { running: true });

  isRunning = true;
  const currentRunId = DB.startRun(headed);

  // Scrive le righe attive dal DB in un file JSON temporaneo
  // che createTicket.test.ts legge all'avvio (Playwright non può accedere al DB)
  const jobRows = DB.getAllJobRows().filter(r => r.abilitata);
  const jobRowsPath = path.join(ROOT, 'src', 'data', 'job_rows.json');
  fs.writeFileSync(jobRowsPath, JSON.stringify(jobRows, null, 2), 'utf-8');
  broadcast('log', { level: 'INFO', message: `Righe da elaborare: ${jobRows.length}` });

  if (jobRows.length === 0) {
    isRunning = false;
    broadcast('log', { level: 'ERROR', message: 'Nessuna riga abilitata nel DB. Aggiungile nel tab Righe della GUI.' });
    broadcast('status', { running: false });
    return res.status(400).json({ error: 'Nessuna riga abilitata' });
  }

  // ── Headless via variabile d'ambiente ─────────────────────────────────────
  // playwright.config.ts legge GUI_HEADLESS per decidere se aprire il browser.
  const childEnv = {
    ...process.env,
    GUI_HEADLESS: headed ? 'false' : 'true',  // headed=true → headless=false
  };

  // ── Cross-platform spawn ───────────────────────────────────────────────────
  // Su Windows i file .cmd (npx.cmd) NON possono essere eseguiti con spawn
  // senza shell:true — causa EINVAL. Su Windows usiamo quindi shell:true
  // ma passiamo solo comandi fissi (nessun input utente nei parametri)
  // quindi non c'è rischio di injection.
  // Su Linux/Mac usiamo shell:false (più sicuro).
  const isWin = process.platform === 'win32';

  // Su Windows con shell:true gli argomenti devono essere passati come stringa
  // per evitare DEP0190. Su Linux/Mac usiamo array senza shell.
  let runCmd, runArgs, runOpts;
  if (isWin) {
    runCmd  = 'npx playwright test --reporter=list';
    runArgs = [];
    runOpts = { cwd: ROOT, env: childEnv, shell: true };
  } else {
    runCmd  = 'npx';
    runArgs = ['playwright', 'test', '--reporter=list'];
    runOpts = { cwd: ROOT, env: childEnv, shell: false };
  }

  runningProcess = spawn(runCmd, runArgs, runOpts);

  // ── FIX 3: log da stdout (output Playwright reporter) ─────────────────────
  // Lo stdout cattura il reporter Playwright (righe "✓ passed", "✘ failed", ecc.)
  // I log strutturati di Winston (incluso TICKET_EVENT) arrivano invece dal file.
  runningProcess.stdout.on('data', data => {
    data.toString().split('\n').filter(l => l.trim()).forEach(line => {
      let level = 'INFO';
      if (line.includes('✘') || line.includes('failed') || line.includes('Error')) level = 'ERROR';
      else if (line.includes('✓') || line.includes('passed')) level = 'SUCCESS';
      broadcast('log', { level, message: line });
    });
  });

  runningProcess.stderr.on('data', data => {
    data.toString().split('\n').filter(l => l.trim()).forEach(line => {
      // Filtra warning di deprecazione di Node — non utili in UI
      if (line.includes('DeprecationWarning') || line.includes('[DEP')) return;
      broadcast('log', { level: 'ERROR', message: line });
    });
  });

  // Avvia tail del file di log per catturare TICKET_EVENT e log Winston
  startLogTail();

  runningProcess.on('close', code => {
    isRunning      = false;
    runningProcess = null;

    // Breve attesa per assicurarsi che Winston abbia scritto l'ultima riga
    setTimeout(() => {
      stopLogTail();

      // Conta i ticket creati in questa run
      const ticketCount = DB.getAllTickets().filter(t => {
        const ts = new Date(t.createdAt || t.timestamp).getTime();
        return Date.now() - ts < 300000; // ultimi 5 minuti
      }).length;
      DB.endRun(currentRunId, code, ticketCount);

      const success = code === 0;
      broadcast('done', {
        code,
        success,
        message: success
          ? '✅ Test completati con successo'
          : `❌ Test terminati con codice ${code}`,
      });
      broadcast('status', { running: false });
    }, 1500);
  });

  res.json({ ok: true, pid: runningProcess.pid });
});

app.post('/api/stop', (req, res) => {
  if (!isRunning || !runningProcess) {
    return res.json({ ok: false, message: 'Nessun processo attivo' });
  }
  runningProcess.kill('SIGTERM');
  broadcast('log', { level: 'WARN', message: 'Esecuzione interrotta dall\'utente' });
  res.json({ ok: true });
});

app.get('/api/history', (req, res) => {
  res.json({ history: DB.getAllTickets() });
});

app.delete('/api/history', (req, res) => {
  DB.clearTickets();
  res.json({ ok: true });
});

// GET /api/runs — storico esecuzioni
app.get('/api/runs', (req, res) => {
  res.json({ runs: DB.getRecentRuns(50) });
});

app.get('/api/log', (req, res) => {
  if (!fs.existsSync(LOG_PATH)) return res.json({ lines: [] });
  const lines = fs.readFileSync(LOG_PATH, 'utf-8')
    .split('\n').filter(l => l.trim()).slice(-200);
  res.json({ lines });
});

// ─── Verifica Chromium installato ────────────────────────────────────────────
function checkChromium() {
  const possiblePaths = [
    path.join(process.env.LOCALAPPDATA || '', 'ms-playwright'),
    path.join(process.env.HOME || '', '.cache', 'ms-playwright'),
  ];
  const found = possiblePaths.some(p => fs.existsSync(p) &&
    fs.readdirSync(p).some(d => d.startsWith('chromium')));

  if (!found) {
    console.warn('');
    console.warn('  ⚠️  ATTENZIONE: Chromium non trovato!');
    console.warn('  Esegui il seguente comando prima di avviare i test:');
    console.warn('');
    console.warn('      npx playwright install chromium');
    console.warn('');
  }
  return found;
}

// ─── Start — attende inizializzazione DB prima di avviare il server ─────────
DB.ready.then(() => {
  // Migrazione automatica (solo al primo avvio)
  DB.migrateFromJson(HISTORY_PATH, CONFIG_JSON);
  // Migrazione CSV legacy (se esiste ancora)
  const legacyCsvPath = path.join(ROOT, 'src', 'data', 'input.csv');
  DB.migrateCsvToDb(legacyCsvPath);

  server.listen(PORT, () => {
    console.log('');
    console.log('╔══════════════════════════════════════════════╗');
    console.log('║   TIM T-PORTAL Automation — GUI Server       ║');
    console.log('╚══════════════════════════════════════════════╝');
    console.log(`   URL:  http://localhost:${PORT}`);
    console.log('   Stop: CTRL+C');
    console.log('');
    checkChromium();

    setTimeout(() => {
      if (process.platform === 'win32') {
        spawn('cmd', ['/c', 'start', `http://localhost:${PORT}`], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('open', [`http://localhost:${PORT}`], { detached: true, stdio: 'ignore' }).unref();
      }
    }, 600);
  });
}).catch(err => {
  console.error('Errore inizializzazione database:', err);
  process.exit(1);
});

// ═════════════════════════════════════════════════════════════════════════════
// IMPOSTAZIONI — lettura/scrittura su SQLite
// ═════════════════════════════════════════════════════════════════════════════

function readConfig() {
  // Legge dal profilo attivo (nuova struttura) con fallback alle impostazioni legacy
  const active = DB.getActiveConfig();

  // Utente T-Portal attivo
  let tportal = { username: '', password: '' };
  if (active.tportalUsername) {
    const u = DB.getTportalUser(active.tportalUsername);
    if (u) tportal = { username: u.username, password: u.password };
  } else {
    // fallback a settings legacy
    const s = DB.getSettings();
    tportal = s.tportal || tportal;
  }

  // Profilo mail attivo
  let mail = { smtpHost: 'smtp.gmail.com', smtpPort: 587, smtpSecurity: 'starttls',
               nomeMittente: '', mittente: '', passwordMail: '', to: [], cc: [] };
  if (active.mailProfileNome) {
    const p = DB.getMailProfile(active.mailProfileNome);
    if (p) mail = { smtpHost: p.smtpHost, smtpPort: p.smtpPort, smtpSecurity: p.smtpSecurity,
                    nomeMittente: p.nomeMittente, mittente: p.mittente, passwordMail: p.passwordMail,
                    to: p.toList, cc: p.ccList };
  } else {
    const s = DB.getSettings();
    mail = s.mail || mail;
  }

  return { tportal, mail };
}

function writeConfig(cfg) {
  // Scrivi nelle tabelle dedicate
  if (cfg.tportal?.username) {
    DB.upsertTportalUser(cfg.tportal.username, cfg.tportal.password || '', '');
    DB.setActiveConfig(cfg.tportal.username, undefined);
    if (cfg.tportal.password && cfg.tportal.password !== '••••••••') {
      updateEnvCredentials(cfg.tportal.username, cfg.tportal.password);
    }
  }
  if (cfg.mail?.mittente) {
    const profileName = cfg.mail.mittente;  // usa email come nome profilo se non specificato
    DB.upsertMailProfile({
      nome:         cfg.mail.nomeMittente || profileName,
      nomeMittente: cfg.mail.nomeMittente || '',
      mittente:     cfg.mail.mittente,
      passwordMail: cfg.mail.passwordMail !== '••••••••' ? (cfg.mail.passwordMail || '') : '',
      smtpHost:     cfg.mail.smtpHost     || 'smtp.gmail.com',
      smtpPort:     cfg.mail.smtpPort     || 587,
      smtpSecurity: cfg.mail.smtpSecurity || 'starttls',
      toList:       cfg.mail.to           || [],
      ccList:       cfg.mail.cc           || [],
    });
    DB.setActiveConfig(undefined, cfg.mail.nomeMittente || profileName);
  }
  // Mantieni anche in settings per retrocompatibilità
  DB.saveSettings(cfg);
}

// GET /api/config — legge la configurazione (password oscurata)
app.get('/api/config', (req, res) => {
  const cfg = readConfig();
  // Non espone mai le password al frontend — restituisce solo se sono impostate
  const safe = JSON.parse(JSON.stringify(cfg));
  if (safe.tportal?.password)   safe.tportal.password   = '••••••••';
  if (safe.mail?.passwordMail)  safe.mail.passwordMail  = '••••••••';
  res.json(safe);
});

// POST /api/config — salva la configurazione
app.post('/api/config', (req, res) => {
  try {
    const incoming = req.body;
    const current  = readConfig();

    // Mantieni le password esistenti se l'utente non le ha cambiate (placeholder ••••)
    if (incoming.tportal?.password === '••••••••') {
      incoming.tportal.password = current.tportal?.password || '';
    }
    if (incoming.mail?.passwordMail === '••••••••') {
      incoming.mail.passwordMail = current.mail?.passwordMail || '';
    }

    writeConfig(incoming);

    // Aggiorna anche il .env per le credenziali TPortal usate da Playwright
    const envPath = path.join(ROOT, '.env');
    let envContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf-8') : '';
    envContent = updateEnvVar(envContent, 'TIM_USERNAME', incoming.tportal?.username || '');
    envContent = updateEnvVar(envContent, 'TIM_PASSWORD', incoming.tportal?.password || '');
    fs.writeFileSync(envPath, envContent, 'utf-8');

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function updateEnvVar(content, key, value) {
  const escaped = value.replace(/"/g, '\\"');
  const regex   = new RegExp(`^${key}=.*$`, 'm');
  const line    = `${key}="${escaped}"`;
  return regex.test(content) ? content.replace(regex, line) : content + `\n${line}`;
}

function updateEnvCredentials(username, password) {
  const envPath = path.join(ROOT, '.env');
  let envContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf-8') : '';
  envContent = updateEnvVar(envContent, 'TIM_USERNAME', username || '');
  envContent = updateEnvVar(envContent, 'TIM_PASSWORD', password || '');
  fs.writeFileSync(envPath, envContent, 'utf-8');
}

// ═════════════════════════════════════════════════════════════════════════════
// API — UTENZE TPORTAL
// ═════════════════════════════════════════════════════════════════════════════

app.get('/api/tportal-users', (req, res) => {
  res.json({ users: DB.getAllTportalUsers() });
});

app.post('/api/tportal-users', (req, res) => {
  try {
    const { username, password, note } = req.body;
    if (!username) return res.status(400).json({ error: 'username obbligatorio' });
    DB.upsertTportalUser(username, password, note);
    // Aggiorna .env se è l'utente attivo
    const active = DB.getActiveConfig();
    if (!active.tportalUsername || active.tportalUsername === username) {
      DB.setActiveConfig(username, undefined);
      const user = DB.getTportalUser(username);
      if (user) updateEnvCredentials(user.username, user.password);
    }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/tportal-users/:id', (req, res) => {
  DB.deleteTportalUser(parseInt(req.params.id));
  res.json({ ok: true });
});

// Seleziona utente attivo — aggiorna .env
app.post('/api/tportal-users/activate', (req, res) => {
  try {
    const { username } = req.body;
    const user = DB.getTportalUser(username);
    if (!user) return res.status(404).json({ error: 'Utente non trovato' });
    DB.setActiveConfig(username, undefined);
    updateEnvCredentials(user.username, user.password);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ═════════════════════════════════════════════════════════════════════════════
// API — PROFILI EMAIL
// ═════════════════════════════════════════════════════════════════════════════

app.get('/api/mail-profiles', (req, res) => {
  // Non espone le password
  const profiles = DB.getAllMailProfiles().map(p => ({
    ...p, passwordMail: p.passwordMail ? '••••••••' : '',
  }));
  res.json({ profiles });
});

app.post('/api/mail-profiles', (req, res) => {
  try {
    const profile = req.body;
    if (!profile.nome)    return res.status(400).json({ error: 'nome obbligatorio' });
    if (!profile.mittente) return res.status(400).json({ error: 'mittente obbligatorio' });
    // Se password è placeholder mantieni quella esistente
    if (profile.passwordMail === '••••••••') {
      const existing = DB.getMailProfile(profile.nome);
      profile.passwordMail = existing?.passwordMail || '';
    }
    DB.upsertMailProfile(profile);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/mail-profiles/:id', (req, res) => {
  DB.deleteMailProfile(parseInt(req.params.id));
  res.json({ ok: true });
});

// POST /api/mail-profiles/:id/logo — upload logo come base64
app.post('/api/mail-profiles/:id/logo', (req, res) => {
  try {
    const { logoBase64, logoMimeType, nome } = req.body;
    if (!logoBase64) return res.status(400).json({ error: 'logoBase64 obbligatorio' });
    const profile = DB.getMailProfile(nome);
    if (!profile) return res.status(404).json({ error: 'Profilo non trovato' });
    DB.upsertMailProfile({ ...profile, logoBase64, logoMimeType: logoMimeType || 'image/png' });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/mail-profiles/logo — salva logo base64 nel profilo
app.post('/api/mail-profiles/logo', (req, res) => {
  try {
    const { nome, logoBase64, logoMimeType } = req.body;
    if (!nome)      return res.status(400).json({ error: 'nome obbligatorio' });
    if (!logoBase64) return res.status(400).json({ error: 'logoBase64 obbligatorio' });
    const profile = DB.getMailProfile(nome);
    if (!profile) return res.status(404).json({ error: 'Profilo non trovato' });
    DB.upsertMailProfile({ ...profile, logoBase64, logoMimeType: logoMimeType || 'image/png' });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Seleziona profilo attivo
app.post('/api/mail-profiles/activate', (req, res) => {
  try {
    const { nome } = req.body;
    const profile = DB.getMailProfile(nome);
    if (!profile) return res.status(404).json({ error: 'Profilo non trovato' });
    DB.setActiveConfig(undefined, nome);
    res.json({ ok: true, profile: { ...profile, passwordMail: '••••••••' } });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/active-config — config attiva (utente + profilo mail)
app.get('/api/active-config', (req, res) => {
  const active = DB.getActiveConfig();
  res.json(active);
});

// ═════════════════════════════════════════════════════════════════════════════
// MAIL — invio con nodemailer
// ═════════════════════════════════════════════════════════════════════════════

const nodemailer = require('nodemailer');

/**
 * Costruisce l'oggetto della mail in modo dinamico:
 * TEST AUTOMATION TIM - {ambiente} - TAG: {tag} - {resultDescription} - Ticket {ticketNumber}
 */
function buildMailSubject(entry) {
  const parts = ['TEST AUTOMATION TIM'];
  if (entry.ambiente)          parts.push(entry.ambiente.toUpperCase());
  if (entry.tag)               parts.push(`TAG: ${entry.tag}`);
  if (entry.resultDescription) parts.push(`Errore: ${entry.resultDescription.substring(0, 80)}`);
  if (entry.ticketNumber)      parts.push(`Ticket ${entry.ticketNumber}`);
  return parts.join(' - ');
}

/**
 * Scarica lo screenshot dall'API HTTP del server MDC e lo salva localmente.
 * URL: GET https://mdc.telecomitalia.local/files/ccc/images/screenshots/{executionItemId}.png
 * Usa executionItemId (non executionScenarioId) come da specifica.
 */
async function downloadScreenshotFromApi(executionItemId) {
  if (!executionItemId) return null;

  const dir = path.join(ROOT, 'src', 'output', 'screenshots');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const localFile = path.join(dir, `${executionItemId}.png`);

  // Se già scaricato in precedenza, riusa
  if (fs.existsSync(localFile)) {
    console.log(`Screenshot già presente localmente: ${localFile}`);
    return localFile;
  }

  const url = `https://mdc.telecomitalia.local/files/ccc/images/screenshots/${executionItemId}.png`;
  console.log(`Download screenshot da API: ${url}`);

  return new Promise((resolve) => {
    const https = require('https');
    const agent = new https.Agent({ rejectUnauthorized: false });
    const file  = fs.createWriteStream(localFile);

    https.get(url, { agent }, (res) => {
      if (res.statusCode !== 200) {
        file.close();
        fs.unlink(localFile, () => {});
        console.warn(`Screenshot API risposta ${res.statusCode} per ${executionItemId}`);
        resolve(null);
        return;
      }
      res.pipe(file);
      file.on('finish', () => {
        file.close();
        console.log(`Screenshot scaricato: ${localFile}`);
        resolve(localFile);
      });
    }).on('error', (err) => {
      file.close();
      fs.unlink(localFile, () => {});
      console.warn(`Errore download screenshot API: ${err.message}`);
      resolve(null);
    });
  });
}

/**
 * Cerca il miglior screenshot disponibile per un ticket.
 * Priorità:
 *   1. API HTTP {executionItemId}.png (mdc.telecomitalia.local)
 *   2. Screenshot post-submit Playwright: *_05_post_submit.png
 *   3. Screenshot pre-submit:  *_04_pre_submit.png
 *   4. Screenshot form compilato: *_03_campi_compilati.png
 */
async function findBestScreenshot(entry) {
  const dir = path.join(ROOT, 'src', 'output', 'screenshots');

  // 1. Screenshot API HTTP con executionItemId
  if (entry.executionItemId) {
    const apiFile = await downloadScreenshotFromApi(entry.executionItemId);
    if (apiFile) return apiFile;
  }

  // 2-4. Fallback: screenshot Playwright locali, più recente prima
  if (!fs.existsSync(dir)) return null;

  const candidates = ['05_post_submit', '04_pre_submit', '03_campi_compilati'];
  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.png'))
    .map(f => ({ name: f, time: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.time - a.time);

  for (const suffix of candidates) {
    const match = files.find(f => f.name.includes(suffix));
    if (match) {
      console.log(`Screenshot Playwright selezionato: ${match.name}`);
      return path.join(dir, match.name);
    }
  }

  return null;
}

/**
 * Costruisce il corpo HTML della mail.
 * hasScreenshot: se true, include immagine inline via cid:screenshot
 * mailCfg: configurazione profilo mail (per nomeMittente e logo)
 */
function buildMailBody(entry, hasScreenshot, mailCfg) {
  const bidRow = entry.bid
    ? `<tr><td style="padding:6px 12px;font-weight:bold;color:#444">BID</td>
           <td style="padding:6px 12px;font-family:monospace">${entry.bid}</td></tr>`
    : '';

  // Screenshot inline nel corpo tramite cid:screenshot
  const screenshotSection = hasScreenshot
    ? `<p style="font-weight:bold;color:#333;margin:16px 0 8px">Screenshot dell'errore:</p>
       <img src="cid:screenshot"
            alt="Screenshot errore"
            style="max-width:100%;border:1px solid #ddd;border-radius:4px;display:block;margin-bottom:16px">`
    : `<p style="color:#999;font-size:12px;font-style:italic">Screenshot non disponibile.</p>`;

  // Firma: nome mittente + logo aziendale se caricato
  const nomeFirma  = mailCfg?.nomeMittente || '';
  const logoB64    = mailCfg?.logoBase64   || '';
  const logoMime   = mailCfg?.logoMimeType || 'image/png';

  const firmaSection = `
    <table style="border-collapse:collapse;margin-top:8px">
      <tr>
        ${logoB64 ? `<td style="padding-right:16px;vertical-align:middle">
          <img src="cid:logo_firma" alt="Logo" style="height:60px;width:auto;display:block">
        </td>` : ''}
        <td style="vertical-align:middle">
          ${nomeFirma ? `<div style="font-weight:bold;color:#222;font-size:14px">${nomeFirma}</div>` : ''}
          <div style="color:#555;font-size:12px">TIM T-PORTAL Automation</div>
        </td>
      </tr>
    </table>`;

  return `<!DOCTYPE html>
<html lang="it">
<head><meta charset="UTF-8"></head>
<body style="font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#222;max-width:800px;margin:0 auto;padding:20px 0">

  <p>Ciao,</p>
  <p>In fase di esecuzione degli scenari automatici stiamo ricevendo il seguente errore:</p>

  <div style="background:#fff3f3;border-left:4px solid #cc0000;padding:12px 16px;border-radius:0 4px 4px 0;margin:16px 0">
    <strong style="color:#cc0000">Errore rilevato:</strong><br>
    <span style="font-family:monospace">${entry.resultDescription || 'N/D'}</span>
  </div>

  ${bidRow ? `
  <table style="border-collapse:collapse;background:#f8f9fa;border:1px solid #dee2e6;border-radius:4px;margin:16px 0;width:auto">
    <tbody>${bidRow}</tbody>
  </table>` : ''}

  <p>Potreste verificare?</p>

  <div style="background:#e8f4e8;border:1px solid #4caf50;border-radius:4px;padding:14px 18px;margin:16px 0;font-size:16px">
    🎟️ <strong>Ticket aperto:</strong>
    <span style="font-size:18px;font-weight:bold;color:#002b7f;margin-left:8px">${entry.ticketNumber || 'N/D'}</span>
  </div>

  <table style="border-collapse:collapse;color:#555;font-size:12px;margin:8px 0 16px">
    <tr><td style="padding:3px 12px 3px 0;font-weight:bold">Scenario:</td><td>${entry.codiceScenario || 'N/D'}</td></tr>
    <tr><td style="padding:3px 12px 3px 0;font-weight:bold">TAG:</td><td>${entry.tag || 'N/D'}</td></tr>
    <tr><td style="padding:3px 12px 3px 0;font-weight:bold">Ambiente:</td><td>${entry.ambiente || 'N/D'}</td></tr>
    <tr><td style="padding:3px 12px 3px 0;font-weight:bold">Sistema:</td><td>${entry.sistema || 'N/D'}</td></tr>
    <tr><td style="padding:3px 12px 3px 0;font-weight:bold">Data:</td><td>${new Date(entry.timestamp).toLocaleString('it-IT')}</td></tr>
  </table>

  ${screenshotSection}

  <hr style="border:none;border-top:1px solid #eee;margin:24px 0">
  ${firmaSection}

</body>
</html>`;
}

/**
 * Crea il transporter nodemailer in base alla configurazione SMTP.
 * Supporta STARTTLS (porta 587), SSL/TLS (porta 465) e nessuna sicurezza.
 */
function buildTransporter(mailCfg) {
  const security = mailCfg.smtpSecurity || 'starttls';
  return nodemailer.createTransport({
    host:   mailCfg.smtpHost,
    port:   mailCfg.smtpPort  || 587,
    secure: security === 'ssl',           // true solo per SSL/TLS porta 465
    requireTLS: security === 'starttls',  // forza STARTTLS su porta 587
    auth: {
      user: mailCfg.mittente,
      pass: mailCfg.passwordMail,
    },
    tls: {
      rejectUnauthorized: false,   // accetta certificati self-signed (reti aziendali)
    },
  });
}

// POST /api/mail/test — verifica connessione SMTP senza inviare mail
app.post('/api/mail/test', async (req, res) => {
  const { smtpHost, smtpPort, smtpSecurity, mittente, passwordMail } = req.body;
  if (!smtpHost || !mittente) {
    return res.status(400).json({ error: 'smtpHost e mittente sono obbligatori' });
  }

  // Se password non fornita (placeholder) usa quella salvata
  let passToUse = passwordMail;
  if (!passToUse || passToUse === '••••••••') {
    passToUse = readConfig().mail?.passwordMail || '';
  }

  try {
    const transporter = buildTransporter({ smtpHost, smtpPort, smtpSecurity, mittente, passwordMail: passToUse });
    await transporter.verify();  // verifica connessione e autenticazione
    res.json({ ok: true });
  } catch (err) {
    res.json({ ok: false, error: err.message });
  }
});

// POST /api/mail/send — invia la mail per un ticket specifico
app.post('/api/mail/send', async (req, res) => {
  const { ticketNumber } = req.body;
  if (!ticketNumber) return res.status(400).json({ error: 'ticketNumber obbligatorio' });

  const cfg = readConfig();
  const mailCfg = cfg.mail;

  if (!mailCfg?.mittente || !mailCfg?.passwordMail) {
    return res.status(400).json({ error: 'Configura mittente e password mail nelle Impostazioni' });
  }
  if (!mailCfg.to?.length) {
    return res.status(400).json({ error: 'Configura almeno un destinatario TO nelle Impostazioni' });
  }

  // Trova il ticket nello storico
  const history = readHistory();
  const entry   = history.find(h => h.ticketNumber === ticketNumber);
  if (!entry) return res.status(404).json({ error: `Ticket ${ticketNumber} non trovato nello storico` });

  try {
    const transporter = buildTransporter(mailCfg);

    // Scarica lo screenshot dall'API prima di costruire il body
    // GET https://mdc.telecomitalia.local/files/ccc/images/screenshots/{executionItemId}.png
    const screenshotFile = await findBestScreenshot(entry);
    const hasScreenshot  = !!screenshotFile;

    const subject  = buildMailSubject(entry);
    const htmlBody = buildMailBody(entry, hasScreenshot, mailCfg);

    // Allegati: screenshot + logo firma (entrambi inline via cid)
    const attachments = [];

    if (screenshotFile) {
      attachments.push({
        filename: `screenshot_${entry.ticketNumber || 'ticket'}.png`,
        path:     screenshotFile,
        cid:      'screenshot',   // <img src="cid:screenshot"> nel body
      });
      console.log(`Screenshot inline: ${path.basename(screenshotFile)}`);
    } else {
      console.log(`Nessuno screenshot per ticket ${ticketNumber}`);
    }

    // Logo aziendale dalla firma del profilo mail
    if (mailCfg.logoBase64) {
      attachments.push({
        filename:    'logo_firma.png',
        content:     Buffer.from(mailCfg.logoBase64, 'base64'),
        contentType: mailCfg.logoMimeType || 'image/png',
        cid:         'logo_firma',  // <img src="cid:logo_firma"> nel body
      });
    }

    // Costruisce il campo FROM: "Cognome Nome <email>" se nomeMittente e' configurato
    const fromField = mailCfg.nomeMittente
      ? `"${mailCfg.nomeMittente}" <${mailCfg.mittente}>`
      : mailCfg.mittente;

    await transporter.sendMail({
      from:        fromField,
      to:          mailCfg.to.join(', '),
      cc:          (mailCfg.cc || []).join(', '),
      subject,
      html:        htmlBody,
      attachments,
    });

    // Marca ticket come mail inviata nel DB
    DB.setMailSent(ticketNumber);

    console.log(`Mail inviata per ticket ${ticketNumber}: ${subject}`);
    res.json({ ok: true, subject });
  } catch (err) {
    console.error('Errore invio mail:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/mail/preview — restituisce l'anteprima HTML della mail
app.post('/api/mail/preview', (req, res) => {
  const { ticketNumber } = req.body;
  const history = readHistory();
  const entry   = history.find(h => h.ticketNumber === ticketNumber)
    || { ticketNumber, resultDescription: 'Anteprima', ambiente: 'EVO2', tag: 'TAG', bid: 'BID', codiceScenario: 'CCC_002_CC', sistema: 'DBSS-CHF', timestamp: new Date().toISOString() };

  res.json({
    subject: buildMailSubject(entry),
    body:    buildMailBody(entry, false),  // anteprima senza immagine reale
  });
});
