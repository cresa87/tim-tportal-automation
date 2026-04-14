/**
 * utils.ts
 * Funzioni helper riutilizzabili: safe actions, logging, screenshot, DB reader, file writer.
 */

import { Page, FrameLocator, Locator } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { settings } from '../config/settings';

// ─────────────────────────────────────────────────────────────────────────────
// LOGGER
// ─────────────────────────────────────────────────────────────────────────────

type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

class Logger {
  private logFile: string;

  constructor() {
    this.logFile = settings.paths.logFile;
    this.ensureDir(path.dirname(this.logFile));
  }

  private ensureDir(dir: string) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private format(level: LogLevel, message: string): string {
    const ts = new Date().toISOString();
    return `[${ts}] [${level.padEnd(5)}] ${message}`;
  }

  private write(level: LogLevel, message: string) {
    const line = this.format(level, message);

    if (settings.logging.toConsole) {
      const colors: Record<LogLevel, string> = {
        DEBUG: '\x1b[36m',  // Cyan
        INFO:  '\x1b[32m',  // Green
        WARN:  '\x1b[33m',  // Yellow
        ERROR: '\x1b[31m',  // Red
      };
      console.log(`${colors[level]}${line}\x1b[0m`);
    }

    if (settings.logging.toFile) {
      fs.appendFileSync(this.logFile, line + '\n', 'utf-8');
    }
  }

  debug(msg: string) { this.write('DEBUG', msg); }
  info(msg: string)  { this.write('INFO',  msg); }
  warn(msg: string)  { this.write('WARN',  msg); }
  error(msg: string) { this.write('ERROR', msg); }
}

export const logger = new Logger();

// ─────────────────────────────────────────────────────────────────────────────
// SCREENSHOT HELPER
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Scatta uno screenshot e lo salva nella cartella configurata.
 * @param page      - Oggetto Page di Playwright
 * @param stepName  - Nome dello step (usato come nome file)
 */
export async function takeScreenshot(page: Page, stepName: string): Promise<void> {
  const dir = settings.paths.screenshotDir;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = path.join(dir, `${ts}_${stepName}.png`);

  try {
    await page.screenshot({ path: filename, fullPage: true });
    logger.info(`📸 Screenshot salvato: ${filename}`);
  } catch (err) {
    logger.warn(`⚠️  Impossibile salvare screenshot per "${stepName}": ${err}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SAFE ACTIONS — con retry e logging integrato
// ─────────────────────────────────────────────────────────────────────────────

const RETRY_INTERVAL = settings.timeouts.retry;
const MAX_RETRIES    = 3;

/**
 * Attende che un selettore sia visibile nel contesto (Page o FrameLocator).
 * Lancia eccezione se non trovato entro il timeout.
 */
export async function waitForSelectorSafe(
  context: Page | FrameLocator,
  selector: string,
  timeout = settings.timeouts.element,
): Promise<Locator> {
  logger.debug(`⏳ waitForSelector: "${selector}"`);
  const locator = context.locator(selector);
  await locator.waitFor({ state: 'visible', timeout });
  logger.debug(`✅ Elemento trovato: "${selector}"`);
  return locator;
}

/**
 * Click sicuro con retry automatico.
 */
export async function clickSafe(
  context: Page | FrameLocator,
  selector: string,
  options?: { timeout?: number; force?: boolean },
): Promise<void> {
  const timeout = options?.timeout ?? settings.timeouts.action;
  logger.debug(`🖱️  clickSafe: "${selector}"`);

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const locator = context.locator(selector);
      await locator.waitFor({ state: 'visible', timeout });
      await locator.click({ force: options?.force ?? false, timeout });
      logger.debug(`✅ Click OK: "${selector}" (tentativo ${attempt})`);
      return;
    } catch (err) {
      logger.warn(`⚠️  Click fallito (tentativo ${attempt}/${MAX_RETRIES}): "${selector}" — ${err}`);
      if (attempt === MAX_RETRIES) throw err;
      await new Promise(r => setTimeout(r, RETRY_INTERVAL));
    }
  }
}

/**
 * Fill sicuro con retry automatico.
 */
export async function fillSafe(
  context: Page | FrameLocator,
  selector: string,
  value: string,
  options?: { timeout?: number },
): Promise<void> {
  const timeout = options?.timeout ?? settings.timeouts.action;
  logger.debug(`⌨️  fillSafe: "${selector}" → "${value}"`);

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const locator = context.locator(selector);
      await locator.waitFor({ state: 'visible', timeout });
      await locator.clear();
      await locator.fill(value, { timeout });
      logger.debug(`✅ Fill OK: "${selector}"`);
      return;
    } catch (err) {
      logger.warn(`⚠️  Fill fallito (tentativo ${attempt}/${MAX_RETRIES}): "${selector}" — ${err}`);
      if (attempt === MAX_RETRIES) throw err;
      await new Promise(r => setTimeout(r, RETRY_INTERVAL));
    }
  }
}

/**
 * Seleziona un'opzione da un <select> tramite testo visibile, con retry.
 */
export async function selectOptionByText(
  context: Page | FrameLocator,
  selectSelector: string,
  optionText: string,
  options?: { timeout?: number },
): Promise<void> {
  const timeout = options?.timeout ?? settings.timeouts.action;
  logger.debug(`📋 selectOption: "${selectSelector}" → "${optionText}"`);

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const locator = context.locator(selectSelector);
      await locator.waitFor({ state: 'visible', timeout });
      await locator.selectOption({ label: optionText }, { timeout });
      logger.debug(`✅ Opzione selezionata: "${optionText}"`);
      return;
    } catch (err) {
      logger.warn(`⚠️  SelectOption fallito (tentativo ${attempt}/${MAX_RETRIES}): "${optionText}" — ${err}`);
      if (attempt === MAX_RETRIES) throw err;
      await new Promise(r => setTimeout(r, RETRY_INTERVAL));
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// IFRAME HELPER
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ottiene il FrameLocator del contentFrame principale del portale.
 * Il portale TIM usa un iframe che contiene l'intera applicazione.
 * Adatta il selettore se necessario (es. 'iframe[name="main"]').
 */
export function getMainFrame(page: Page): FrameLocator {
  // Il codice registrato usa .contentFrame() su un elemento <body> dell'iframe.
  // Strategia: cerca l'unico iframe della pagina (o usa un selettore più specifico).
  logger.debug('🖼️  Accesso al frame principale del portale');
  return page.frameLocator('iframe').first();
}

// ─────────────────────────────────────────────────────────────────────────────
// CSV READER
// ─────────────────────────────────────────────────────────────────────────────

export interface TicketData {
  // ── Dropdown ─────────────────────────────────────────────────────────────────
  sistemi:          string;  // es. "Sistemi CCC"
  ambiente:         string;  // es. "EVO2"
  sistema:          string;  // es. "DBSS-CHF"
  attivita:         string;  // es. "Attivita estemporanee"
  priorita:         string;  // es. "DISSERVIZIO BLOCCANTE PER TEST AUTOMATION"

  // ── Identificazione scenario ─────────────────────────────────────────────────
  codiceScenario:   string;  // es. "CCC_002_CC" — usato per API E2E + SFTP
  tag:              string;  // es. "KDF" — filtro opzionale sul run FAILED da recuperare

  // ── Testo form ───────────────────────────────────────────────────────────────
  // oggetto:        NON nel CSV — costruito come "TEST AUTOMATION TIM : " + resultDescription
  // descrizione:    NON nel CSV — costruita combinando descrizioneBase + resultDescription + output
  descrizioneBase:  string;  // Testo introduttivo fisso del ticket (es. "Salve, ...")
  telefono:         string;  // Numero di telefono

  // ── Allegato ──────────────────────────────────────────────────────────────────
  // Non in DB: recuperato dinamicamente via API + SFTP
}

/**
 * Legge le righe da elaborare dal file job_rows.json
 * generato dal server GUI prima di ogni esecuzione.
 * @param jsonPath  percorso al file job_rows.json
 */
export function readJobRows(jsonPath: string): TicketData[] {
  logger.info(`📂 Lettura righe DB: ${jsonPath}`);

  if (!fs.existsSync(jsonPath)) {
    throw new Error(
      `File job_rows.json non trovato: ${jsonPath}\n` +
      'Avvia i test dalla GUI (npm run gui) oppure esegui: npm run gui:export'
    );
  }

  const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as TicketData[];
  const rows = raw.filter((r: any) => r.abilitata !== 0 && r.abilitata !== false);
  logger.info(`✅ ${rows.length} righe abilitate lette dal DB`);
  return rows;
}

// ─────────────────────────────────────────────────────────────────────────────
// FILE WRITER
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Salva il numero ticket nel file di output configurato.
 * @param ticketNumber - Numero ticket estratto dal DOM
 * @param extraInfo    - Info aggiuntive opzionali (timestamp, oggetto, ecc.)
 */
export function saveTicketNumber(ticketNumber: string, extraInfo?: Record<string, string>): void {
  const outputPath = settings.paths.ticketOutput;
  const dir = path.dirname(outputPath);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const ts = new Date().toISOString();
  let content = `=== TIM T-PORTAL — Ticket Creato ===\n`;
  content    += `Timestamp:     ${ts}\n`;
  content    += `Numero Ticket: ${ticketNumber}\n`;

  if (extraInfo) {
    for (const [key, value] of Object.entries(extraInfo)) {
      content += `${key.padEnd(15)}: ${value}\n`;
    }
  }

  content += `=====================================\n`;

  fs.writeFileSync(outputPath, content, 'utf-8');
  logger.info(`💾 Numero ticket salvato in: ${outputPath}`);
  logger.info(`🎟️  Ticket Number: ${ticketNumber}`);
}

/**
 * Aggiunge una riga al file di output (modalità append — utile per run multipli).
 */
export function appendTicketRecord(ticketNumber: string, data: TicketData): void {
  const outputPath = settings.paths.ticketOutput;
  const dir = path.dirname(outputPath);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const ts = new Date().toISOString();
  const line = `${ts} | ${ticketNumber} | ${data.oggetto} | ${data.priorita}\n`;

  fs.appendFileSync(outputPath, line, 'utf-8');
}
