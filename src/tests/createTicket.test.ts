/**
 * createTicket.test.ts
 *
 * Legge le righe da elaborare da src/data/job_rows.json
 * (generato dal server GUI prima di ogni esecuzione dal DB SQLite).
 * Genera esattamente N test = N righe abilitate.
 */

import { test, expect } from '@playwright/test';
import * as path from 'path';
import { LoginPage }  from '../pages/loginPage';
import { TicketPage } from '../pages/ticketPage';
import { logger, readJobRows, takeScreenshot, TicketData } from '../pages/utils';
import { credentials } from '../config/credentials';
import { settings }    from '../config/settings';

// ─────────────────────────────────────────────────────────────────────────────
// LETTURA RIGHE DAL FILE JSON (generato dal server dal DB)
// ─────────────────────────────────────────────────────────────────────────────

const JOB_ROWS_PATH = path.resolve(__dirname, '..', 'data', 'job_rows.json');
const ticketDataList: TicketData[] = readJobRows(JOB_ROWS_PATH);

logger.info('');
logger.info('╔══════════════════════════════════════════════════════╗');
logger.info('║   TIM T-PORTAL — Automazione Apertura Ticket         ║');
logger.info('╚══════════════════════════════════════════════════════╝');
logger.info(`   Portale:  ${settings.baseUrl}`);
logger.info(`   Utente:   ${credentials.username}`);
logger.info(`   Righe DB: ${ticketDataList.length}`);
logger.info('');

if (ticketDataList.length === 0) {
  throw new Error('Nessuna riga abilitata nel DB. Aggiungile nel tab Righe della GUI (npm run gui).');
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST SUITE — un test per ogni riga
// ─────────────────────────────────────────────────────────────────────────────

test.describe('TIM T-PORTAL — Creazione Ticket', () => {

  test.afterEach(async ({ page }, testInfo) => {
    if (testInfo.status === 'failed') {
      logger.error(`Test fallito: "${testInfo.title}"`);
      logger.error(`  Errore: ${testInfo.error?.message ?? 'sconosciuto'}`);
      await takeScreenshot(page, `FAILED_${testInfo.title.replace(/[^a-zA-Z0-9]/g, '_')}`);
    }
  });

  for (let i = 0; i < ticketDataList.length; i++) {
    const data = ticketDataList[i];

    test(`Ticket ${i + 1} di ${ticketDataList.length} — ${data.codiceScenario} [${data.tag || 'no-tag'}]`, async ({ page }) => {

      logger.info('');
      logger.info(`━━━ TICKET ${i + 1}/${ticketDataList.length} ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);

      const loginPage = new LoginPage(page);
      await loginPage.loginFull(credentials.username, credentials.password);

      const loginOk = await loginPage.verifyLoginSuccess();
      if (!loginOk) {
        await takeScreenshot(page, `error_login_ticket_${i + 1}`);
        throw new Error(`Login fallito per utente: ${credentials.username}`);
      }

      const ticketPage  = new TicketPage(page);
      const ticketNumber = await ticketPage.createTicket(data);

      expect(ticketNumber).toBeTruthy();
      expect(ticketNumber).not.toBe('TICKET_NUMBER_NOT_FOUND');

      logger.info(`Ticket ${i + 1} completato: ${ticketNumber}`);
    });
  }
});
