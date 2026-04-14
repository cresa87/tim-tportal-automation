/**
 * ticketPage.ts
 * Page Object per la creazione di ticket nel portale TIM T-PORTAL.
 *
 * TECNOLOGIA DOM: Kendo UI DropDownList
 * I dropdown NON sono <select> nativi ne componenti custom semplici.
 * Sono widget Kendo UI inizializzati su <input type="hidden">.
 *
 * STRATEGIA: page.evaluate() per invocare l'API JavaScript di Kendo
 * direttamente nel browser, trovando il widget tramite il suo ID e
 * chiamando .value() per impostare il valore e .trigger('change')
 * per propagare la cascata ai dropdown successivi.
 *
 * ID Kendo widget (dal DOM reale):
 *   Ambiente   → #suppCCC-insert-richiesta-Ambiente
 *   Sistema    → #suppCCC-insert-richiesta-IdSistema
 *   Attivita   → #suppCCC-insert-richiesta-IdAttivita
 *   Severita   → #suppCCC-insert-richiesta-IdSeveritaProblema
 *   Submit     → #suppCCC-insert-richiesta-btnInsert (input type=button)
 */

import { Page, FrameLocator, Frame } from '@playwright/test';
import { fetchTestFailureData, TestFailureData } from './screenshotFetcher';
import { settings } from '../config/settings';
import {
  logger,
  takeScreenshot,
  getMainFrame,
  TicketData,
  saveTicketNumber,
  appendTicketRecord,
} from './utils';

export class TicketPage {
  private page: Page;
  private frame!: FrameLocator;

  constructor(page: Page) {
    this.page = page;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // INIZIALIZZAZIONE FRAME
  // ─────────────────────────────────────────────────────────────────────────

  private async initFrame(): Promise<void> {
    logger.debug('Inizializzazione frame portale');
    try {
      await this.page.waitForSelector('iframe', {
        timeout: settings.timeouts.iframe,
        state: 'attached',
      });
      this.frame = getMainFrame(this.page);
      logger.debug('Frame inizializzato');
    } catch (err) {
      logger.error(`Frame non trovato: ${err}`);
      await takeScreenshot(this.page, 'error_frame_init');
      throw err;
    }
  }

  /**
   * Restituisce l'oggetto Frame (non FrameLocator) per poter usare evaluate().
   * FrameLocator non espone evaluate() — serve il Frame sottostante.
   */
  private async getFrame(): Promise<Frame> {
    const frames = this.page.frames();
    // Cerca il frame che contiene il form del ticket
    for (const f of frames) {
      const hasForm = await f.$('#suppCCC-insert-richiesta').catch(() => null);
      if (hasForm) return f;
    }
    // Fallback: primo iframe disponibile
    const iframeEl = await this.page.$('iframe');
    if (!iframeEl) throw new Error('Nessun iframe trovato nella pagina');
    const contentFrame = await iframeEl.contentFrame();
    if (!contentFrame) throw new Error('contentFrame() ha restituito null');
    return contentFrame;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // HELPER PRIVATO: selezione Kendo DropDownList tramite evaluate()
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Seleziona un valore in un Kendo DropDownList tramite API JavaScript.
   *
   * Funzionamento:
   *   1. Ottiene il widget Kendo tramite .getKendoDropDownList()
   *   2. Legge il dataSource e cerca l'item con testo corrispondente
   *   3. Imposta il valore con .value() e propaga con .trigger('change')
   *
   * Questo approccio e' immune a problemi di selettori CSS, viewport,
   * stato disabled/enabled del widget, e animazioni di apertura/chiusura.
   *
   * @param inputId    ID dell'<input> Kendo (es. "suppCCC-insert-richiesta-Ambiente")
   * @param valueText  Testo visibile dell'opzione da selezionare (es. "EVO2")
   * @param stepName   Nome dello step per log e screenshot
   * @param textField  Nome del campo testo nel dataSource Kendo (default "Nome")
   */
  private async selectKendoDropDown(
    inputId: string,
    valueText: string,
    stepName: string,
    textField: string = 'Nome',
  ): Promise<void> {
    logger.debug(`selectKendoDropDown [${stepName}]: id="#${inputId}" valore="${valueText}"`);

    const frame = await this.getFrame();

    // Attendi che il widget Kendo sia inizializzato nel DOM
    await frame.waitForSelector(`#${inputId}`, {
      timeout: settings.timeouts.element,
      state: 'attached',
    });

    // Polling: attendi che il widget non sia disabled
    const deadline = Date.now() + settings.timeouts.element;
    while (Date.now() < deadline) {
      const isEnabled = await frame.evaluate((id: string) => {
        const el = (window as any).jQuery(`#${id}`);
        const ddl = el.getKendoDropDownList?.();
        if (!ddl) return false;
        return ddl.enable !== undefined && !el.closest('.k-state-disabled').length;
      }, inputId);

      if (isEnabled) {
        logger.debug(`[${stepName}] widget abilitato`);
        break;
      }
      logger.debug(`[${stepName}] widget disabilitato, attendo 300ms...`);
      await this.page.waitForTimeout(300);
    }

    // Piccola pausa per stabilizzare il dataSource dopo l'abilitazione
    await this.page.waitForTimeout(400);

    // Esegui la selezione tramite API Kendo
    const result = await frame.evaluate(
      ({ id, text, field }: { id: string; text: string; field: string }) => {
        const $ = (window as any).jQuery;
        const ddl = $(`#${id}`).getKendoDropDownList();
        if (!ddl) return { ok: false, error: 'Widget Kendo non trovato' };

        const items = ddl.dataSource.data();
        if (!items || items.length === 0) {
          return { ok: false, error: 'DataSource vuoto' };
        }

        // Cerca l'item per testo (case-insensitive, trim)
        const target = text.trim().toLowerCase();
        const item = items.find((i: any) =>
          (i[field] || i.Text || i.Nome || i.Name || '')
            .trim().toLowerCase() === target
        );

        if (!item) {
          const available = items.map((i: any) => i[field] || i.Text || i.Nome || '').join(', ');
          return { ok: false, error: `"${text}" non trovato. Disponibili: ${available}` };
        }

        // Imposta il valore e propaga l'evento change (necessario per cascata)
        const valueField = ddl.options.dataValueField;
        ddl.value(item[valueField]);
        ddl.trigger('change');

        return { ok: true, selected: item[field] || item.Text || item.Nome };
      },
      { id: inputId, text: valueText, field: textField }
    );

    if (!result.ok) {
      const errMsg = `[${stepName}] Selezione fallita: ${result.error}`;
      logger.error(errMsg);
      await takeScreenshot(this.page, `error_${stepName.toLowerCase()}`);
      throw new Error(errMsg);
    }

    logger.info(`[${stepName}] selezionato: "${result.selected}"`);

    // Pausa per propagazione cascata al dropdown successivo
    await this.page.waitForTimeout(settings.timeouts.betweenDropdowns);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // NAVIGAZIONE SEZIONE TICKET
  // ─────────────────────────────────────────────────────────────────────────

  async navigateToNewTicket(): Promise<void> {
    logger.info('Navigazione verso: Nuova Richiesta IAT');
    await this.initFrame();

    try {
      await this.frame
        .getByText('IAT - Anomalie Ambienti di')
        .waitFor({ state: 'visible', timeout: settings.timeouts.element });
      await this.frame.getByText('IAT - Anomalie Ambienti di').click();
      logger.info('Menu IAT espanso');

      await this.frame
        .getByLabel('IAT - Anomalie Ambienti di')
        .getByText('Nuova Richiesta')
        .waitFor({ state: 'visible', timeout: settings.timeouts.element });
      await this.frame
        .getByLabel('IAT - Anomalie Ambienti di')
        .getByText('Nuova Richiesta')
        .click();

      // Attendi che il form Kendo sia inizializzato
      const frame = await this.getFrame();
      await frame.waitForSelector('#suppCCC-insert-richiesta', {
        state: 'visible',
        timeout: settings.timeouts.element,
      });
      await this.page.waitForTimeout(2000);
      logger.info('Form Nuova Richiesta caricato');
    } catch (err) {
      logger.error(`Errore navigazione Nuova Richiesta: ${err}`);
      await takeScreenshot(this.page, 'error_navigate_new_ticket');
      throw err;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // DROPDOWN — tutti tramite API Kendo
  // ─────────────────────────────────────────────────────────────────────────

  /** Gruppo Supporto: "Sistemi di QA" → value="QA" */
  async selectSistemiQA(): Promise<void> {
    logger.debug('Selezione: Sistemi di QA');
    await this.selectKendoDropDown(
      'suppCCC-insert-richiesta-Supporto',
      'Sistemi di QA',
      'SistemiQA',
      'Text'   // il dataSource usa {Text, Value}
    );
  }

  /** Gruppo Supporto: "Sistemi CCC" → value="CCC" */
  async selectSistemiCCC(): Promise<void> {
    logger.debug('Selezione: Sistemi CCC');
    await this.selectKendoDropDown(
      'suppCCC-insert-richiesta-Supporto',
      'Sistemi CCC',
      'SistemiCCC',
      'Text'
    );
  }

  /**
   * Ambiente — dataSource caricato da API, textField="Nome", valueField="Nome"
   * Attende che il dataSource venga popolato dopo la selezione del Gruppo Supporto.
   */
  async selectAmbiente(ambiente: string): Promise<void> {
    const frame = await this.getFrame();

    // Forza lettura dataSource se vuoto (autoBind:false nel widget)
    await frame.evaluate(() => {
      const $ = (window as any).jQuery;
      const ddl = $('#suppCCC-insert-richiesta-Ambiente').getKendoDropDownList();
      if (ddl && ddl.dataSource.data().length === 0) ddl.dataSource.read();
    });

    // Polling max 8s
    for (let i = 0; i < 16; i++) {
      await this.page.waitForTimeout(500);
      const loaded = await frame.evaluate(() => {
        const $ = (window as any).jQuery;
        const ddl = $('#suppCCC-insert-richiesta-Ambiente').getKendoDropDownList();
        return ddl && ddl.dataSource.data().length > 0;
      });
      if (loaded) break;
    }

    await this.selectKendoDropDown(
      'suppCCC-insert-richiesta-Ambiente',
      ambiente,
      'Ambiente',
      'Nome'
    );
  }

  /**
   * Sistema — dataSource caricato da API dopo Ambiente, textField="Nome", valueField="IdSystem"
   */
  async selectSistema(sistema: string): Promise<void> {
    const frame = await this.getFrame();

    await frame.evaluate(() => {
      const $ = (window as any).jQuery;
      const ddl = $('#suppCCC-insert-richiesta-IdSistema').getKendoDropDownList();
      if (ddl && ddl.dataSource.data().length === 0) ddl.dataSource.read();
    });

    // Polling max 8s
    for (let i = 0; i < 16; i++) {
      await this.page.waitForTimeout(500);
      const loaded = await frame.evaluate(() => {
        const $ = (window as any).jQuery;
        const ddl = $('#suppCCC-insert-richiesta-IdSistema').getKendoDropDownList();
        return ddl && ddl.dataSource.data().length > 0;
      });
      if (loaded) break;
    }

    await this.selectKendoDropDown(
      'suppCCC-insert-richiesta-IdSistema',
      sistema,
      'Sistema',
      'Nome'
    );
  }

  /**
   * Attivita — dataSource caricato da API GetAttivita.
   *
   * Per Sistemi CCC il widget ha autoBind:false e viene abilitato/caricato
   * dall'handler _updateAmbiente dopo la selezione dell'Ambiente.
   * Attendiamo che il dataSource si popoli prima di selezionare.
   */
  async selectAttivita(attivita: string): Promise<void> {
    const frame = await this.getFrame();

    // Forza il caricamento se il dataSource è ancora vuoto
    await frame.evaluate(() => {
      const $ = (window as any).jQuery;
      const ddl = $('#suppCCC-insert-richiesta-IdAttivita').getKendoDropDownList();
      if (!ddl) return;
      if (ddl.dataSource.data().length === 0) {
        ddl.enable(true);
        ddl.dataSource.read();
      }
    });

    // Attendi popolamento con polling (max 8s)
    let loaded = false;
    for (let i = 0; i < 16; i++) {
      await this.page.waitForTimeout(500);
      loaded = await frame.evaluate(() => {
        const $ = (window as any).jQuery;
        const ddl = $('#suppCCC-insert-richiesta-IdAttivita').getKendoDropDownList();
        return ddl && ddl.dataSource.data().length > 0;
      });
      if (loaded) break;
    }
    if (!loaded) logger.warn('DataSource Attivita non caricato dopo 8s');

    await this.selectKendoDropDown(
      'suppCCC-insert-richiesta-IdAttivita',
      attivita,
      'Attivita',
      'Nome'
    );
  }

  /**
   * Severita problema.
   *
   * Il dataSource Kendo usa dataValueField="Id" e dataTextField="Nome".
   * Cerchiamo l'item per Nome (testo visibile) e impostiamo il valore
   * tramite il campo Id numerico — esattamente come fa Kendo internamente.
   *
   * Valori noti:
   *   "DISSERVIZIO NON BLOCCANTE"              → index 1 (default)
   *   "DISSERVIZIO BLOCCANTE PER TEST AUTOMATION" → index 2 o successivo
   */
  async selectPriorita(priorita: string): Promise<void> {
    logger.debug(`Selezione Severita: "${priorita}"`);
    const frame = await this.getFrame();

    // Attendi inizializzazione widget
    await frame.waitForSelector('#suppCCC-insert-richiesta-IdSeveritaProblema', {
      state: 'attached', timeout: settings.timeouts.element
    });
    await this.page.waitForTimeout(500);

    const result = await frame.evaluate((text: string) => {
      const $ = (window as any).jQuery;
      const ddl = $('#suppCCC-insert-richiesta-IdSeveritaProblema').getKendoDropDownList();
      if (!ddl) return { ok: false, error: 'Widget Severita non trovato' };

      const items = ddl.dataSource.data();
      if (!items || items.length === 0) return { ok: false, error: 'DataSource Severita vuoto' };

      // Cerca per Nome (case-insensitive)
      const target = text.trim().toLowerCase();
      const item = items.find((i: any) =>
        (i.Nome || i.Text || i.Name || '').trim().toLowerCase() === target
      );

      if (!item) {
        const available = items.map((i: any) => i.Nome || i.Text || '').join(' | ');
        return { ok: false, error: `"${text}" non trovato. Disponibili: ${available}` };
      }

      // Imposta tramite Id numerico (dataValueField del widget)
      ddl.value(item.Id);
      ddl.trigger('change');
      return { ok: true, selected: item.Nome, id: item.Id };
    }, priorita);

    if (!result.ok) {
      const msg = `Selezione Severita fallita: ${result.error}`;
      logger.error(msg);
      await takeScreenshot(this.page, 'error_severita');
      throw new Error(msg);
    }

    logger.info(`Severita selezionata: "${result.selected}" (Id: ${result.id})`);
    await this.page.waitForTimeout(settings.timeouts.betweenDropdowns);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // CAMPI TESTO — Kendo TextBox/TextArea
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Costruisce la descrizione completa del ticket combinando:
   *   1. descrizioneBase dal DB (testo introduttivo)
   *   2. resultDescription da API-2 (messaggio di errore)
   *   3. Tutti i campi output{} da API-2 (es. BID)
   *   4. Ultimo step OK / KO
   */
  private buildDescrizione(
    descrizioneBase: string,
    failureData: TestFailureData | null,
  ): string {
    const lines: string[] = [];

    // 1. Testo base dal CSV
    lines.push(descrizioneBase.trim());
    lines.push('');

    if (failureData) {
      // 2. Errore rilevato
      if (failureData.resultDescription) {
        lines.push('--- ERRORE RILEVATO ---');
        lines.push(failureData.resultDescription.trim());
        lines.push('');
      }

      // 3. Campi output (es. BID, e altri campi dinamici)
      const outputEntries = Object.entries(failureData.outputFields);
      if (outputEntries.length > 0) {
        lines.push('--- OUTPUT ---');
        for (const [key, value] of outputEntries) {
          lines.push(`${key}: ${value}`);
        }
        lines.push('');
      }

      // 4. Ultimo step OK / KO
      if (failureData.ultimoStepOK || failureData.ultimoStepKO) {
        lines.push('--- STEP ESECUZIONE ---');
        if (failureData.ultimoStepOK) lines.push(`Ultimo step OK:  ${failureData.ultimoStepOK}`);
        if (failureData.ultimoStepKO) lines.push(`Ultimo step KO:  ${failureData.ultimoStepKO}`);
        lines.push('');
      }

      // 5. Info run
      lines.push('--- INFO RUN ---');
      lines.push(`ExecutionScenarioId: ${failureData.executionScenarioId}`);
      if (failureData.tag) lines.push(`TAG: ${failureData.tag}`);
    }

    return lines.join('\n');
  }

  /**
   * Fill Oggetto.
   * Formato fisso: "TEST AUTOMATION TIM : " + resultDescription (da API)
   * Troncato a 250 char (maxlength del campo DOM).
   *
   * @param resultDescription  Testo da /e2e/executions/{id}.resultDescription
   */
  async fillOggetto(resultDescription: string): Promise<void> {
    const oggettoFinal = `TEST AUTOMATION TIM : ${resultDescription.trim()}`.substring(0, 250);
    logger.debug(`Fill Oggetto: "${oggettoFinal}"`);
    try {
      const field = this.frame.locator('#suppCCC-insert-richiesta-Oggetto');
      await field.waitFor({ state: 'visible', timeout: settings.timeouts.element });
      await field.click();
      await field.fill(oggettoFinal);
      await field.press('Tab');
      logger.info(`Oggetto compilato: "${oggettoFinal}"`);
    } catch (err) {
      logger.error(`Errore fill Oggetto: ${err}`);
      await takeScreenshot(this.page, 'error_oggetto');
      throw err;
    }
  }

  async fillDescrizione(descrizione: string): Promise<void> {
    logger.debug('Fill Descrizione');
    try {
      // ID esatto dal DOM: suppCCC-insert-richiesta-Descrizione
      const field = this.frame.locator('#suppCCC-insert-richiesta-Descrizione');
      await field.waitFor({ state: 'visible', timeout: settings.timeouts.element });
      await field.fill(descrizione);
      logger.info('Descrizione compilata');
    } catch (err) {
      logger.error(`Errore fill Descrizione: ${err}`);
      await takeScreenshot(this.page, 'error_descrizione');
      throw err;
    }
  }

  async fillTelefono(telefono: string): Promise<void> {
    logger.debug('Fill Telefono');
    try {
      const field = this.frame.locator('#suppCCC-insert-richiesta-Telefono');
      await field.waitFor({ state: 'visible', timeout: settings.timeouts.element });
      await field.click();
      await field.fill(telefono);
      logger.info('Telefono compilato');
    } catch (err) {
      logger.error(`Errore fill Telefono: ${err}`);
      await takeScreenshot(this.page, 'error_telefono');
      throw err;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // ALLEGATO (OPZIONALE)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Upload allegato nel widget Kendo Upload.
   *
   * Dal DOM reale:
   *   <div class="k-dropzone">
   *     <div class="k-button k-upload-button" aria-label="Seleziona...">
   *       <input id="suppCCC-insert-richiesta-Allegato" name="Allegato" type="file" data-role="upload">
   *       <span>Seleziona...</span>
   *     </div>
   *   </div>
   *
   * Strategia: usiamo setInputFiles() sull'input file direttamente,
   * più affidabile rispetto a intercettare il fileChooser su Windows.
   */
  async uploadAllegato(filePath: string): Promise<void> {
    if (!filePath || filePath.trim() === '') {
      logger.info('Nessun allegato — skip');
      return;
    }
    logger.info(`Upload allegato: ${filePath}`);
    try {
      const frame = await this.getFrame();

      // Attendi che l'input file sia disponibile nel DOM
      // ID esatto dal codice HTML della modale
      const uploadInput = frame.locator('input#suppCCC-insert-richiesta-Allegato[type="file"]');
      await uploadInput.waitFor({ state: 'attached', timeout: settings.timeouts.element });

      // Rendi l'input visibile se nascosto (Kendo lo nasconde con display:none)
      await frame.evaluate(() => {
        const input = document.getElementById('suppCCC-insert-richiesta-Allegato') as HTMLInputElement;
        if (input) {
          input.style.display = 'block';
          input.style.opacity = '1';
          input.style.position = 'relative';
        }
      });

      // Imposta il file direttamente sull'input
      await uploadInput.setInputFiles(filePath);
      logger.info('File impostato sull\'input allegato');
      await this.page.waitForTimeout(600);

      // Verifica che il widget Kendo mostri il file
      const fileShown = await frame
        .locator('.k-file-name, .k-filename, .k-file')
        .first()
        .isVisible({ timeout: 2000 })
        .catch(() => false);
      logger.info(fileShown ? '✅ Allegato visibile nel widget' : 'Allegato impostato (widget non aggiornato visivamente)');

    } catch (err) {
      logger.warn(`Upload allegato fallito (non bloccante): ${err}`);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // SUBMIT — #suppCCC-insert-richiesta-btnInsert (input type=button)
  // Il click lancia la validazione Kendo + conferma + POST Ajax
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Submit del ticket con intercettazione della risposta Ajax.
   *
   * Flusso reale dal codice JS della modale:
   *   1. Click #suppCCC-insert-richiesta-btnInsert (input type=button)
   *      → mNuovaRichiestaCCC.validate() + mNuovaRichiestaCCC.askConfirm()
   *   2. Appare dialog .k-confirm con titolo "T-Portal"
   *      → testo: "Confermi l'inserimento della richiesta?"
   *      → pulsanti: <button class="k-button k-primary">OK</button>
   *                  <button class="k-button">Annulla</button>
   *   3. Click OK → $.ajax('/TestingTechSupport/SupportoCCC/SupportoCCC/Insert')
   *   4. Risposta: { success: "OK", codice: "CCC260024314", id: 123, mailSent: true }
   *   5. kendo.alert mostra: "La richiesta di supporto <b>CCC260024314</b> è stata inoltrata"
   *      → dialog .k-alert con un solo pulsante OK
   *
   * Strategia: intercettiamo la risposta Ajax per leggere response.codice
   * in modo affidabile, indipendentemente dal timing dei dialog.
   */
  async submitTicket(): Promise<string> {
    logger.info('Click su "Inserisci richiesta"');
    let ticketFromNetwork = '';

    try {
      // ── Localizza il pulsante submit ────────────────────────────────────────
      // Dal DOM: <input type="button" id="suppCCC-insert-richiesta-btnInsert" value="Inserisci richiesta">
      const submitBtn = this.frame.locator('#suppCCC-insert-richiesta-btnInsert');
      await submitBtn.waitFor({ state: 'visible', timeout: settings.timeouts.element });

      // ── Intercetta la risposta Ajax PRIMA del click ─────────────────────────
      // URL dal codice JS: $.ajax('/TestingTechSupport/SupportoCCC/SupportoCCC/Insert', ...)
      const responsePromise = this.page.waitForResponse(
        resp => resp.url().includes('/SupportoCCC/Insert') && resp.status() === 200,
        { timeout: 45000 }
      ).catch(() => null);

      // ── Click "Inserisci richiesta" ─────────────────────────────────────────
      await submitBtn.click({ timeout: settings.timeouts.action });
      logger.info('"Inserisci richiesta" cliccato — attendo dialog conferma...');

      // Breve attesa prima del dialog
      await this.page.waitForTimeout(500);

      // ── Dialog di conferma Kendo ────────────────────────────────────────────
      // Dallo screenshot: il dialog è DENTRO il frame iframe del portale
      // (non sulla page principale come inizialmente ipotizzato).
      // Struttura: .k-confirm con due button, il primo è k-primary (OK)
      const frame = await this.getFrame();

      await frame.waitForSelector('.k-confirm', { state: 'visible', timeout: 10000 });
      const dialogText = await frame.locator('.k-confirm').first().textContent().catch(() => '');
      logger.info(`Dialog conferma trovato nel frame: "${dialogText?.trim().substring(0, 60)}"`);

      // Clicca OK — primo button dentro .k-dialog-buttongroup (classe k-primary)
      const okBtn = frame.locator('.k-confirm .k-button.k-primary').first();
      await okBtn.click({ timeout: 5000 });
      logger.info('✅ Click OK nel dialog di conferma');

      // ── Attendi e leggi la risposta Ajax ───────────────────────────────────
      logger.info('Attendo risposta Ajax Insert...');
      const response = await responsePromise;

      if (response) {
        try {
          const json = await response.json();
          logger.debug(`Risposta Ajax: ${JSON.stringify(json)}`);

          if (json.success === 'OK' && json.codice) {
            ticketFromNetwork = String(json.codice).trim();
            logger.info(`✅ Numero ticket dalla risposta Ajax: ${ticketFromNetwork}`);
          } else if (json.success === 'OK' && !json.codice) {
            logger.warn(`Risposta OK ma senza codice: ${JSON.stringify(json)}`);
          } else {
            logger.error(`Insert fallito: ${json.errorMessage || JSON.stringify(json)}`);
          }
        } catch (parseErr) {
          logger.warn(`Impossibile parsare risposta Ajax: ${parseErr}`);
        }
      } else {
        logger.warn('Nessuna risposta Ajax intercettata (timeout 45s)');
      }

      // ── Chiudi il kendo.alert finale ────────────────────────────────────────
      // Dal codice JS: kendo.alert("La richiesta di supporto <b>CCC...</b> è stata inoltrata")
      // Appare DOPO la risposta Ajax — dialog .k-alert con un solo pulsante OK
      await this.page.waitForTimeout(1500);
      try {
        // Prova a leggere il numero ticket dal testo del dialog (fallback)
        const alertDialog = this.page.locator('.k-alert, .k-dialog:not(.k-confirm)');
        const alertCount  = await alertDialog.count();

        for (let i = 0; i < alertCount; i++) {
          const text = await alertDialog.nth(i).textContent().catch(() => '');
          if (text.includes('stata inoltrata') || text.includes('richiesta di supporto')) {
            if (!ticketFromNetwork) {
              // Estrai il codice ticket dal testo del dialog
              const m = text.match(/([A-Z]{2,3}\d{9,12})/);
              if (m) {
                ticketFromNetwork = m[1];
                logger.info(`Numero ticket dal testo alert: ${ticketFromNetwork}`);
              }
            }
            // Clicca OK per chiudere
            const closeBtn = alertDialog.nth(i).locator('.k-button').first();
            await closeBtn.click().catch(() => {});
            logger.info('Alert finale chiuso');
            break;
          }
        }
      } catch (alertErr) {
        logger.debug(`Chiusura alert: ${alertErr}`);
      }

      await this.page.waitForTimeout(1000);
      return ticketFromNetwork;

    } catch (err) {
      logger.error(`Errore submit: ${err}`);
      await takeScreenshot(this.page, 'error_submit');
      throw err;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // ESTRAZIONE NUMERO TICKET
  // Dal codice JS del form: response.codice contiene il numero ticket
  // Mostrato nel kendo.alert con testo: "La richiesta di supporto <b>CODICE</b> è stata inoltrata"
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Fallback per l'estrazione del numero ticket dal DOM.
   * Chiamato solo se submitTicket() non ha ricevuto il codice dalla risposta Ajax.
   * Filtra le parole comuni del framework (kendo, widget, ecc.).
   */
  async extractTicketNumber(): Promise<string> {
    logger.info('Estrazione fallback numero ticket dal DOM...');
    await this.page.waitForTimeout(2000);

    // Parole da escludere — nomi del framework o parole generiche
    const BLACKLIST = new Set(['kendo', 'widget', 'undefined', 'null', 'true', 'false', 'error', 'ok']);

    const isValidTicket = (val: string): boolean => {
      if (!val) return false;
      const v = val.trim().toLowerCase();
      if (BLACKLIST.has(v)) return false;
      // Deve essere alfanumerico con almeno 6 caratteri o iniziare con lettere note
      return /^[A-Z]{2,}[0-9]{4,}$/i.test(val) || /^\d{6,}$/.test(val);
    };

    // Cerca nei dialog Kendo ancora aperti
    try {
      const dialogs = this.page.locator('.k-alert, .k-dialog, .k-window-content');
      const count = await dialogs.count();
      for (let i = 0; i < count; i++) {
        const text = await dialogs.nth(i).textContent().catch(() => '');
        // Pattern: "La richiesta di supporto CCC260024314"
        const m = text.match(/(?:richiesta|supporto|ticket)[^A-Z0-9]*([A-Z]{2,}[0-9]{4,})/i);
        if (m && isValidTicket(m[1])) {
          logger.info(`Numero ticket dal dialog DOM: ${m[1]}`);
          await dialogs.nth(i).locator('.k-button').first().click().catch(() => {});
          return m[1];
        }
      }
    } catch { /* continua */ }

    // Cerca nel body del frame
    try {
      const frame = await this.getFrame();
      const bodyText = await frame.locator('body').textContent() || '';
      // Pattern molto specifico: "CCC" seguito da 9 cifre (formato TIM)
      const patterns = [
        /(CCC\d{9})/,
        /(INC\d{7,})/i,
        /richiesta di supporto\s+([A-Z0-9]{6,})/i,
        /(\d{9,})/,
      ];
      for (const pattern of patterns) {
        const m = bodyText.match(pattern);
        if (m && isValidTicket(m[1] || m[0])) {
          const val = m[1] || m[0];
          logger.info(`Numero ticket dal body frame: ${val}`);
          return val;
        }
      }
    } catch (err) {
      logger.warn(`Estrazione body fallita: ${err}`);
    }

    logger.warn('Numero ticket non rilevato — controlla screenshot 05_post_submit.png');
    await takeScreenshot(this.page, 'ticket_created_manual_check');
    return 'TICKET_NUMBER_NOT_FOUND';
  }

  // ─────────────────────────────────────────────────────────────────────────
  // FLUSSO COMPLETO
  // ─────────────────────────────────────────────────────────────────────────

  async createTicket(data: TicketData): Promise<string> {
    logger.info('===========================================');
    logger.info('INIZIO CREAZIONE TICKET');
    logger.info(`  Scenario: ${data.codiceScenario}`);
    logger.info(`  TAG:      ${data.tag || '(nessuno)'}`);
    logger.info(`  Ambiente: ${data.ambiente}`);
    logger.info(`  Sistema:  ${data.sistema}`);
    logger.info(`  Priorita: ${data.priorita}`);
    logger.info('===========================================');

    try {
      await this.navigateToNewTicket();

      // Dropdown in ordine obbligatorio (cascata Kendo)
      await this.selectSistemiQA();
      await this.selectSistemiCCC();
      await this.selectAmbiente(data.ambiente);
      await this.selectSistema(data.sistema);
      await this.selectAttivita(data.attivita);
      await this.selectPriorita(data.priorita);

      // ── Recupero dati failure da API E2E ────────────────────────────────────
      // API-1: /e2e/results → executionScenarioId + executionItemId
      // API-2: /e2e/executions/{executionItemId} → resultDescription + output
      // SFTP:  download screenshot {executionScenarioId}.png
      let failureData: TestFailureData | null = null;
      try {
        failureData = await fetchTestFailureData(
          data.codiceScenario,
          'CCC',
          data.tag || undefined,
        );
        logger.info(`Dati failure recuperati — BID: ${failureData.bid}`);
      } catch (err) {
        logger.warn(`Impossibile recuperare dati failure (non bloccante): ${err}`);
      }

      // ── Costruzione Oggetto ─────────────────────────────────────────────────
      // "TEST AUTOMATION TIM : " + resultDescription (da API-2)
      // Se API non disponibile, usa la prima riga di descrizioneBase
      const resultDesc = failureData?.resultDescription || data.descrizioneBase.split('\n')[0];
      await this.fillOggetto(resultDesc);

      // ── Costruzione Descrizione ─────────────────────────────────────────────
      // descrizioneBase (dal CSV) +
      // resultDescription +
      // tutti i campi output{} (es. BID: D17748...) +
      // ultimoStepOK / ultimoStepKO
      const descrizioneCompleta = this.buildDescrizione(data.descrizioneBase, failureData);
      await this.fillDescrizione(descrizioneCompleta);

      await this.fillTelefono(data.telefono);

      // ── Upload screenshot ───────────────────────────────────────────────────
      if (failureData?.screenshotPath) {
        await this.uploadAllegato(failureData.screenshotPath);
      } else {
        logger.warn('Nessuno screenshot disponibile da allegare');
      }

      await this.page.waitForTimeout(settings.timeouts.afterFormFill);

      // submitTicket restituisce il numero ticket dalla risposta Ajax
      const ticketFromAjax = await this.submitTicket();

      // Se l'Ajax ha restituito il codice lo usiamo direttamente,
      // altrimenti fallback con ricerca nel DOM
      const ticketNumber = ticketFromAjax || await this.extractTicketNumber();

      // Fallisce esplicitamente se il numero ticket non è stato recuperato
      if (!ticketNumber || ticketNumber === 'TICKET_NUMBER_NOT_FOUND') {
        await takeScreenshot(this.page, 'error_ticket_not_found');
        throw new Error(
          'TICKET NON CREATO — numero ticket non recuperato.\n' +
          'Possibili cause:\n' +
          '  • Il dialog di conferma non è stato cliccato\n' +
          '  • La risposta Ajax non contiene il campo "codice"\n' +
          '  • Errore di validazione del form (controlla screenshot 04_pre_submit)\n' +
          'Controlla gli screenshot in src/output/screenshots/'
        );
      }

      saveTicketNumber(ticketNumber, {
        'Scenario': data.codiceScenario,
        'TAG':      data.tag || '',
        'Ambiente': data.ambiente,
        'Sistema':  data.sistema,
        'Priorita': data.priorita,
        'BID':      failureData?.bid || '',
      });
      appendTicketRecord(ticketNumber, data);

      logger.info('===========================================');
      logger.info(`TICKET CREATO: ${ticketNumber}`);
      logger.info('===========================================');

      // Screenshot finale — solo quando il ticket è stato creato con successo
      await takeScreenshot(this.page, `TICKET_${ticketNumber}`);

      // Riga JSON strutturata — parsata dal server GUI per lo storico categorizzato
      // NON modificare il formato: il server cerca la stringa "TICKET_EVENT:{"
      logger.info('TICKET_EVENT:' + JSON.stringify({
        ticketNumber,
        codiceScenario:      data.codiceScenario,
        tag:                 data.tag                     || '',
        ambiente:            data.ambiente                || '',
        sistema:             data.sistema                 || '',
        resultDescription:   failureData?.resultDescription || '',
        bid:                 failureData?.bid             || '',
        ultimoStepKO:        failureData?.ultimoStepKO   || '',
        ultimoStepOK:        failureData?.ultimoStepOK   || '',
        executionScenarioId: failureData?.executionScenarioId || '',
        executionItemId:     failureData?.executionItemId || '',  // usato per screenshot API
      }));

      return ticketNumber;
    } catch (err) {
      logger.error(`ERRORE CRITICO: ${err}`);
      await takeScreenshot(this.page, 'error_critical');
      throw err;
    }
  }
}
