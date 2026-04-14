
// ── Config ──────────────────────────────────────────────────────────
const API = '';  // stesso host

// Dropdown options (caricati dal server)
let OPTIONS = {
  sistemi:  ['Sistemi CCC'],
  ambiente: ['EVO2'],
  sistema:  ['DBSS-CHF'],
  attivita: ['Attività estemporanee'],
  priorita: ['DISSERVIZIO BLOCCANTE PER TEST AUTOMATION', 'DISSERVIZIO NON BLOCCANTE'],
};

// ── WebSocket ────────────────────────────────────────────────────────
let ws;
let wsReconnectTimer;

function connectWS() {
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${protocol}://${location.host}`);

  ws.onopen = () => {
    document.getElementById('ws-indicator').style.background = '#4ade80';
    clearTimeout(wsReconnectTimer);
  };

  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    handleWsMessage(msg);
  };

  ws.onclose = () => {
    document.getElementById('ws-indicator').style.background = '#f87171';
    wsReconnectTimer = setTimeout(connectWS, 3000);
  };
}

function handleWsMessage(msg) {
  switch (msg.type) {
    case 'log':
      appendLog(msg.level, msg.message);
      break;
    case 'status':
      setRunningState(msg.running);
      break;
    case 'ticket':
      showTicketBanner(msg.number);
      loadHistory();
      break;
    case 'done':
      setRunningState(false);
      toast(msg.message, msg.success ? 'success' : 'error');
      loadHistory();
      break;
  }
}

// ── Tab navigation ───────────────────────────────────────────────────
function showTab(id, btn) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('nav button').forEach(b => b.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  btn.classList.add('active');
  if (id === 'tab-history')  loadHistory();
  if (id === 'tab-settings') loadSettings(false);
}

// ── Toast ────────────────────────────────────────────────────────────
let toastTimer;
function toast(msg, type = 'info') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.className = '', 3500);
}

// ── CSV Editor ───────────────────────────────────────────────────────
let dbRows = [];

async function loadCsv() {
  try {
    const [rowsRes, optRes] = await Promise.all([
      fetch('/api/rows').then(r => r.json()),
      fetch('/api/options').then(r => r.json()),
    ]);
    dbRows = rowsRes.rows || [];
    OPTIONS = { ...OPTIONS, ...optRes };
    renderTable();
    document.getElementById('rows-status').textContent =
      `Caricato alle ${new Date().toLocaleTimeString('it-IT')}`;
    document.getElementById('badge-rows').textContent = dbRows.length;
  } catch (err) {
    toast('Errore caricamento righe: ' + err.message, 'error');
  }
}

function renderTable() {
  const tbody = document.getElementById('rows-body');
  tbody.innerHTML = '';
  dbRows.forEach((row, i) => tbody.appendChild(buildRow(row, i)));
  document.getElementById('row-count').textContent = `${dbRows.length} righe`;
  document.getElementById('badge-rows').textContent = dbRows.length;
}

function buildRow(row, idx) {
  const tr = document.createElement('tr');

  const mkSelect = (field, opts) => {
    const val = row[field] || '';
    return `<select onchange="updateCell(${idx},'${field}',this.value)">
      ${opts.map(o => `<option value="${o}" ${o===val?'selected':''}>${o}</option>`).join('')}
    </select>`;
  };

  const mkInput = (field, placeholder='') =>
    `<input type="text" value="${esc(row[field]||'')}" placeholder="${placeholder}"
      onchange="updateCell(${idx},'${field}',this.value)"
      oninput="updateCell(${idx},'${field}',this.value)">`;

  const mkTextarea = (field, placeholder='') =>
    `<textarea placeholder="${placeholder}"
      onchange="updateCell(${idx},'${field}',this.value)"
      oninput="updateCell(${idx},'${field}',this.value)">${esc(row[field]||'')}</textarea>`;

  tr.innerHTML = `
    <td class="row-num">${idx+1}</td>
    <td>${mkSelect('sistemi', OPTIONS.sistemi)}</td>
    <td>${mkSelect('ambiente', OPTIONS.ambiente)}</td>
    <td>${mkSelect('sistema', OPTIONS.sistema)}</td>
    <td>${mkSelect('attivita', OPTIONS.attivita)}</td>
    <td>${mkSelect('priorita', OPTIONS.priorita)}</td>
    <td>${mkInput('codiceScenario', 'es. CCC_002_CC')}</td>
    <td>${mkInput('tag', 'es. KDF (opz.)')}</td>
    <td>${mkTextarea('descrizioneBase', 'Salve, ...')}</td>
    <td>${mkInput('telefono', '39...')}</td>
    <td class="row-actions">
      <button class="del-btn" onclick="deleteRow(${idx})" title="Elimina riga">×</button>
    </td>`;
  return tr;
}

function esc(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function updateCell(idx, field, value) {
  if (!dbRows[idx]) return;
  dbRows[idx][field] = value;
}

function addRow() {
  dbRows.push({
    sistemi: OPTIONS.sistemi[0] || 'Sistemi CCC',
    ambiente: OPTIONS.ambiente[0] || 'EVO2',
    sistema: OPTIONS.sistema[0] || 'DBSS-CHF',
    attivita: OPTIONS.attivita[0] || 'Attività estemporanee',
    priorita: OPTIONS.priorita[0] || 'DISSERVIZIO BLOCCANTE PER TEST AUTOMATION',
    codiceScenario: '',
    tag: '',
    descrizioneBase: 'Salve,\nin fase di esecuzione degli script automatici abbiamo rilevato il seguente problema.\n\nSaluti',
    telefono: '',
  });
  renderTable();
  // Scroll all'ultima riga
  const tbody = document.getElementById('rows-body');
  tbody.lastChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function deleteRow(idx) {
  dbRows.splice(idx, 1);
  renderTable();
}

async function saveRows() {
  // Validazione base
  const invalid = dbRows.filter(r => !r.codiceScenario?.trim());
  if (invalid.length > 0) {
    toast(`${invalid.length} riga/e senza Codice Scenario`, 'error');
    return;
  }

  try {
    const res = await fetch('/api/rows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: dbRows }),
    });
    const data = await res.json();
    if (data.ok) {
      toast(`✅ Salvato nel DB (${data.count} righe)`, 'success');
      document.getElementById('rows-status').textContent =
        `Salvato alle ${new Date().toLocaleTimeString('it-IT')}`;
    } else {
      toast('Errore salvataggio: ' + data.error, 'error');
    }
  } catch (err) {
    toast('Errore: ' + err.message, 'error');
  }
}

// ── Esecuzione ───────────────────────────────────────────────────────
function setRunningState(running) {
  const badge = document.getElementById('status-badge');
  const btnRun  = document.getElementById('btn-run');
  const btnStop = document.getElementById('btn-stop');

  if (running) {
    badge.textContent = '● In esecuzione';
    badge.classList.add('running');
    btnRun.disabled  = true;
    btnStop.disabled = false;
  } else {
    badge.textContent = '● Inattivo';
    badge.classList.remove('running');
    btnRun.disabled  = false;
    btnStop.disabled = true;
  }
}

async function startRun() {
  // Prima salva il CSV
  await saveRows();

  const headed = document.getElementById('chk-headed').checked;
  clearLogs();
  document.getElementById('ticket-banner').style.display = 'none';

  try {
    const res = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ headed }),
    });
    const data = await res.json();
    if (!data.ok) toast(data.error || 'Errore avvio', 'error');
    else toast('Test avviati (PID: ' + data.pid + ')');
  } catch (err) {
    toast('Errore: ' + err.message, 'error');
  }
}

async function stopRun() {
  try {
    await fetch('/api/stop', { method: 'POST' });
    toast('Processo terminato', 'info');
  } catch (err) {
    toast('Errore stop: ' + err.message, 'error');
  }
}

// ── Log ──────────────────────────────────────────────────────────────
let logCount = 0;

function appendLog(level, message) {
  const container = document.getElementById('log-container');
  const empty     = document.getElementById('log-empty');
  if (empty) empty.remove();

  const now  = new Date().toLocaleTimeString('it-IT', { hour12: false });
  const line = document.createElement('div');
  line.className = `log-line ${level}`;
  line.innerHTML = `
    <span class="log-time">${now}</span>
    <span class="log-level ${level}">${level}</span>
    <span class="log-msg">${esc(message)}</span>`;
  container.appendChild(line);
  logCount++;

  // Limite 1000 righe per performance
  while (container.children.length > 1000) container.removeChild(container.firstChild);

  if (document.getElementById('chk-autoscroll')?.checked) {
    container.scrollTop = container.scrollHeight;
  }
}

function clearLogs() {
  const c = document.getElementById('log-container');
  c.innerHTML = '<div class="log-empty" id="log-empty">Log pulito.</div>';
  logCount = 0;
}

function scrollToBottom() {
  const c = document.getElementById('log-container');
  c.scrollTop = c.scrollHeight;
}

function showTicketBanner(number) {
  const banner = document.getElementById('ticket-banner');
  document.getElementById('ticket-number').textContent = number;
  banner.style.display = 'block';
}

// ── Storico ──────────────────────────────────────────────────────────
let allHistory = [];   // cache completa
let filteredHistory = []; // dopo i filtri

async function loadHistory() {
  try {
    const res = await fetch('/api/history').then(r => r.json());
    allHistory = res.history || [];
    populateFilters();
    applyFilters();
  } catch (err) {
    console.error('Errore storico:', err);
  }
}

function populateFilters() {
  const tags      = [...new Set(allHistory.map(h => h.tag || '').filter(Boolean))].sort();
  const scenarios = [...new Set(allHistory.map(h => h.codiceScenario || '').filter(Boolean))].sort();

  const selTag = document.getElementById('filter-tag');
  const selScen = document.getElementById('filter-scenario');
  const curTag  = selTag.value;
  const curScen = selScen.value;

  selTag.innerHTML  = '<option value="">Tutti i TAG</option>' +
    tags.map(t => `<option value="${esc(t)}" ${t===curTag?'selected':''}>${esc(t)}</option>`).join('');
  selScen.innerHTML = '<option value="">Tutti gli scenari</option>' +
    scenarios.map(s => `<option value="${esc(s)}" ${s===curScen?'selected':''}>${esc(s)}</option>`).join('');
}

function applyFilters() {
  const search = (document.getElementById('filter-search').value || '').toLowerCase().trim();
  const tag    = document.getElementById('filter-tag').value;
  const scen   = document.getElementById('filter-scenario').value;

  filteredHistory = allHistory.filter(h => {
    if (tag  && (h.tag || '') !== tag)  return false;
    if (scen && (h.codiceScenario || '') !== scen) return false;
    if (search) {
      const haystack = [
        h.ticketNumber, h.tag, h.codiceScenario,
        h.resultDescription, h.bid, h.ultimoStepKO, h.ambiente, h.sistema,
      ].join(' ').toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  renderHistory(filteredHistory);
}

function resetFilters() {
  document.getElementById('filter-search').value = '';
  document.getElementById('filter-tag').value    = '';
  document.getElementById('filter-scenario').value = '';
  applyFilters();
}

function renderHistory(history) {
  document.getElementById('badge-history').textContent = allHistory.length;

  // KPI
  const today   = new Date().toDateString();
  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  document.getElementById('stat-total').textContent  = allHistory.length;
  document.getElementById('stat-today').textContent  = allHistory.filter(h => new Date(h.timestamp).toDateString() === today).length;
  document.getElementById('stat-week').textContent   = allHistory.filter(h => new Date(h.timestamp).getTime() > weekAgo).length;

  // TAG distinti e tipologie errore (sull'intera history, non filtrata)
  const uniqueTags   = new Set(allHistory.map(h => h.tag || '').filter(Boolean));
  const uniqueErrors = new Set(allHistory.map(h => normalizeError(h.resultDescription)).filter(Boolean));
  document.getElementById('stat-tags').textContent   = uniqueTags.size;
  document.getElementById('stat-errors').textContent = uniqueErrors.size;

  const container = document.getElementById('history-container');

  if (history.length === 0) {
    container.innerHTML = '<div class="history-empty">Nessun risultato per i filtri selezionati.</div>';
    return;
  }

  // ── Raggruppa per TAG ──────────────────────────────────────────────────
  const byTag = {};
  history.forEach(h => {
    const tagKey = h.tag || '(nessun tag)';
    if (!byTag[tagKey]) byTag[tagKey] = [];
    byTag[tagKey].push(h);
  });

  // Ordina TAG: prima quelli con più ticket, poi alfabetico
  const sortedTags = Object.keys(byTag).sort((a, b) => {
    const diff = byTag[b].length - byTag[a].length;
    return diff !== 0 ? diff : a.localeCompare(b);
  });

  container.innerHTML = '';
  sortedTags.forEach((tagKey, idx) => {
    const items = byTag[tagKey];
    container.appendChild(buildTagSection(tagKey, items, idx === 0));
  });
}

/**
 * Normalizza la resultDescription per il raggruppamento:
 * rimuove BID/ID variabili e mantiene la struttura dell'errore.
 */
function normalizeError(desc) {
  if (!desc) return '';
  return desc
    .replace(/[A-Z0-9]{20,}/g, '***')     // BID lunghi
    .replace(/\d{6,}/g, '###')              // numeri lunghi
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 120);
}

function buildTagSection(tagKey, items, startOpen) {
  // Raggruppa per tipologia errore dentro il TAG
  const byError = {};
  items.forEach(h => {
    const errKey = normalizeError(h.resultDescription) || '(errore non disponibile)';
    if (!byError[errKey]) byError[errKey] = [];
    byError[errKey].push(h);
  });

  const section = document.createElement('div');
  section.className = 'tag-section';

  const isOpen = startOpen;
  const sectionId = 'tag-body-' + tagKey.replace(/[^a-zA-Z0-9]/g, '_');

  // Numero di tipologie di errore distinte nel TAG
  const errorTypes = Object.keys(byError).length;

  section.innerHTML = `
    <div class="tag-header" onclick="toggleTagSection('${sectionId}', this)">
      <div class="tag-label">
        <span class="tag-pill">${esc(tagKey)}</span>
        ${items.length} ticket
      </div>
      <span class="tag-count">${errorTypes} tipologi${errorTypes===1?'a':'e'} di errore</span>
      <span class="tag-toggle ${isOpen?'open':''}">▼</span>
    </div>
    <div class="tag-body ${isOpen?'open':''}" id="${sectionId}">
      ${buildErrorGroupsTable(byError)}
    </div>`;

  return section;
}

function buildErrorGroupsTable(byError) {
  // Ordina per frequenza (più frequente prima)
  const sortedErrors = Object.entries(byError)
    .sort((a, b) => b[1].length - a[1].length);

  return sortedErrors.map(([errKey, items]) => `
    <div class="card mb-4" style="margin-bottom:12px">
      <div class="card-header" style="background:#f8f0ff;border-bottom:1px solid #e0d0f0">
        <h3 style="color:#4a0080;font-size:13px;font-weight:600;flex:1">
          🔴 ${esc(errKey)}
        </h3>
        <span style="font-size:12px;color:var(--gray-4);white-space:nowrap">${items.length} ticket</span>
      </div>
      <div class="table-wrapper">
        <table class="error-table">
          <thead>
            <tr>
              <th>Ticket</th>
              <th>Scenario</th>
              <th>Errore completo</th>
              <th>BID</th>
              <th>Step KO / OK</th>
              <th>Data</th>
              <th>Mail</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((h, i) => buildErrorRow(h, i)).join('')}
          </tbody>
        </table>
      </div>
    </div>`).join('');
}

function buildErrorRow(h, idx) {
  const dt    = new Date(h.timestamp);
  const dtStr = dt.toLocaleDateString('it-IT') + ' ' +
                dt.toLocaleTimeString('it-IT', { hour:'2-digit', minute:'2-digit' });
  const rowId = 'desc-' + h.ticketNumber + '-' + idx;

  const descFull  = esc(h.resultDescription || '—');
  const descShort = h.resultDescription && h.resultDescription.length > 100;

  const mailCell = h.mailInviata
    ? `<span class="mail-sent-badge">✉ Inviata</span>`
    : `<button class="btn btn-mail btn-sm" onclick="openMailPreview('${esc(h.ticketNumber)}')">📤 Mail</button>`;

  return `<tr>
    <td class="td-ticket">${esc(h.ticketNumber || '—')}</td>
    <td class="td-meta">${esc(h.codiceScenario || '—')}<br>${esc(h.ambiente||'')} ${esc(h.sistema||'')}</td>
    <td class="td-desc">
      <div class="desc-text" id="${rowId}">${descFull}</div>
      ${descShort ? `<button class="expand-btn" onclick="toggleDesc('${rowId}', this)">▼ mostra tutto</button>` : ''}
    </td>
    <td class="td-bid">${esc(h.bid || '—')}</td>
    <td class="td-step">
      ${h.ultimoStepKO ? `<span class="step-ko">✗ ${esc(h.ultimoStepKO)}</span>` : ''}
      ${h.ultimoStepOK ? `<br><span class="step-ok">✓ ${esc(h.ultimoStepOK)}</span>` : ''}
    </td>
    <td class="td-meta" style="white-space:nowrap">${dtStr}</td>
    <td style="padding:8px 10px;white-space:nowrap">${mailCell}</td>
  </tr>`;
}

function toggleTagSection(id, header) {
  const body   = document.getElementById(id);
  const toggle = header.querySelector('.tag-toggle');
  const isOpen = body.classList.contains('open');
  body.classList.toggle('open', !isOpen);
  toggle.classList.toggle('open', !isOpen);
}

function toggleDesc(id, btn) {
  const el     = document.getElementById(id);
  const isOpen = el.classList.contains('expanded');
  el.classList.toggle('expanded', !isOpen);
  btn.textContent = isOpen ? '▼ mostra tutto' : '▲ comprimi';
}

async function clearHistory() {
  if (!confirm('Svuotare lo storico ticket? L\'operazione non è reversibile.')) return;
  await fetch('/api/history', { method: 'DELETE' });
  allHistory = [];
  filteredHistory = [];
  populateFilters();
  renderHistory([]);
  toast('Storico svuotato');
}

// ── Init ─────────────────────────────────────────────────────────────
(async () => {
  connectWS();
  await loadCsv();
  await loadHistory();
  await loadSettings(true);   // carica impostazioni subito — così sono pronte in ogni tab
  try {
    const st = await fetch('/api/status').then(r => r.json());
    setRunningState(st.running);
  } catch {}
})();

// ── Impostazioni ─────────────────────────────────────────────────────

// ── Stato locale impostazioni ───────────────────────────────────────
let tportalUsers  = [];
let mailProfiles  = [];
let activeConfig  = { tportalUsername: '', mailProfileNome: '' };

// ── Preset SMTP ─────────────────────────────────────────────────────
const SMTP_PRESETS = {
  gmail: {
    host: 'smtp.gmail.com', port: 587, secure: 'starttls',
    hint: '💡 Gmail richiede una App Password. Vai su account.google.com → Sicurezza → Password per le app.',
    passHint: 'Usa una App Password Gmail (16 caratteri senza spazi)',
  },
  outlook: {
    host: 'smtp.office365.com', port: 587, secure: 'starttls',
    hint: "⚠️ Office365 richiede che SMTP AUTH sia abilitato dall'admin. Se ricevi errore 535, contatta l'IT.",
    passHint: 'Password Microsoft del tuo account',
  },
  yahoo: {
    host: 'smtp.mail.yahoo.com', port: 587, secure: 'starttls',
    hint: '💡 Yahoo richiede una App Password. Vai su Sicurezza account Yahoo.',
    passHint: 'Usa una App Password Yahoo',
  },
  custom: {
    host: '', port: 25, secure: 'none',
    hint: "🏢 Inserisci i dati del relay SMTP aziendale. Chiedi all'amministratore.",
    passHint: 'Password del relay SMTP (se richiesta)',
  },
};

function applySmtpPreset(provider) {
  const p = SMTP_PRESETS[provider];
  if (!p) return;
  if (p.host) document.getElementById('s-smtp-host').value = p.host;
  document.getElementById('s-smtp-port').value   = p.port;
  document.getElementById('s-smtp-secure').value = p.secure;
  const hint = document.getElementById('smtp-preset-hint');
  const passHint = document.getElementById('s-mail-pass-hint');
  if (hint)     hint.textContent     = p.hint;
  if (passHint) passHint.textContent = p.passHint;
  document.getElementById('smtp-test-result').style.display = 'none';
}

// ── Caricamento impostazioni all'avvio ──────────────────────────────
async function loadSettings(silent = false) {
  try {
    const [usersRes, profilesRes, activeRes] = await Promise.all([
      fetch('/api/tportal-users').then(r => r.json()),
      fetch('/api/mail-profiles').then(r => r.json()),
      fetch('/api/active-config').then(r => r.json()),
    ]);

    tportalUsers = usersRes.users  || [];
    mailProfiles = profilesRes.profiles || [];
    activeConfig = activeRes || { tportalUsername: '', mailProfileNome: '' };

    renderTportalSelect();
    renderMailSelect();
    renderTportalTable();
    renderMailTable();

    // Aggiorna badge utente nell'header
    const badge     = document.getElementById('user-badge');
    const badgeText = document.getElementById('user-badge-text');
    if (activeConfig.tportalUsername && badge && badgeText) {
      badgeText.textContent = activeConfig.tportalUsername;
      badge.style.display = 'inline-flex';
    } else if (badge) {
      badge.style.display = 'none';
    }
  } catch (err) {
    if (!silent) toast('Errore caricamento impostazioni: ' + err.message, 'error');
  }
}

// ── Render combobox utenti T-Portal ────────────────────────────────
function renderTportalSelect() {
  const sel = document.getElementById('s-tportal-select');
  if (!sel) return;
  sel.innerHTML = "<option value=''>\u2014 seleziona un'utenza \u2014</option>" +
    tportalUsers.map(u =>
      `<option value="${esc(u.username)}" ${u.username === activeConfig.tportalUsername ? 'selected' : ''}>${esc(u.username)}${u.note ? ' — ' + esc(u.note) : ''}</option>`
    ).join('');
  // Mostra/nascondi tabella
  const listDiv = document.getElementById('tportal-users-list');
  if (listDiv) listDiv.style.display = tportalUsers.length > 0 ? 'block' : 'none';
}

function onTportalUserChange(username) {
  if (!username) return;
  // Attiva l'utenza selezionata
  fetch('/api/tportal-users/activate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  }).then(r => r.json()).then(d => {
    if (d.ok) {
      activeConfig.tportalUsername = username;
      const badge = document.getElementById('user-badge');
      const badgeText = document.getElementById('user-badge-text');
      if (badge && badgeText) { badgeText.textContent = username; badge.style.display = 'inline-flex'; }
      toast(`Utenza attiva: ${username}`, 'success');
    }
  }).catch(err => toast('Errore: ' + err.message, 'error'));
}

function renderTportalTable() {
  const tbody = document.getElementById('tportal-users-tbody');
  if (!tbody) return;
  tbody.innerHTML = tportalUsers.map(u => `
    <tr style="border-bottom:1px solid var(--gray-2)">
      <td style="padding:8px 12px;font-weight:${u.username === activeConfig.tportalUsername ? '600' : '400'}">
        ${esc(u.username)} ${u.username === activeConfig.tportalUsername ? '<span style="color:var(--green);font-size:11px">● attivo</span>' : ''}
      </td>
      <td style="padding:8px 12px;color:var(--gray-4);font-size:12px">${esc(u.note || '')}</td>
      <td style="padding:8px 12px;text-align:right">
        <button class="btn btn-ghost btn-sm" onclick="editTportalUser('${esc(u.username)}')">✏</button>
        <button class="btn btn-danger btn-sm" onclick="deleteTportalUser(${u.id}, '${esc(u.username)}')">✕</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="3" style="padding:12px;text-align:center;color:var(--gray-4)">Nessuna utenza salvata</td></tr>';
}

function showAddTportalUser() {
  document.getElementById('tportal-form-title').textContent = 'Aggiungi utenza T-Portal';
  document.getElementById('f-tportal-user').value = '';
  document.getElementById('f-tportal-pass').value = '';
  document.getElementById('f-tportal-note').value = '';
  document.getElementById('f-tportal-user').disabled = false;
  document.getElementById('tportal-user-form').style.display = 'block';
}

function editTportalUser(username) {
  const u = tportalUsers.find(x => x.username === username);
  if (!u) return;
  document.getElementById('tportal-form-title').textContent = `Modifica utenza: ${username}`;
  document.getElementById('f-tportal-user').value  = u.username;
  document.getElementById('f-tportal-user').disabled = true;  // username non modificabile
  document.getElementById('f-tportal-pass').value  = '';
  document.getElementById('f-tportal-note').value  = u.note || '';
  document.getElementById('tportal-user-form').style.display = 'block';
}

function hideTportalForm() {
  document.getElementById('tportal-user-form').style.display = 'none';
}

async function saveTportalUser() {
  const username = document.getElementById('f-tportal-user').value.trim();
  const password = document.getElementById('f-tportal-pass').value;
  const note     = document.getElementById('f-tportal-note').value.trim();
  if (!username) { toast('Inserisci lo username', 'error'); return; }

  const res = await fetch('/api/tportal-users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, note }),
  }).then(r => r.json());

  if (res.ok) {
    toast(`Utenza ${username} salvata`, 'success');
    hideTportalForm();
    await loadSettings(true);
    // Se è la prima utenza, attivala automaticamente
    if (tportalUsers.length === 1) onTportalUserChange(username);
  } else {
    toast('Errore: ' + res.error, 'error');
  }
}

async function deleteTportalUser(id, username) {
  if (!confirm(`Eliminare l'utenza ${username}?`)) return;
  await fetch(`/api/tportal-users/${id}`, { method: 'DELETE' });
  toast('Utenza eliminata');
  await loadSettings(true);
}

// ── Render combobox profili email ───────────────────────────────────
function renderMailSelect() {
  const sel = document.getElementById('s-mail-select');
  if (!sel) return;
  sel.innerHTML = '<option value="">— seleziona un profilo —</option>' +
    mailProfiles.map(p =>
      `<option value="${esc(p.nome)}" ${p.nome === activeConfig.mailProfileNome ? 'selected' : ''}>${esc(p.nome)} — ${esc(p.mittente)}</option>`
    ).join('');

  // Mostra mittente del profilo attivo
  const activeProfile = mailProfiles.find(p => p.nome === activeConfig.mailProfileNome);
  const display = document.getElementById('s-mail-from-display');
  if (display) display.value = activeProfile ? activeProfile.mittente : '';

  const listDiv = document.getElementById('mail-profiles-list');
  if (listDiv) listDiv.style.display = mailProfiles.length > 0 ? 'block' : 'none';
}

function onMailProfileChange(nome) {
  if (!nome) return;
  fetch('/api/mail-profiles/activate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome }),
  }).then(r => r.json()).then(d => {
    if (d.ok) {
      activeConfig.mailProfileNome = nome;
      const display = document.getElementById('s-mail-from-display');
      if (display && d.profile) display.value = d.profile.mittente;
      toast(`Profilo email attivo: ${nome}`, 'success');
    }
  }).catch(err => toast('Errore: ' + err.message, 'error'));
}

function renderMailTable() {
  const tbody = document.getElementById('mail-profiles-tbody');
  if (!tbody) return;
  tbody.innerHTML = mailProfiles.map(p => `
    <tr style="border-bottom:1px solid var(--gray-2)">
      <td style="padding:8px 12px;font-weight:${p.nome === activeConfig.mailProfileNome ? '600' : '400'}">
        ${esc(p.nome)} ${p.nome === activeConfig.mailProfileNome ? '<span style="color:var(--green);font-size:11px">● attivo</span>' : ''}
      </td>
      <td style="padding:8px 12px;font-size:12px">${esc(p.mittente)}</td>
      <td style="padding:8px 12px;font-size:12px;color:var(--gray-4)">${esc(p.smtpHost)}:${p.smtpPort}</td>
      <td style="padding:8px 12px;text-align:right">
        <button class="btn btn-ghost btn-sm" onclick="editMailProfile('${esc(p.nome)}')">✏</button>
        <button class="btn btn-danger btn-sm" onclick="deleteMailProfile(${p.id}, '${esc(p.nome)}')">✕</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="4" style="padding:12px;text-align:center;color:var(--gray-4)">Nessun profilo salvato</td></tr>';
}

function showAddMailProfile() {
  document.getElementById('mail-form-title').textContent = 'Aggiungi profilo email';
  document.getElementById('f-mail-nome').value          = '';
  document.getElementById('f-mail-nome').disabled       = false;
  document.getElementById('f-mail-nome-mittente').value = '';
  document.getElementById('f-mail-from').value          = '';
  document.getElementById('f-mail-pass').value          = '';
  document.getElementById('s-smtp-host').value          = 'smtp.gmail.com';
  document.getElementById('s-smtp-port').value          = 587;
  document.getElementById('s-smtp-secure').value        = 'starttls';
  document.getElementById('f-mail-to').value  = '';
  document.getElementById('f-mail-cc').value  = '';
  // Reset logo
  document.getElementById('f-logo-base64').value             = '';
  document.getElementById('f-logo-mime').value               = '';
  document.getElementById('f-logo-input').value              = '';
  document.getElementById('logo-preview-box').style.display  = 'none';
  document.getElementById('logo-preview-img').src            = '';
  document.getElementById('mail-profile-form').style.display = 'block';
}

function editMailProfile(nome) {
  const p = mailProfiles.find(x => x.nome === nome);
  if (!p) return;
  document.getElementById('mail-form-title').textContent    = `Modifica profilo: ${nome}`;
  document.getElementById('f-mail-nome').value              = p.nome;
  document.getElementById('f-mail-nome').disabled           = true;
  document.getElementById('f-mail-nome-mittente').value     = p.nomeMittente || '';
  document.getElementById('f-mail-from').value              = p.mittente;
  document.getElementById('f-mail-pass').value              = '';
  document.getElementById('s-smtp-host').value              = p.smtpHost;
  document.getElementById('s-smtp-port').value              = p.smtpPort;
  document.getElementById('s-smtp-secure').value            = p.smtpSecurity || 'starttls';
  document.getElementById('f-mail-to').value  = (p.toList || []).join('\n');
  document.getElementById('f-mail-cc').value  = (p.ccList || []).join('\n');

  // Carica logo esistente se presente
  document.getElementById('f-logo-base64').value = p.logoBase64 || '';
  document.getElementById('f-logo-mime').value   = p.logoMimeType || 'image/png';
  const previewBox = document.getElementById('logo-preview-box');
  const previewImg = document.getElementById('logo-preview-img');
  if (p.logoBase64) {
    previewImg.src = `data:${p.logoMimeType || 'image/png'};base64,${p.logoBase64}`;
    previewBox.style.display = 'block';
  } else {
    previewBox.style.display = 'none';
    previewImg.src = '';
  }

  document.getElementById('mail-profile-form').style.display = 'block';
}

function hideMailProfileForm() {
  document.getElementById('mail-profile-form').style.display = 'none';
}

function handleLogoUpload(input) {
  const file = input.files[0];
  if (!file) return;
  if (file.size > 200 * 1024) { toast('Logo troppo grande (max 200KB)', 'error'); input.value = ''; return; }

  const reader = new FileReader();
  reader.onload = (e) => {
    const dataUrl  = e.target.result;
    const base64   = dataUrl.split(',')[1];
    const mimeType = file.type || 'image/png';

    document.getElementById('f-logo-base64').value = base64;
    document.getElementById('f-logo-mime').value   = mimeType;

    const preview = document.getElementById('logo-preview-box');
    const img     = document.getElementById('logo-preview-img');
    img.src = dataUrl;
    preview.style.display = 'block';
  };
  reader.readAsDataURL(file);
}

function removeLogo() {
  document.getElementById('f-logo-base64').value      = '';
  document.getElementById('f-logo-mime').value        = '';
  document.getElementById('f-logo-input').value       = '';
  document.getElementById('logo-preview-box').style.display = 'none';
  document.getElementById('logo-preview-img').src     = '';
}

async function saveMailProfile() {
  const parseEmails = id => document.getElementById(id).value
    .split('\n').map(s => s.trim()).filter(Boolean);

  const nome = document.getElementById('f-mail-nome').value.trim();
  if (!nome) { toast('Inserisci un nome per il profilo', 'error'); return; }

  const profile = {
    nome,
    nomeMittente: document.getElementById('f-mail-nome-mittente').value.trim(),
    mittente:     document.getElementById('f-mail-from').value.trim(),
    passwordMail: document.getElementById('f-mail-pass').value || '••••••••',
    smtpHost:     document.getElementById('s-smtp-host').value.trim(),
    smtpPort:     parseInt(document.getElementById('s-smtp-port').value) || 587,
    smtpSecurity: document.getElementById('s-smtp-secure').value || 'starttls',
    toList:       parseEmails('f-mail-to'),
    ccList:       parseEmails('f-mail-cc'),
    logoBase64:   document.getElementById('f-logo-base64').value   || '',
    logoMimeType: document.getElementById('f-logo-mime').value     || 'image/png',
  };

  if (!profile.mittente) { toast("Inserisci l'indirizzo email mittente", 'error'); return; }

  const res = await fetch('/api/mail-profiles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  }).then(r => r.json());

  if (res.ok) {
    toast(`Profilo ${nome} salvato`, 'success');
    hideMailProfileForm();
    await loadSettings(true);
    if (mailProfiles.length === 1) onMailProfileChange(nome);
  } else {
    toast('Errore: ' + res.error, 'error');
  }
}

async function deleteMailProfile(id, nome) {
  if (!confirm(`Eliminare il profilo ${nome}?`)) return;
  await fetch(`/api/mail-profiles/${id}`, { method: 'DELETE' });
  toast('Profilo eliminato');
  await loadSettings(true);
}

async function testSmtp() {
  const btn = document.getElementById('btn-test-smtp');
  const result = document.getElementById('smtp-test-result');
  btn.disabled = true;
  btn.textContent = '⏳ Test...';
  result.style.display = 'none';

  // Usa i dati del form se aperto, altrimenti profilo attivo
  const formOpen = document.getElementById('mail-profile-form').style.display !== 'none';
  let cfg;
  if (formOpen) {
    cfg = {
      smtpHost:     document.getElementById('s-smtp-host').value.trim(),
      smtpPort:     parseInt(document.getElementById('s-smtp-port').value) || 587,
      smtpSecurity: document.getElementById('s-smtp-secure').value || 'starttls',
      mittente:     document.getElementById('f-mail-from').value.trim(),
      passwordMail: document.getElementById('f-mail-pass').value,
    };
  } else {
    const activeProfile = mailProfiles.find(p => p.nome === activeConfig.mailProfileNome);
    if (!activeProfile) { toast('Seleziona prima un profilo email', 'error'); btn.disabled = false; btn.textContent = '🔌 Test'; return; }
    cfg = { smtpHost: activeProfile.smtpHost, smtpPort: activeProfile.smtpPort,
            smtpSecurity: activeProfile.smtpSecurity, mittente: activeProfile.mittente, passwordMail: '' };
  }

  if (!cfg.mittente || !cfg.smtpHost) { toast('Compila mittente e server SMTP', 'error'); btn.disabled = false; btn.textContent = '🔌 Test'; return; }

  try {
    const res = await fetch('/api/mail/test', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg),
    }).then(r => r.json());
    result.style.display = 'block';
    if (res.ok) {
      result.style.cssText = 'display:block;background:var(--green-light);border:1px solid var(--green);color:var(--green);margin-top:14px;padding:10px 14px;border-radius:var(--radius);font-size:13px';
      result.textContent = '✅ Connessione riuscita!';
    } else {
      result.style.cssText = 'display:block;background:var(--red-light);border:1px solid var(--red);color:var(--red);margin-top:14px;padding:10px 14px;border-radius:var(--radius);font-size:13px';
      result.textContent = '❌ ' + (res.error || 'Connessione fallita');
    }
  } catch (err) {
    result.style.cssText = 'display:block;background:var(--red-light);border:1px solid var(--red);color:var(--red);margin-top:14px;padding:10px 14px;border-radius:var(--radius);font-size:13px';
    result.textContent = '❌ Errore: ' + err.message;
  } finally {
    btn.disabled = false; btn.textContent = '🔌 Test';
  }
}

// Mantieni saveSettings per retrocompatibilità (non più usato nella nuova UI)
async function saveSettings() {}

// ── Mail ─────────────────────────────────────────────────────────────
let currentMailTicket = null;

async function openMailPreview(ticketNumber) {
  currentMailTicket = ticketNumber;
  try {
    const res = await fetch('/api/mail/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticketNumber }),
    });
    const data = await res.json();

    document.getElementById('modal-subject').textContent = data.subject || '';
    document.getElementById('modal-body-frame').srcdoc   = data.body   || '';
    document.getElementById('modal-send-btn').textContent = '📤 Invia Mail';
    document.getElementById('modal-send-btn').disabled   = false;
    document.getElementById('mail-modal').style.display  = 'flex';
  } catch (err) {
    toast('Errore anteprima: ' + err.message, 'error');
  }
}

function closeMailModal(event) {
  // Chiudi solo se click sull'overlay (non sul contenuto)
  if (event.target.id === 'mail-modal') {
    document.getElementById('mail-modal').style.display = 'none';
  }
}

async function testSmtp() {
  const btn = document.getElementById('btn-test-smtp');
  const result = document.getElementById('smtp-test-result');
  btn.disabled = true;
  btn.textContent = '⏳ Test in corso...';
  result.style.display = 'none';

  const cfg = {
    smtpHost:     document.getElementById('s-smtp-host').value.trim(),
    smtpPort:     parseInt(document.getElementById('s-smtp-port').value) || 587,
    smtpSecurity: document.getElementById('s-smtp-secure').value || 'starttls',
    mittente:     document.getElementById('s-mail-from').value.trim(),
    passwordMail: document.getElementById('s-mail-pass').value,
  };

  if (!cfg.mittente || !cfg.smtpHost) {
    toast('Compila mittente e server SMTP prima di testare', 'error');
    btn.disabled = false; btn.textContent = '🔌 Test connessione';
    return;
  }

  try {
    const res = await fetch('/api/mail/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cfg),
    });
    const data = await res.json();
    result.style.display = 'block';
    if (data.ok) {
      result.style.background = 'var(--green-light)';
      result.style.border = '1px solid var(--green)';
      result.style.color = 'var(--green)';
      result.textContent = '✅ Connessione riuscita! Le credenziali SMTP sono corrette.';
    } else {
      result.style.background = 'var(--red-light)';
      result.style.border = '1px solid var(--red)';
      result.style.color = 'var(--red)';
      result.textContent = '❌ ' + (data.error || 'Connessione fallita');
    }
  } catch (err) {
    result.style.display = 'block';
    result.style.background = 'var(--red-light)';
    result.style.border = '1px solid var(--red)';
    result.style.color = 'var(--red)';
    result.textContent = '❌ Errore: ' + err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = '🔌 Test connessione';
  }
}

async function confirmSendMail() {
  if (!currentMailTicket) return;
  const btn = document.getElementById('modal-send-btn');
  btn.disabled = true;
  btn.textContent = '⏳ Invio in corso...';

  try {
    const res = await fetch('/api/mail/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticketNumber: currentMailTicket }),
    });
    const data = await res.json();
    if (data.ok) {
      toast('✅ Mail inviata con successo!', 'success');
      document.getElementById('mail-modal').style.display = 'none';
      await loadHistory(); // aggiorna badge "Inviata" nella tabella
    } else {
      toast('Errore invio: ' + (data.error || 'sconosciuto'), 'error');
      btn.disabled = false;
      btn.textContent = '📤 Riprova';
    }
  } catch (err) {
    toast('Errore: ' + err.message, 'error');
    btn.disabled = false;
    btn.textContent = '📤 Riprova';
  }
}
