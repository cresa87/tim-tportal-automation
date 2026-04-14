/**
 * database.js
 * Modulo SQLite per la persistenza dei dati.
 * Usa sql.js (SQLite compilato in WebAssembly) — zero dipendenze native,
 * funziona su Windows senza Visual Studio o node-gyp.
 *
 * File DB: src/data/automation.db
 */

const path  = require('path');
const fs    = require('fs');

const ROOT    = path.resolve(__dirname, '..');
const DB_DIR  = path.join(ROOT, 'src', 'data');
const DB_PATH = path.join(DB_DIR, 'automation.db');

if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

// sql.js lavora in memoria — carichiamo il file all'avvio e lo salviamo ad ogni scrittura
const initSqlJs = require('sql.js');

let db = null;  // istanza sql.js Database (sincrona)

// ── Inizializzazione sincrona tramite IIFE ────────────────────────────────────
// sql.js è asincrono nell'inizializzazione del WASM, ma poi è completamente
// sincrono. Usiamo una promessa che viene risolta prima di esportare.

const ready = initSqlJs().then(SQL => {
  if (fs.existsSync(DB_PATH)) {
    const buf = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buf);
  } else {
    db = new SQL.Database();
  }

  // Schema
  db.run(`
    CREATE TABLE IF NOT EXISTS settings (
      key       TEXT PRIMARY KEY,
      value     TEXT NOT NULL,
      updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      ticketNumber        TEXT NOT NULL,
      codiceScenario      TEXT,
      tag                 TEXT,
      ambiente            TEXT,
      sistema             TEXT,
      resultDescription   TEXT,
      bid                 TEXT,
      ultimoStepKO        TEXT,
      ultimoStepOK        TEXT,
      executionScenarioId TEXT,
      executionItemId     TEXT,
      screenshotPath      TEXT,
      mailInviata         INTEGER DEFAULT 0,
      mailTimestamp       TEXT,
      createdAt           TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS runs (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      startedAt   TEXT NOT NULL DEFAULT (datetime('now')),
      endedAt     TEXT,
      exitCode    INTEGER,
      success     INTEGER DEFAULT 0,
      headed      INTEGER DEFAULT 1,
      ticketCount INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS job_rows (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      sortOrder       INTEGER NOT NULL DEFAULT 0,
      sistemi         TEXT NOT NULL DEFAULT 'Sistemi CCC',
      ambiente        TEXT NOT NULL DEFAULT 'EVO2',
      sistema         TEXT NOT NULL DEFAULT 'DBSS-CHF',
      attivita        TEXT NOT NULL DEFAULT 'Attività estemporanee',
      priorita        TEXT NOT NULL DEFAULT 'DISSERVIZIO BLOCCANTE PER TEST AUTOMATION',
      codiceScenario  TEXT NOT NULL DEFAULT '',
      tag             TEXT NOT NULL DEFAULT '',
      descrizioneBase TEXT NOT NULL DEFAULT '',
      telefono        TEXT NOT NULL DEFAULT '',
      abilitata       INTEGER NOT NULL DEFAULT 1,
      createdAt       TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt       TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Utenze T-Portal (possono essere multiple)
    CREATE TABLE IF NOT EXISTS tportal_users (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      username  TEXT NOT NULL UNIQUE,
      password  TEXT NOT NULL,
      note      TEXT NOT NULL DEFAULT '',
      attivo    INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Profili email (possono essere multipli)
    CREATE TABLE IF NOT EXISTS mail_profiles (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      nome         TEXT NOT NULL UNIQUE,
      nomeMittente TEXT NOT NULL DEFAULT '',
      mittente     TEXT NOT NULL,
      passwordMail TEXT NOT NULL,
      smtpHost     TEXT NOT NULL DEFAULT 'smtp.gmail.com',
      smtpPort     INTEGER NOT NULL DEFAULT 587,
      smtpSecurity TEXT NOT NULL DEFAULT 'starttls',
      toList       TEXT NOT NULL DEFAULT '[]',
      ccList       TEXT NOT NULL DEFAULT '[]',
      attivo       INTEGER NOT NULL DEFAULT 1,
      createdAt    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_tickets_number   ON tickets(ticketNumber);
    CREATE INDEX IF NOT EXISTS idx_tickets_tag      ON tickets(tag);
    CREATE INDEX IF NOT EXISTS idx_tickets_created  ON tickets(createdAt);
    CREATE INDEX IF NOT EXISTS idx_job_rows_order   ON job_rows(sortOrder);

    CREATE TABLE IF NOT EXISTS tportal_users (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      username  TEXT NOT NULL UNIQUE,
      password  TEXT NOT NULL,
      note      TEXT NOT NULL DEFAULT '',
      attivo    INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS mail_profiles (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      nome         TEXT NOT NULL UNIQUE,
      nomeMittente TEXT NOT NULL DEFAULT '',
      mittente     TEXT NOT NULL,
      passwordMail TEXT NOT NULL DEFAULT '',
      smtpHost     TEXT NOT NULL DEFAULT 'smtp.gmail.com',
      smtpPort     INTEGER NOT NULL DEFAULT 587,
      smtpSecurity TEXT NOT NULL DEFAULT 'starttls',
      toList       TEXT NOT NULL DEFAULT '[]',
      ccList       TEXT NOT NULL DEFAULT '[]',
      logoBase64   TEXT NOT NULL DEFAULT '',
      logoMimeType TEXT NOT NULL DEFAULT 'image/png',
      attivo       INTEGER NOT NULL DEFAULT 1,
      createdAt    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Aggiungi colonne logo se non esistono (migrazione su DB esistenti)
    CREATE TABLE IF NOT EXISTS _migration_check (id INTEGER PRIMARY KEY);
  `);

  // Migrazione: aggiunge colonne logo se il DB esiste già senza di esse
  try { db.run("ALTER TABLE mail_profiles ADD COLUMN logoBase64 TEXT NOT NULL DEFAULT ''"); } catch {}
  try { db.run("ALTER TABLE mail_profiles ADD COLUMN logoMimeType TEXT NOT NULL DEFAULT 'image/png'"); } catch {}

  persist();
  console.log(`Database SQLite (sql.js): ${DB_PATH}`);
  return db;
});

// ── Salva il DB su disco ──────────────────────────────────────────────────────
function persist() {
  if (!db) return;
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

// ── Helper: esegue una query e restituisce le righe come array di oggetti ─────
function query(sql, params = []) {
  const stmt   = db.prepare(sql);
  const rows   = [];
  stmt.bind(params);
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function run(sql, params = []) {
  db.run(sql, params);
  persist();
}

// ── SETTINGS ──────────────────────────────────────────────────────────────────

function getSettings() {
  const rows   = query('SELECT key, value FROM settings');
  const result = {};
  rows.forEach(row => {
    try { result[row.key] = JSON.parse(row.value); }
    catch { result[row.key] = row.value; }
  });
  return result;
}

function saveSettings(settings) {
  for (const [key, val] of Object.entries(settings)) {
    db.run(
      `INSERT INTO settings (key, value, updatedAt)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
      [key, JSON.stringify(val)]
    );
  }
  persist();
}

function getSetting(key, defaultValue = null) {
  const rows = query('SELECT value FROM settings WHERE key = ?', [key]);
  if (!rows.length) return defaultValue;
  try { return JSON.parse(rows[0].value); }
  catch { return rows[0].value; }
}

function setSetting(key, value) {
  run(
    `INSERT INTO settings (key, value, updatedAt)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
    [key, JSON.stringify(value)]
  );
}

// ── TICKETS ───────────────────────────────────────────────────────────────────

function getAllTickets() {
  return query('SELECT *, createdAt as timestamp FROM tickets ORDER BY createdAt DESC')
    .map(r => ({ ...r, mailInviata: !!r.mailInviata, timestamp: r.createdAt }));
}

function upsertTicket(entry) {
  const exists = query('SELECT id FROM tickets WHERE ticketNumber = ?', [entry.ticketNumber || '']);
  if (exists.length) {
    db.run(
      `UPDATE tickets SET codiceScenario=?, tag=?, ambiente=?, sistema=?,
       resultDescription=?, bid=?, ultimoStepKO=?, ultimoStepOK=?,
       executionScenarioId=?, executionItemId=?, screenshotPath=?
       WHERE ticketNumber=?`,
      [
        entry.codiceScenario||'', entry.tag||'', entry.ambiente||'', entry.sistema||'',
        entry.resultDescription||'', entry.bid||'', entry.ultimoStepKO||'',
        entry.ultimoStepOK||'', entry.executionScenarioId||'', entry.executionItemId||'',
        entry.screenshotPath||'', entry.ticketNumber,
      ]
    );
  } else {
    db.run(
      `INSERT INTO tickets (ticketNumber,codiceScenario,tag,ambiente,sistema,
       resultDescription,bid,ultimoStepKO,ultimoStepOK,executionScenarioId,executionItemId,screenshotPath)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        entry.ticketNumber||'', entry.codiceScenario||'', entry.tag||'',
        entry.ambiente||'', entry.sistema||'', entry.resultDescription||'',
        entry.bid||'', entry.ultimoStepKO||'', entry.ultimoStepOK||'',
        entry.executionScenarioId||'', entry.executionItemId||'', entry.screenshotPath||'',
      ]
    );
  }
  persist();
}

function setMailSent(ticketNumber) {
  run(
    `UPDATE tickets SET mailInviata=1, mailTimestamp=datetime('now') WHERE ticketNumber=?`,
    [ticketNumber]
  );
}

function getTicket(ticketNumber) {
  const rows = query('SELECT *, createdAt as timestamp FROM tickets WHERE ticketNumber=?', [ticketNumber]);
  if (!rows.length) return null;
  return { ...rows[0], mailInviata: !!rows[0].mailInviata, timestamp: rows[0].createdAt };
}

function clearTickets() {
  run('DELETE FROM tickets');
}

// ── RUNS ──────────────────────────────────────────────────────────────────────

function startRun(headed) {
  db.run('INSERT INTO runs (headed) VALUES (?)', [headed ? 1 : 0]);
  persist();
  const rows = query('SELECT last_insert_rowid() as id');
  return rows[0]?.id || 0;
}

function endRun(runId, exitCode, ticketCount) {
  run(
    `UPDATE runs SET endedAt=datetime('now'), exitCode=?, success=?, ticketCount=? WHERE id=?`,
    [exitCode, exitCode === 0 ? 1 : 0, ticketCount, runId]
  );
}

function getRecentRuns(limit = 20) {
  return query('SELECT * FROM runs ORDER BY startedAt DESC LIMIT ?', [limit]);
}

// ── JOB ROWS ─────────────────────────────────────────────────────────────────

/** Restituisce tutte le righe abilitate, ordinate per sortOrder */
function getAllJobRows() {
  return query('SELECT * FROM job_rows ORDER BY sortOrder, id');
}

/** Inserisce una nuova riga e restituisce l'id */
function insertJobRow(row) {
  const maxOrder = query('SELECT MAX(sortOrder) as m FROM job_rows')[0]?.m || 0;
  db.run(
    `INSERT INTO job_rows (sortOrder, sistemi, ambiente, sistema, attivita, priorita,
     codiceScenario, tag, descrizioneBase, telefono, abilitata)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      maxOrder + 1,
      row.sistemi         || 'Sistemi CCC',
      row.ambiente        || 'EVO2',
      row.sistema         || 'DBSS-CHF',
      row.attivita        || 'Attività estemporanee',
      row.priorita        || 'DISSERVIZIO BLOCCANTE PER TEST AUTOMATION',
      row.codiceScenario  || '',
      row.tag             || '',
      row.descrizioneBase || '',
      row.telefono        || '',
      row.abilitata !== undefined ? (row.abilitata ? 1 : 0) : 1,
    ]
  );
  const newId = query('SELECT last_insert_rowid() as id')[0]?.id;
  persist();
  return newId;
}

/** Aggiorna una riga esistente per id */
function updateJobRow(id, row) {
  db.run(
    `UPDATE job_rows SET
      sistemi=?, ambiente=?, sistema=?, attivita=?, priorita=?,
      codiceScenario=?, tag=?, descrizioneBase=?, telefono=?,
      abilitata=?, updatedAt=datetime('now')
     WHERE id=?`,
    [
      row.sistemi         || 'Sistemi CCC',
      row.ambiente        || 'EVO2',
      row.sistema         || 'DBSS-CHF',
      row.attivita        || 'Attività estemporanee',
      row.priorita        || 'DISSERVIZIO BLOCCANTE PER TEST AUTOMATION',
      row.codiceScenario  || '',
      row.tag             || '',
      row.descrizioneBase || '',
      row.telefono        || '',
      row.abilitata !== undefined ? (row.abilitata ? 1 : 0) : 1,
      id,
    ]
  );
  persist();
}

/** Elimina una riga per id */
function deleteJobRow(id) {
  run('DELETE FROM job_rows WHERE id=?', [id]);
}

/** Salva in blocco tutte le righe (replace totale) */
function saveAllJobRows(rows) {
  db.run('DELETE FROM job_rows');
  rows.forEach((row, idx) => {
    db.run(
      `INSERT INTO job_rows (sortOrder, sistemi, ambiente, sistema, attivita, priorita,
       codiceScenario, tag, descrizioneBase, telefono, abilitata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        idx,
        row.sistemi         || 'Sistemi CCC',
        row.ambiente        || 'EVO2',
        row.sistema         || 'DBSS-CHF',
        row.attivita        || 'Attività estemporanee',
        row.priorita        || 'DISSERVIZIO BLOCCANTE PER TEST AUTOMATION',
        row.codiceScenario  || '',
        row.tag             || '',
        row.descrizioneBase || '',
        row.telefono        || '',
        row.abilitata !== undefined ? (row.abilitata ? 1 : 0) : 1,
      ]
    );
  });
  persist();
}

// ── MIGRAZIONE DA JSON ────────────────────────────────────────────────────────
/**
 * Migra le righe dal CSV al DB se job_rows è vuota.
 * Chiamata automaticamente al primo avvio quando esiste ancora il CSV.
 */
function migrateCsvToDb(csvPath) {
  const count = query('SELECT COUNT(*) as n FROM job_rows')[0]?.n || 0;
  if (count > 0) return; // già popolato

  if (!fs.existsSync(csvPath)) return;

  try {
    const content = fs.readFileSync(csvPath, 'utf-8').replace(/\r\n/g, '\n');
    const lines = content.split('\n').filter(l => l.trim());
    if (lines.length < 2) return;

    const headers = lines[0].split(',');
    let migrated = 0;
    let i = 1;
    while (i < lines.length) {
      let row = lines[i];
      let j = i + 1;
      while ((row.match(/"/g) || []).length % 2 !== 0 && j < lines.length) {
        row += '\n' + lines[j++];
      }
      // Parse CSV row
      const fields = [];
      let cur = '', inQ = false;
      for (let k = 0; k < row.length; k++) {
        const ch = row[k];
        if (ch === '"') { if (inQ && row[k+1] === '"') { cur += '"'; k++; } else inQ = !inQ; }
        else if (ch === ',' && !inQ) { fields.push(cur); cur = ''; }
        else cur += ch;
      }
      fields.push(cur);

      if (fields.length === headers.length) {
        const obj = {};
        headers.forEach((h, idx) => { obj[h.trim()] = fields[idx]; });
        insertJobRow(obj);
        migrated++;
      }
      i = j > i + 1 ? j : i + 1;
    }
    if (migrated > 0) {
      console.log(`Migrate ${migrated} righe dal CSV al DB`);
      fs.renameSync(csvPath, csvPath + '.migrated');
    }
  } catch (err) {
    console.warn(`Migrazione CSV fallita: ${err.message}`);
  }
}

function migrateFromJson(historyJsonPath, configJsonPath) {
  if (fs.existsSync(historyJsonPath)) {
    try {
      const history = JSON.parse(fs.readFileSync(historyJsonPath, 'utf-8'));
      if (Array.isArray(history) && history.length > 0) {
        history.forEach(e => upsertTicket(e));
        console.log(`Migrati ${history.length} ticket da JSON a SQLite`);
        fs.renameSync(historyJsonPath, historyJsonPath + '.migrated');
      }
    } catch (err) {
      console.warn(`Migrazione storico JSON fallita: ${err.message}`);
    }
  }
  if (fs.existsSync(configJsonPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(configJsonPath, 'utf-8'));
      saveSettings(cfg);
      console.log('Impostazioni migrate da JSON a SQLite');
    } catch (err) {
      console.warn(`Migrazione config JSON fallita: ${err.message}`);
    }
  }
}

// ── TPORTAL USERS ────────────────────────────────────────────────────────────

function getAllTportalUsers() {
  return query('SELECT id, username, note, attivo, createdAt FROM tportal_users ORDER BY username');
}

function upsertTportalUser(username, password, note) {
  const exists = query('SELECT id FROM tportal_users WHERE username=?', [username]);
  if (exists.length) {
    if (password) {
      db.run('UPDATE tportal_users SET password=?, note=?, attivo=1 WHERE username=?',
        [password, note||'', username]);
    } else {
      db.run('UPDATE tportal_users SET note=?, attivo=1 WHERE username=?',
        [note||'', username]);
    }
  } else {
    db.run('INSERT INTO tportal_users (username, password, note) VALUES (?,?,?)',
      [username, password||'', note||'']);
  }
  persist();
}

function getTportalUser(username) {
  const rows = query('SELECT * FROM tportal_users WHERE username=?', [username]);
  return rows[0] || null;
}

function deleteTportalUser(id) {
  run('DELETE FROM tportal_users WHERE id=?', [id]);
}

// ── MAIL PROFILES ─────────────────────────────────────────────────────────────

function getAllMailProfiles() {
  return query('SELECT * FROM mail_profiles ORDER BY nome').map(p => ({
    ...p,
    toList:      JSON.parse(p.toList || '[]'),
    ccList:      JSON.parse(p.ccList || '[]'),
    logoBase64:  p.logoBase64  || '',
    logoMimeType: p.logoMimeType || 'image/png',
  }));
}

function upsertMailProfile(profile) {
  const exists   = query('SELECT id FROM mail_profiles WHERE nome=?', [profile.nome]);
  const toStr    = JSON.stringify(profile.toList  || []);
  const ccStr    = JSON.stringify(profile.ccList  || []);
  const logo     = profile.logoBase64   || '';
  const logoMime = profile.logoMimeType || 'image/png';
  if (exists.length) {
    db.run(`UPDATE mail_profiles SET
      nomeMittente=?, mittente=?, passwordMail=?,
      smtpHost=?, smtpPort=?, smtpSecurity=?,
      toList=?, ccList=?, logoBase64=?, logoMimeType=?, attivo=1
      WHERE nome=?`,
      [profile.nomeMittente||'', profile.mittente||'', profile.passwordMail||'',
       profile.smtpHost||'smtp.gmail.com', profile.smtpPort||587, profile.smtpSecurity||'starttls',
       toStr, ccStr, logo, logoMime, profile.nome]);
  } else {
    db.run(`INSERT INTO mail_profiles
      (nome, nomeMittente, mittente, passwordMail, smtpHost, smtpPort, smtpSecurity, toList, ccList, logoBase64, logoMimeType)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [profile.nome, profile.nomeMittente||'', profile.mittente||'', profile.passwordMail||'',
       profile.smtpHost||'smtp.gmail.com', profile.smtpPort||587, profile.smtpSecurity||'starttls',
       toStr, ccStr, logo, logoMime]);
  }
  persist();
}

function getMailProfile(nome) {
  const rows = query('SELECT * FROM mail_profiles WHERE nome=?', [nome]);
  if (!rows.length) return null;
  const p = rows[0];
  return { ...p, toList: JSON.parse(p.toList||'[]'), ccList: JSON.parse(p.ccList||'[]') };
}

function deleteMailProfile(id) {
  run('DELETE FROM mail_profiles WHERE id=?', [id]);
}

// ── ACTIVE CONFIG (quale utente/profilo è attualmente selezionato) ────────────

function getActiveConfig() {
  return {
    tportalUsername: getSetting('active_tportal_username', ''),
    mailProfileNome: getSetting('active_mail_profile',    ''),
  };
}

function setActiveConfig(tportalUsername, mailProfileNome) {
  if (tportalUsername !== undefined) setSetting('active_tportal_username', tportalUsername);
  if (mailProfileNome  !== undefined) setSetting('active_mail_profile',    mailProfileNome);
}

module.exports = {
  ready,
  // Settings generali
  getSettings, saveSettings, getSetting, setSetting,
  // T-Portal users
  getAllTportalUsers, upsertTportalUser, getTportalUser, deleteTportalUser,
  // Mail profiles
  getAllMailProfiles, upsertMailProfile, getMailProfile, deleteMailProfile,
  // Active config
  getActiveConfig, setActiveConfig,
  // Tickets
  getAllTickets, upsertTicket, setMailSent, getTicket, clearTickets,
  // Job rows
  getAllJobRows, insertJobRow, updateJobRow, deleteJobRow, saveAllJobRows,
  // Runs
  startRun, endRun, getRecentRuns,
  // Migrazione
  migrateFromJson, migrateCsvToDb,
  DB_PATH,
};
