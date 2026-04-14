/**
 * settings.ts
 * Configurazione centralizzata per l'automazione TIM T-PORTAL.
 * Modifica qui tutti i parametri senza toccare il codice dei test.
 */

export const settings = {
  // ─── URL ──────────────────────────────────────────────────────────────────
  baseUrl: 'https://itportal.telecomitalia.local/middleware/index.html',

  // ─── HEADLESS ─────────────────────────────────────────────────────────────
  // false = finestra visibile (consigliato in fase di sviluppo/debug)
  // true  = headless (consigliato in CI/CD)
  headless: false,

  // ─── RETRY ────────────────────────────────────────────────────────────────
  retries: 0,

  // ─── TIMEOUTS (ms) ────────────────────────────────────────────────────────
  timeouts: {
    test:             120_000,  // Timeout totale per ogni test
    expect:            10_000,  // Timeout per asserzioni expect()
    action:            15_000,  // Timeout per click / fill / select
    navigation:        30_000,  // Timeout per navigazioni di pagina
    iframe:            20_000,  // Timeout per attesa iframe
    element:           10_000,  // Timeout per waitForSelector
    retry:              1_000,  // Intervallo tra retry nelle funzioni safe

    // ── Attese specifiche per il portale TIM (lento) ──────────────────
    // Aumenta questi valori se il portale è particolarmente lento.

    afterPageLoad:      2_000,  // Pausa dopo caricamento iniziale login page
                                // (il JS della pagina finisce di inizializzare i campi)

    betweenFields:        500,  // Pausa tra username e password
                                // (alcuni portali validano username in modo async)

    beforeLoginClick:   2_000,  // ⭐ ATTESA PRINCIPALE prima del click su Login
                                // Lascia tempo al portale di processare le credenziali
                                // e abilitare il pulsante. Aumenta a 3000 se ancora lento.

    afterLoginSubmit:   3_000,  // Pausa dopo click Login, prima della selezione gruppo

    afterGroupSelect:   3_000,  // Pausa dopo "Testing Tech Support"
                                // Attende caricamento home con iframe

    betweenDropdowns:     800,  // Pausa tra un dropdown e il successivo (cascata)
                                // Il portale aggiorna i dropdown in modo asincrono

    afterFormFill:      1_000,  // Pausa dopo compilazione campi, prima del submit
  },

  // ─── PATHS ────────────────────────────────────────────────────────────────
  paths: {
    outputDir:     'src/output',
    ticketOutput:  'src/output/ticket_number.txt',
    screenshotDir: 'src/output/screenshots',
    logFile:       'src/output/automation.log',
  },

  // ─── SELETTORI PAGINA LOGIN ───────────────────────────────────────────────
  selectors: {
    login: {
      username:    '[name="Username"], [aria-label="Username"]',
      password:    '[name="Password"], [aria-label="Password"]',
      loginButton: 'button:has-text("Login")',
    },

    // Selettori homepage post-login
    home: {
      testingTechSupport: 'button:has-text("Testing Tech Support")',
    },

    // Selettori interni all'iframe del portale ticket
    ticket: {
      menuIAT:           'text=IAT - Anomalie Ambienti di',
      nuovaRichiesta:    'text=Nuova Richiesta',
      oggetto:           '#suppCCC-insert-richiesta-Oggetto',
      descrizione:       '[aria-label="Descrizione"], textarea[name*="escri"]',
      telefono:          '#suppCCC-insert-richiesta-Telefono',
      chooseFile:        'button:has-text("Choose File")',
      ticketNumber:      '[id*="ticket"], [class*="ticket-number"], [id*="numero"]',
    },
  },

  // ─── LOGGING ──────────────────────────────────────────────────────────────
  logging: {
    level: 'debug',
    toConsole: true,
    toFile: true,
  },
};

export type Settings = typeof settings;
