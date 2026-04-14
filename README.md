# 🤖 TIM T-PORTAL — Playwright Automation

Progetto Playwright E2E enterprise per la creazione automatica di ticket sul portale interno TIM.

---

## 📁 Struttura del Progetto

```
tim-tportal-automation/
├── src/
│   ├── pages/
│   │   ├── loginPage.ts       ← POM: Login e selezione gruppo
│   │   ├── ticketPage.ts      ← POM: Creazione ticket (form completo)
│   │   └── utils.ts           ← Helper: logging, screenshot, CSV, safe actions
│   ├── tests/
│   │   └── createTicket.test.ts  ← Test principale
│   ├── config/
│   │   └── settings.ts        ← Configurazione centralizzata
│   ├── data/
│   │   └── input.csv          ← Dati di input per i ticket
│   └── output/
│       ├── ticket_number.txt  ← Output: numeri ticket creati
│       ├── automation.log     ← Log di esecuzione
│       └── screenshots/       ← Screenshot step-by-step e failure
├── .github/workflows/
│   └── playwright.yml         ← Pipeline CI/CD GitHub Actions
├── playwright.config.ts       ← Configurazione Playwright
├── package.json
├── tsconfig.json
├── .env.example               ← Template variabili d'ambiente
└── README.md
```

---

## ⚙️ Prerequisiti

| Tool | Versione minima |
|------|----------------|
| Node.js | ≥ 18.x |
| npm | ≥ 9.x |
| Accesso VPN TIM | Richiesto per raggiungere il portale interno |

---

## 🚀 Installazione

```bash
# 1. Clona o copia il progetto
cd tim-tportal-automation

# 2. Installa le dipendenze npm
npm install

# 3. Installa il browser Chromium (Playwright)
npm run install:browsers

# 4. (Opzionale) Crea il file .env per le credenziali
cp .env.example .env
# Modifica .env con username e password reali
```

---

## 📊 Configurazione Input CSV

Il file `src/data/input.csv` guida l'automazione. Ogni riga = un ticket.

```csv
username,password,sistemi,ambiente,sistema,attivita,priorita,oggetto,descrizione,telefono,allegato
X0231744,@T3st4ut0.26!,Sistemi CCC,EVO2,DBSS-CHF,Attività estemporanee,DISSERVIZIO BLOCCANTE PER TEST AUTOMATION,OGGETTO TICKET,"Descrizione\nmultiriga",3899759540,
```

### Valori validi per i campi dropdown

| Campo | Valori accettati |
|-------|-----------------|
| `sistemi` | `Sistemi CCC` |
| `ambiente` | `EVO2`, `EVO3`, *(verifica nel portale)* |
| `sistema` | `DBSS-CHF`, *(verifica nel portale)* |
| `attivita` | `Attività estemporanee`, *(verifica nel portale)* |
| `priorita` | `DISSERVIZIO BLOCCANTE PER TEST AUTOMATION`, `DISSERVIZIO NON BLOCCANTE` |
| `allegato` | Path assoluto al file, oppure vuoto per skip |

---

## ▶️ Esecuzione

```bash
# Test completo (headed — finestra visibile, consigliato la prima volta)
npm run test:headed

# Test headless (per CI/CD o esecuzione in background)
npm test

# Modalità debug step-by-step con Playwright Inspector
npm run test:debug

# Apri il report HTML dopo l'esecuzione
npm run test:report
```

---

## 📤 Output

Dopo ogni esecuzione trovi:

### `src/output/ticket_number.txt`
```
=== TIM T-PORTAL — Ticket Creato ===
Timestamp:     2024-10-15T09:23:41.000Z
Numero Ticket: 123456
Oggetto        : TEST AUTOMATION TIM - KO PROBLEMA INTERNAL SERVER ERROR
Ambiente       : EVO2
Sistema        : DBSS-CHF
Priorità       : DISSERVIZIO BLOCCANTE PER TEST AUTOMATION
=====================================
```

### `src/output/automation.log`
Log dettagliato con timestamp, livello e step eseguiti.

### `src/output/screenshots/`
Screenshot automatici ad ogni step principale + in caso di errore.

### `playwright-report/`
Report HTML interattivo con timeline, video e trace dei test.

---

## 🔧 Configurazione Avanzata

Modifica `src/config/settings.ts` per personalizzare:

```typescript
headless: false,          // true per CI/CD
retries: 1,               // Retry automatici in caso di flakiness
timeouts: {
  test:       120_000,    // Timeout totale test
  action:      15_000,    // Timeout per click/fill
  navigation:  30_000,    // Timeout navigazione
  iframe:      20_000,    // Timeout attesa iframe
}
```

---

## ⚠️ Adattamenti Post-Prima Esecuzione

Il portale TIM potrebbe avere selettori leggermente diversi da quelli registrati. Dopo la prima esecuzione:

### 1. Verifica il selettore dell'iframe
```typescript
// In utils.ts — getMainFrame()
// Adatta il selettore se l'iframe ha name/id specifico:
return page.frameLocator('iframe[name="mainFrame"]');
// oppure
return page.frameLocator('#contentIframe');
```

### 2. Adatta l'estrazione del numero ticket
```typescript
// In ticketPage.ts — extractTicketNumber()
// Dopo il submit, usa DevTools per trovare il selettore esatto:
// F12 → Inspector → cerca il numero ticket nel DOM
// Poi aggiorna settings.selectors.ticket.ticketNumber
```

### 3. Adatta il pulsante di submit
```typescript
// Il form potrebbe avere "Invia", "Conferma", "Salva", "Submit"
// Verifica in ticketPage.ts → submitTicket()
```

---

## 🐛 Debug e Troubleshooting

### Problema: iframe non trovato
```bash
# Avvia in modalità headed e apri DevTools
npm run test:headed
# F12 → Elements → cerca <iframe> e copia il selettore
```

### Problema: dropdown non selezionabile
```bash
# Il portale potrebbe usare select2 o componenti custom
# Apri il debug e inspeziona il DOM del dropdown
npm run test:debug
```

### Problema: certificato SSL non valido
```typescript
// Già gestito in playwright.config.ts con:
ignoreHTTPSErrors: true
```

### Problema: timeout per rete lenta
```typescript
// Aumenta i timeout in settings.ts
timeouts: {
  navigation: 60_000,
  action:     30_000,
}
```

---

## 🔄 CI/CD

### GitHub Actions
Il file `.github/workflows/playwright.yml` configura:
- Esecuzione schedulata (lunedì–venerdì 08:00)
- Trigger manuale con scelta dell'ambiente
- Caricamento automatico report e screenshot come artifact

### Prerequisiti CI
1. Aggiungi i **Secret** nel repository GitHub:
   - `TIM_USERNAME` → il tuo username
   - `TIM_PASSWORD` → la tua password
2. Per accesso alla rete interna TIM: usa un **self-hosted runner** sulla rete aziendale

### GitLab CI
Vedi i commenti in `.github/workflows/playwright.yml` per l'equivalente GitLab.

---

## 🏗️ Miglioramenti Architetturali Consigliati

| Miglioramento | Beneficio |
|---|---|
| **Env variables** invece di CSV per le credenziali | Sicurezza — nessuna password in chiaro su disco |
| **Retry a livello test** (già configurato `retries: 1`) | Robustezza su flakiness di rete |
| **Parallel workers** su ambienti diversi | Velocità (attualmente disabilitato: `workers: 1`) |
| **API call per verifica ticket** | Validazione numero ticket più affidabile |
| **Notifiche Teams/Slack** in caso di failure | Alerting immediato |
| **Database SQLite** per storico ticket | Tracciabilità su più run |
| **Report Allure** | Reporting enterprise-grade |
| **Docker container** con Playwright pre-installato | Portabilità e riproducibilità |

---

## 📞 Supporto

Per problemi specifici al portale TIM T-PORTAL:
- Verifica VPN attiva
- Controlla le credenziali nel file `.env`
- Esegui in modalità `--headed` per vedere visivamente cosa accade
- Controlla i log in `src/output/automation.log`
- Controlla gli screenshot in `src/output/screenshots/`
