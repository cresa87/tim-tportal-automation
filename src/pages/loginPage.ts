/**
 * loginPage.ts
 * Page Object per la pagina di login del portale TIM T-PORTAL.
 * Gestisce autenticazione e attesa del caricamento post-login.
 */

import { Page } from '@playwright/test';
import { settings } from '../config/settings';
import { logger, clickSafe, fillSafe, takeScreenshot } from './utils';

export class LoginPage {
  private page: Page;

  // ─── Selettori ──────────────────────────────────────────────────────────
  // Uso getByRole per massima robustezza (resistenti a cambi di id/class)
  private get usernameInput() {
    return this.page.getByRole('textbox', { name: 'Username' });
  }

  private get passwordInput() {
    return this.page.getByRole('textbox', { name: 'Password' });
  }

  private get loginButton() {
    return this.page.getByRole('button', { name: 'Login' });
  }

  // Bottone di selezione del gruppo/progetto post-login
  private get testingTechSupportButton() {
    return this.page.getByRole('button', { name: 'Testing Tech Support' });
  }

  constructor(page: Page) {
    this.page = page;
  }

  // ─── Azioni ─────────────────────────────────────────────────────────────

  /**
   * Naviga alla pagina di login del portale TIM.
   */
  async navigate(): Promise<void> {
    logger.info(`🌐 Navigazione verso: ${settings.baseUrl}`);
    try {
      await this.page.goto(settings.baseUrl, {
        waitUntil: 'domcontentloaded',
        timeout: settings.timeouts.navigation,
      });

      // ⏳ Attendi che il campo username sia visibile prima di procedere.
      // Il portale TIM carica lentamente — senza questa attesa lo script
      // tenta di riempire i campi prima che esistano nel DOM.
      logger.debug('⏳ Attesa campo Username visibile...');
      await this.usernameInput.waitFor({
        state: 'visible',
        timeout: settings.timeouts.element,
      });

      // Piccola pausa aggiuntiva per assicurarsi che il JS della pagina
      // abbia finito di inizializzare i campi (alcuni portali attaccano
      // event listener dopo il render iniziale)
      await this.page.waitForTimeout(settings.timeouts.afterPageLoad);

      logger.info('✅ Pagina di login caricata e pronta');
    } catch (err) {
      logger.error(`❌ Navigazione fallita: ${err}`);
      await takeScreenshot(this.page, 'error_navigation');
      throw err;
    }
  }

  /**
   * Compila il form di login con username e password.
   */
  async fillCredentials(username: string, password: string): Promise<void> {
    logger.info(`🔑 Inserimento credenziali per: ${username}`);
    try {
      // ── Username ────────────────────────────────────────────────────────
      await this.usernameInput.waitFor({ state: 'visible', timeout: settings.timeouts.element });
      await this.usernameInput.click();
      await this.usernameInput.fill(username);
      logger.debug(`✅ Username inserito: ${username}`);

      // ⏳ Breve pausa tra username e password — alcuni portali validano
      // il campo username in modo asincrono prima di abilitare il campo password
      await this.page.waitForTimeout(settings.timeouts.betweenFields);

      // ── Password ────────────────────────────────────────────────────────
      // Aspetta che il campo password sia interagibile (non solo visibile)
      await this.passwordInput.waitFor({ state: 'visible', timeout: settings.timeouts.element });
      await this.passwordInput.click();
      await this.passwordInput.fill(password);
      logger.debug('✅ Password inserita');

      // ⏳ Attesa prima di cliccare Login: lascia tempo al portale di
      // processare i campi compilati e abilitare il pulsante Login.
      // Questa è l'attesa principale richiesta per questo portale.
      logger.debug(`⏳ Attesa ${settings.timeouts.beforeLoginClick}ms prima del click Login...`);
      await this.page.waitForTimeout(settings.timeouts.beforeLoginClick);

      // Verifica che il pulsante Login sia abilitato prima di cliccare
      await this.loginButton.waitFor({ state: 'visible', timeout: settings.timeouts.element });
      const isDisabled = await this.loginButton.isDisabled();
      if (isDisabled) {
        logger.warn('⚠️  Pulsante Login ancora disabilitato — attesa extra 2s...');
        await this.page.waitForTimeout(2000);
      }

      logger.debug('✅ Credenziali inserite, pulsante Login pronto');
    } catch (err) {
      logger.error(`❌ Errore inserimento credenziali: ${err}`);
      await takeScreenshot(this.page, 'error_credentials');
      throw err;
    }
  }

  /**
   * Clicca il pulsante Login e attende il caricamento della pagina successiva.
   */
  async submit(): Promise<void> {
    logger.info('🚀 Click su Login');
    try {
      await this.loginButton.click();

      // ⏳ Attendi che la pagina post-login sia caricata completamente.
      // Usiamo 'networkidle' invece di 'domcontentloaded' perché il portale
      // fa chiamate AJAX dopo il login che devono completarsi prima di procedere.
      logger.debug('⏳ Attesa caricamento pagina post-login (networkidle)...');
      await this.page.waitForLoadState('networkidle', {
        timeout: settings.timeouts.navigation,
      });

      // Pausa aggiuntiva per render completo
      await this.page.waitForTimeout(settings.timeouts.afterLoginSubmit);

      logger.info('✅ Login inviato — pagina post-login caricata');
    } catch (err) {
      logger.error(`❌ Errore durante il login: ${err}`);
      await takeScreenshot(this.page, 'error_login_submit');
      throw err;
    }
  }

  /**
   * Seleziona il progetto "Testing Tech Support" dopo il login.
   * Questa schermata intermedia appare se l'utente ha accesso a più gruppi.
   */
  async selectTestingTechSupport(): Promise<void> {
    logger.info('🎯 Selezione gruppo: Testing Tech Support');
    try {
      // ⏳ Attendi che il bottone sia visibile — la pagina di selezione gruppo
      // viene renderizzata dopo una chiamata AJAX post-login
      await this.testingTechSupportButton.waitFor({
        state: 'visible',
        timeout: settings.timeouts.element,
      });

      // Piccola pausa per stabilizzare il DOM prima del click
      await this.page.waitForTimeout(settings.timeouts.betweenFields);
      await this.testingTechSupportButton.click();

      // ⏳ Attendi caricamento completo della home con l'iframe
      logger.debug('⏳ Attesa caricamento home portale...');
      await this.page.waitForLoadState('networkidle', {
        timeout: settings.timeouts.navigation,
      });
      await this.page.waitForTimeout(settings.timeouts.afterGroupSelect);

      logger.info('✅ Gruppo selezionato — home portale caricata');
    } catch (err) {
      logger.error(`❌ Errore selezione gruppo: ${err}`);
      await takeScreenshot(this.page, 'error_group_selection');
      throw err;
    }
  }

  /**
   * Flusso completo di login: navigate → fillCredentials → submit → selectGroup.
   * Metodo di convenienza per usare in un'unica chiamata.
   */
  async loginFull(username: string, password: string): Promise<void> {
    await this.navigate();
    await this.fillCredentials(username, password);
    await this.submit();
    await this.selectTestingTechSupport();
    logger.info('🎉 Login completato con successo');
  }

  /**
   * Verifica che il login sia andato a buon fine controllando l'assenza
   * dell'input username (che indicherebbe un redirect alla login page).
   */
  async verifyLoginSuccess(): Promise<boolean> {
    try {
      // Se dopo il login e la selezione gruppo non vediamo più l'input username
      // significa che siamo nella home dell'applicazione
      const isLoginPage = await this.usernameInput.isVisible().catch(() => false);
      if (isLoginPage) {
        logger.warn('⚠️  Ancora sulla pagina di login — credenziali errate o errore');
        return false;
      }
      logger.info('✅ Verifica login: OK');
      return true;
    } catch {
      return true; // L'assenza dell'elemento è il comportamento atteso
    }
  }
}
