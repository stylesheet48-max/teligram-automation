#!/usr/bin/env node
// Local environment loader/validator for LinkFlow Bot.
//
// The Telegram Serverless runtime cannot read files or environment variables;
// this Node-only script is used for local development, pre-deployment checks
// and tests. It loads `.env` (falling back to `.env.example` only with
// --example), validates it through the same schema as the runtime config
// module, prints a secret-free report, and exits non-zero on validation errors.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText, validateConfigEnvironment, describeConfigSchema } from '../tgcloud/lib/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const useExample = args.includes('--example');
const jsonMode = args.includes('--json');
const envFile = path.join(root, useExample ? '.env.example' : '.env');

if (!fs.existsSync(envFile)) {
  const message = `${path.basename(envFile)} was not found. Copy .env.example to .env and fill in the required values.`;
  if (jsonMode) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
  else console.error(`❌ ${message}`);
  process.exit(1);
}

const text = fs.readFileSync(envFile, 'utf8');
const parsed = parseEnvText(text);
const known = new Map(describeConfigSchema().map((item) => [item.key, item]));
const unknownKeys = Object.keys(parsed).filter((key) => !known.has(key));
const result = validateConfigEnvironment(parsed);
const report = {
  ok: result.errors.length === 0 && unknownKeys.length === 0,
  file: path.basename(envFile),
  errors: result.errors,
  unknownKeys,
  warnings: result.warnings,
  keys: describeConfigSchema().map((schema) => {
    const error = result.errors.find((item) => item.key === schema.key);
    if (schema.secret) {
      const status = result.secretStatus[schema.key] || { configured: false };
      return { key: schema.key, secret: true, configured: Boolean(status.configured), valid: !error, error: error ? error.message : null };
    }
    return {
      key: schema.key,
      secret: false,
      configured: result.publicValues[schema.key] !== null && result.publicValues[schema.key] !== undefined && result.publicValues[schema.key] !== '',
      value: result.publicValues[schema.key],
      valid: !error,
      error: error ? error.message : null,
    };
  }),
};

if (jsonMode) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`LinkFlow environment validation (${report.file})`);
  for (const key of report.keys) {
    const mark = key.valid ? '✓' : '✗';
    const state = key.secret
      ? (key.configured ? 'configured (hidden)' : 'not configured')
      : `${key.configured ? 'set' : 'not set'}${key.value !== null && key.value !== undefined && key.value !== '' ? ` = ${String(key.value)}` : ''}`;
    console.log(`  ${mark} ${key.key}: ${state}${key.error ? ` — ${key.error}` : ''}`);
  }
  if (unknownKeys.length) console.log(`  ⚠ Unknown keys ignored by the app: ${unknownKeys.join(', ')}`);
}
if (!report.ok) {
  if (!jsonMode) console.error('❌ Environment configuration is invalid.');
  process.exit(1);
}
if (!jsonMode) console.log('✅ Environment configuration is valid.');
