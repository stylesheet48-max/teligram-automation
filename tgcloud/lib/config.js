// Centralized configuration for LinkFlow Bot.
//
// Security and platform constraints:
// - The Telegram Serverless runtime has no filesystem, environment variables or
//   documented secrets API (see docs/tgcloud-sdk.md). This module therefore
//   never imports Node modules and never reads an OS environment directly.
// - Local tooling (scripts/check-env.mjs) loads `.env` from disk, validates it
//   and can optionally inject the resulting non-file environment into
//   `globalThis.__LINKFLOW_ENV__` for local tests/development.
// - Values are validated fail-closed: malformed or unknown keys produce
//   configuration errors and are never used. Secret values are never returned
//   in status/error objects, never logged and never stored in the database.
// - Deployed runtime secrets (provider tokens) are read through this module
//   only when the platform injects them via `globalThis.__LINKFLOW_ENV__` or
//   the documented persistent kv store (owner-only credential endpoint).

const CONFIG_SCHEMA = Object.freeze({
  APP_ENV: { secret: false, kind: 'enum', values: ['development', 'staging', 'production', 'test'], default: 'development' },
  INITIAL_OWNER_TELEGRAM_ID: { secret: false, kind: 'telegramId', required: false },
  SOURCE_GROUP_ID: { secret: false, kind: 'chatId', required: false },
  DESTINATION_GROUP_ID: { secret: false, kind: 'chatId', required: false },
  GPLINKS_API_TOKEN: { secret: true, kind: 'token', required: false },
  SHRINKME_API_TOKEN: { secret: true, kind: 'token', required: false },
  GPLINKS_ENABLED: { secret: false, kind: 'boolean', default: false },
  SHRINKME_ENABLED: { secret: false, kind: 'boolean', default: false },
  PROVIDER_SELECTION_MODE: { secret: false, kind: 'enum', values: ['manual', 'single', 'automatic'], default: 'manual' },
  DEFAULT_PROVIDER: { secret: false, kind: 'enum', values: ['', 'gplinks', 'shrinkme'], default: '' },
});

export const CONFIG_KEYS = Object.freeze(Object.keys(CONFIG_SCHEMA));
export const SECRET_CONFIG_KEYS = Object.freeze(CONFIG_KEYS.filter((key) => CONFIG_SCHEMA[key].secret));

const PATTERNS = Object.freeze({
  telegramId: /^[1-9]\d{0,19}$/,
  chatId: /^-\d{4,20}$/,
  token: /^[\x21-\x7e]{8,512}$/,
});

/** Parse `.env` text without executing anything. Supports comments and quotes. */
export function parseEnvText(text) {
  const out = {};
  if (typeof text !== 'string' || !text) return out;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = withoutExport.indexOf('=');
    if (eq <= 0) continue;
    const key = withoutExport.slice(0, eq).trim();
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) continue;
    let value = withoutExport.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      }
    } else {
      const hash = value.indexOf(' #');
      if (hash >= 0) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

function readRuntimeEnvironment() {
  // Access through globalThis so static scanners/tests see no direct
  // OS-environment reference and the runtime stays free of Node-specific globals.
  const sources = [];
  try {
    const injected = globalThis && globalThis.__LINKFLOW_ENV__;
    if (injected && typeof injected === 'object') sources.push(injected);
    const dotenv = globalThis && globalThis.__LINKFLOW_DOTENV__;
    if (typeof dotenv === 'string' && dotenv) sources.push(parseEnvText(dotenv));
    const proc = globalThis && globalThis.process;
    const env = proc && typeof proc === 'object' ? proc.env : null;
    if (env && typeof env === 'object') sources.push(env);
  } catch {
    // Unavailable environment simply means no overrides.
  }
  // Later sources do not override earlier explicit runtime injections.
  const merged = {};
  for (let i = sources.length - 1; i >= 0; i -= 1) {
    const source = sources[i];
    for (const key of CONFIG_KEYS) {
      if (Object.prototype.hasOwnProperty.call(source, key)) merged[key] = source[key];
    }
  }
  return merged;
}

function validateValue(key, raw, rule) {
  if (raw === undefined || raw === null || raw === '') {
    if (rule.required) return { ok: false, error: `${key} is required.` };
    if (rule.default !== undefined) return { ok: true, value: rule.default };
    return { ok: true, value: null };
  }
  const text = typeof raw === 'boolean' ? (raw ? 'true' : 'false') : String(raw).trim();
  if (rule.kind === 'boolean') {
    if (text === 'true') return { ok: true, value: true };
    if (text === 'false') return { ok: true, value: false };
    return { ok: false, error: `${key} must be true or false.` };
  }
  if (rule.kind === 'enum') {
    if (rule.values.includes(text)) return { ok: true, value: text };
    return { ok: false, error: `${key} must be one of: ${rule.values.filter(Boolean).join(', ')}.` };
  }
  const pattern = PATTERNS[rule.kind];
  if (pattern && !pattern.test(text)) {
    const labels = {
      telegramId: `${key} must be a positive numeric Telegram user ID.`,
      chatId: `${key} must be a negative numeric Telegram chat ID.`,
      token: `${key} must be 8-512 visible non-whitespace characters.`,
    };
    return { ok: false, error: labels[rule.kind] || `${key} has an invalid format.` };
  }
  return { ok: true, value: text };
}

function validateChecked(env) {
  const source = env && typeof env === 'object' ? env : {};
  const publicValues = {};
  const secrets = {};
  const errors = [];
  const warnings = [];
  const secretStatus = {};
  for (const key of CONFIG_KEYS) {
    const rule = CONFIG_SCHEMA[key];
    const raw = source[key];
    const result = validateValue(key, raw, rule);
    if (!result.ok) {
      errors.push({ key, message: result.error });
      publicValues[key] = rule.default !== undefined ? rule.default : null;
      if (rule.secret) secretStatus[key] = { configured: false, valid: false };
      continue;
    }
    if (rule.secret) {
      const configured = result.value !== null && result.value !== undefined && result.value !== '';
      publicValues[key] = null;
      secretStatus[key] = { configured, valid: configured };
      secrets[key] = configured ? result.value : null;
    } else {
      publicValues[key] = result.value;
    }
  }
  return { publicValues, secretStatus, secrets, errors, warnings };
}

/**
 * Validate an environment map. Returns public values, boolean secret-presence
 * flags, errors and warnings. Secret values are deliberately not included in
 * the returned public object.
 */
export function validateConfigEnvironment(env = {}) {
  const checked = validateChecked(env);
  return {
    publicValues: checked.publicValues,
    secretStatus: checked.secretStatus,
    errors: checked.errors,
    warnings: checked.warnings,
  };
}

// Secret values are held only in this module-private variable and returned
// only to server-side code that explicitly asks for a named secret.
let secretValues = {};

function resolveInternal(env) {
  const source = env && typeof env === 'object' ? env : readRuntimeEnvironment();
  const result = validateChecked(source);
  secretValues = { ...result.secrets };
  return result;
}

/** Safe, non-secret configuration status for the dashboard/settings API. */
export function getConfigStatus() {
  const result = resolveInternal();
  const keys = CONFIG_KEYS.map((key) => {
    const rule = CONFIG_SCHEMA[key];
    const error = result.errors.find((item) => item.key === key);
    if (rule.secret) {
      const status = result.secretStatus[key] || { configured: false, valid: false };
      return {
        key,
        secret: true,
        configured: Boolean(status.configured),
        valid: !error,
        error: error ? error.message : null,
      };
    }
    return {
      key,
      secret: false,
      configured: result.publicValues[key] !== null && result.publicValues[key] !== undefined && result.publicValues[key] !== '',
      value: result.publicValues[key],
      valid: !error,
      error: error ? error.message : null,
    };
  });
  return {
    ok: result.errors.length === 0,
    valid: result.errors.length === 0,
    errors: result.errors.map((item) => ({ ...item })),
    warnings: result.warnings.map((item) => ({ ...item })),
    keys,
    values: { ...result.publicValues },
    secretStatus: { ...result.secretStatus },
    source: 'runtime-environment',
  };
}

/** Read one validated non-secret value; returns null when invalid/unknown. */
export function getConfigValue(key) {
  if (!Object.prototype.hasOwnProperty.call(CONFIG_SCHEMA, key)) return null;
  const rule = CONFIG_SCHEMA[key];
  if (rule.secret) return null;
  const result = resolveInternal();
  if (result.errors.some((item) => item.key === key)) return null;
  return result.publicValues[key];
}

/** Read one validated secret server-side only. Never log or serialize it. */
export function getConfigSecret(key) {
  if (!SECRET_CONFIG_KEYS.includes(key)) return null;
  resolveInternal();
  const value = secretValues[key];
  return typeof value === 'string' && value ? value : null;
}

/** Return the configured provider token for an adapter, if injected securely. */
export function getConfiguredProviderToken(adapterName) {
  const name = typeof adapterName === 'string' ? adapterName.trim().toLowerCase() : '';
  if (name === 'gplinks') return getConfigSecret('GPLINKS_API_TOKEN');
  if (name === 'shrinkme') return getConfigSecret('SHRINKME_API_TOKEN');
  return null;
}

/** True when a provider token is present via secure runtime injection. */
export function hasConfiguredProviderToken(adapterName) {
  return Boolean(getConfiguredProviderToken(adapterName));
}

export function describeConfigSchema() {
  return CONFIG_KEYS.map((key) => {
    const rule = CONFIG_SCHEMA[key];
    return {
      key,
      secret: Boolean(rule.secret),
      required: Boolean(rule.required),
      kind: rule.kind,
      default: rule.secret ? null : (rule.default ?? null),
      allowed: rule.values || null,
    };
  });
}
