/**
 * credentials.ts
 * Credenziali e configurazioni remote caricate dal file .env.
 */

import * as dotenv from 'dotenv';
import * as path   from 'path';
import * as fs     from 'fs';

const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
} else {
  console.warn(`⚠️  File .env non trovato: ${envPath}`);
}

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val || val.trim() === '') {
    throw new Error(`Variabile d'ambiente obbligatoria mancante: ${name}`);
  }
  return val.trim();
}

// ── Portale TIM ──────────────────────────────────────────────────────────────
export const credentials = {
  username: requireEnv('TIM_USERNAME'),
  password: requireEnv('TIM_PASSWORD'),
};

// ── API E2E Results ───────────────────────────────────────────────────────────
export const apiConfig = {
  baseUrl: requireEnv('E2E_API_BASE'),  // https://mdc.telecomitalia.local:8443/e2e
};

// ── Screenshot API ────────────────────────────────────────────────────────────
// GET https://mdc.telecomitalia.local/files/ccc/images/screenshots/{executionItemId}.png
// Non richiede credenziali — accesso diretto via HTTP (certificati self-signed)
