/**
 * screenshotFetcher.ts
 *
 * Flusso completo per recuperare dati del test fallito:
 *
 *  STEP 1 — API Results
 *    GET https://mdc.telecomitalia.local:8443/e2e/results?sistema={sistema}&codiceScenari={codiceScenario}
 *    → Filtra FAILED, eventualmente per TAG
 *    → Estrae: executionScenarioId + executionItemId (da items[0])
 *
 *  STEP 2 — API Execution Detail
 *    GET https://mdc.telecomitalia.local:8443/e2e/executions/{executionItemId}
 *    → Estrae: resultDescription + output{BID, ...} + ultimoStepOK/KO
 *
 *  STEP 3 — Download screenshot via HTTP API
 *    GET https://mdc.telecomitalia.local/files/ccc/images/screenshots/{executionItemId}.png
 *    Usa executionItemId (NON executionScenarioId)
 *    → Salva in src/output/screenshots/{executionItemId}.png
 */

import * as fs    from 'fs';
import * as path  from 'path';
import * as https from 'https';
import { apiConfig } from '../config/credentials';
import { logger }    from './utils';
import { settings }  from '../config/settings';

// ─── Costante URL screenshot API ─────────────────────────────────────────────
const SCREENSHOT_API_BASE = 'https://mdc.telecomitalia.local/files/ccc/images/screenshots';

// ─── Tipi ────────────────────────────────────────────────────────────────────

interface E2EResultItem {
  sequence:        number;
  codiceItem:      string;
  uniqueId:        string;
  executionItemId: string;
  status:          string;
  createdOn:       number;
  skip:            boolean;
}

interface E2EResult {
  ambiente:            string;
  codiceScenario:      string;
  executionScenarioId: string;
  owner:               string;
  runId:               string;
  sistema:             string;
  tag:                 string;
  tipoEsecuzione:      string;
  createdOn:           string;
  status:              string;
  items:               E2EResultItem[];
}

interface E2EExecution {
  executionItemId:     string;
  executionScenarioId: string;
  resultDescription:   string;
  output:              Record<string, string>;
  ultimoStepOK?:       string;
  ultimoStepKO?:       string;
  tag:                 string;
  ambiente:            string;
}

export interface TestFailureData {
  executionScenarioId: string;
  executionItemId:     string;
  resultDescription:   string;
  outputFields:        Record<string, string>;
  screenshotPath:      string;
  tag:                 string;
  ultimoStepOK:        string;
  ultimoStepKO:        string;
  bid:                 string;
}

// ─── STEP 1: trova run FAILED più recente ────────────────────────────────────

async function getLatestFailedRun(
  codiceScenario: string,
  sistema:        string,
  tag?:           string,
): Promise<{ executionScenarioId: string; executionItemId: string; tag: string }> {

  const url = `${apiConfig.baseUrl}/results?sistema=${sistema}&codiceScenari=${codiceScenario}`;
  logger.info(`[API-1] ${url}`);

  const results = await fetchJson<E2EResult[]>(url);
  if (!results?.length) {
    throw new Error(`API-1: nessun risultato per scenario="${codiceScenario}"`);
  }

  let failed = results.filter(r => r.status === 'FAILED');

  if (tag?.trim()) {
    const tagged = failed.filter(r => r.tag === tag.trim());
    if (tagged.length > 0) {
      failed = tagged;
      logger.info(`Filtro TAG="${tag}" applicato: ${failed.length} run`);
    } else {
      logger.warn(`Nessun run FAILED con TAG="${tag}" — uso tutti i FAILED`);
    }
  }

  if (failed.length === 0) {
    throw new Error(`API-1: nessun run FAILED per scenario="${codiceScenario}"`);
  }

  failed.sort((a, b) => new Date(b.createdOn).getTime() - new Date(a.createdOn).getTime());
  const latest   = failed[0];
  const firstItem = latest.items?.[0];

  if (!firstItem?.executionItemId) {
    throw new Error(`API-1: executionItemId non trovato in items`);
  }

  logger.info(`Run più recente: executionScenarioId=${latest.executionScenarioId} tag=${latest.tag}`);
  logger.info(`executionItemId: ${firstItem.executionItemId}`);

  return {
    executionScenarioId: latest.executionScenarioId,
    executionItemId:     firstItem.executionItemId,
    tag:                 latest.tag,
  };
}

// ─── STEP 2: dettagli execution ───────────────────────────────────────────────

async function getExecutionDetail(executionItemId: string): Promise<E2EExecution> {
  const url = `${apiConfig.baseUrl}/executions/${executionItemId}`;
  logger.info(`[API-2] ${url}`);

  const detail = await fetchJson<E2EExecution>(url);
  if (!detail?.executionItemId) {
    throw new Error(`API-2: risposta non valida per executionItemId="${executionItemId}"`);
  }

  logger.info(`resultDescription: ${detail.resultDescription}`);
  logger.info(`output: ${JSON.stringify(detail.output)}`);
  return detail;
}

// ─── STEP 3: download screenshot via HTTP API ─────────────────────────────────
// URL: GET https://mdc.telecomitalia.local/files/ccc/images/screenshots/{executionItemId}.png
// Usa executionItemId — NON executionScenarioId

async function downloadScreenshotHttp(executionItemId: string): Promise<string> {
  const localDir  = path.resolve(settings.paths.screenshotDir);
  const localFile = path.join(localDir, `${executionItemId}.png`);

  // Riusa se già scaricato
  if (fs.existsSync(localFile)) {
    logger.info(`Screenshot già presente localmente: ${localFile}`);
    return localFile;
  }

  if (!fs.existsSync(localDir)) fs.mkdirSync(localDir, { recursive: true });

  const url = `${SCREENSHOT_API_BASE}/${executionItemId}.png`;
  logger.info(`[SCREENSHOT] GET ${url}`);

  return new Promise((resolve, reject) => {
    const agent = new https.Agent({ rejectUnauthorized: false });
    const file  = fs.createWriteStream(localFile);

    https.get(url, { agent }, (res) => {
      if (res.statusCode !== 200) {
        file.close();
        fs.unlink(localFile, () => {});
        reject(new Error(`Screenshot API: HTTP ${res.statusCode} per executionItemId="${executionItemId}"`));
        return;
      }

      res.pipe(file);
      file.on('finish', () => {
        file.close();
        logger.info(`Screenshot scaricato: ${localFile}`);
        resolve(localFile);
      });
      file.on('error', (err) => {
        file.close();
        fs.unlink(localFile, () => {});
        reject(err);
      });
    }).on('error', (err) => {
      file.close();
      fs.unlink(localFile, () => {});
      reject(new Error(`Screenshot HTTP error: ${err.message}`));
    });
  });
}

// ─── FUNZIONE PRINCIPALE ──────────────────────────────────────────────────────

export async function fetchTestFailureData(
  codiceScenario: string,
  sistema:        string = 'CCC',
  tag?:           string,
): Promise<TestFailureData> {
  logger.info(`=== Recupero dati test failure: ${codiceScenario} ===`);

  // Step 1
  const { executionScenarioId, executionItemId, tag: runTag } =
    await getLatestFailedRun(codiceScenario, sistema, tag);

  // Step 2
  const detail = await getExecutionDetail(executionItemId);

  // Step 3 — HTTP API con executionItemId
  let screenshotPath = '';
  try {
    screenshotPath = await downloadScreenshotHttp(executionItemId);
  } catch (err) {
    logger.warn(`Screenshot non disponibile (non bloccante): ${err}`);
  }

  return {
    executionScenarioId,
    executionItemId,
    resultDescription: (detail.resultDescription || '').trim(),
    outputFields:      detail.output || {},
    screenshotPath,
    tag:               runTag,
    ultimoStepOK:      detail.ultimoStepOK || '',
    ultimoStepKO:      detail.ultimoStepKO || '',
    bid:               detail.output?.BID  || '',
  };
}

// ─── HELPER: fetch HTTPS ──────────────────────────────────────────────────────

function fetchJson<T>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const agent = new https.Agent({ rejectUnauthorized: false });
    const req = https.get(url, { agent }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data) as T); }
        catch { reject(new Error(`JSON parse error: ${data.substring(0, 300)}`)); }
      });
    });
    req.on('error', reject);
    req.setTimeout(15_000, () => { req.destroy(); reject(new Error(`Timeout: ${url}`)); });
  });
}
