// Local server for LinkFlow Bot (AI Studio preview & Termux localhost).
// Runs a single process on port 3000 (0.0.0.0) serving:
//  - the existing React + Vite Mini App dashboard (dashboard/)
//  - /__linkflow_preview_bridge.js (from scripts/preview-bridge.js):
//      * One-time Setup Wizard (like a PHP installer) when .auth.json is missing
//      * Login lock screen once setup is complete
//      * Telegram.WebApp.Serverless.call bridge for standalone browsers
//  - /api/setup/status & /api/setup/complete (locked permanently after setup)
//  - /api/auth/status, /api/auth/login, /api/auth/logout
//  - /api/endpoint/:name backed by the real tgcloud/endpoints/* modules and
//    the in-memory node:sqlite SDK mock.

import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD_DIR = path.join(ROOT, 'dashboard');
const ENDPOINTS_DIR = path.join(ROOT, 'tgcloud', 'endpoints');
const BRIDGE_FILE = path.join(ROOT, 'scripts', 'preview-bridge.js');
const ENV_FILE = path.join(ROOT, '.env');
const AUTH_FILE = path.join(ROOT, '.auth.json');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const MAX_BODY_BYTES = 1024 * 1024;
const FALLBACK_OWNER_ID = '1001';
const FALLBACK_OWNER_USERNAME = 'linkflow_owner';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 60 * 1000;

const TELEGRAM_ID_RE = /^[1-9]\d{0,19}$/;
const CHAT_ID_RE = /^-\d{4,20}$/;
const TOKEN_RE = /^[\x21-\x7e]{8,512}$/;
const SELECTION_MODES = new Set(['manual', 'single', 'automatic']);
const PROVIDERS = new Set(['', 'gplinks', 'shrinkme']);

const sessions = new Map();
const loginAttempts = new Map();

function readEnvMap() {
  const out = {};
  if (!fs.existsSync(ENV_FILE)) return out;
  try {
    const lines = fs.readFileSync(ENV_FILE, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      out[key] = val;
    }
  } catch (err) {
    console.error('[preview] Failed to read .env:', err.message);
  }
  return out;
}

function cleanEnvValue(value) {
  return String(value ?? '').replace(/[\r\n\0]/g, '').trim();
}

function writeEnvMap(values) {
  const existing = readEnvMap();
  const merged = {
    APP_ENV: existing.APP_ENV || 'development',
    DEFAULT_PROVIDER: '',
    DESTINATION_GROUP_ID: '',
    GPLINKS_API_TOKEN: existing.GPLINKS_API_TOKEN || '',
    GPLINKS_ENABLED: 'false',
    INITIAL_OWNER_TELEGRAM_ID: '',
    PROVIDER_SELECTION_MODE: 'manual',
    SHRINKME_API_TOKEN: existing.SHRINKME_API_TOKEN || '',
    SHRINKME_ENABLED: 'false',
    SOURCE_GROUP_ID: '',
    ...existing,
    ...values,
  };
  const orderedKeys = Object.keys(merged).sort();
  const content = orderedKeys.map((k) => `${k}=${cleanEnvValue(merged[k])}`).join('\n') + '\n';
  fs.writeFileSync(ENV_FILE, content, { mode: 0o600 });
}

function loadPasswordConfig() {
  if (typeof process.env.DASHBOARD_PASSWORD === 'string' && process.env.DASHBOARD_PASSWORD.trim()) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(process.env.DASHBOARD_PASSWORD.trim(), salt, 64).toString('hex');
    return { algorithm: 'scrypt', salt, hash };
  }
  if (!fs.existsSync(AUTH_FILE)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    if (
      parsed
      && parsed.algorithm === 'scrypt'
      && typeof parsed.salt === 'string'
      && /^[a-f0-9]{16,128}$/i.test(parsed.salt)
      && typeof parsed.hash === 'string'
      && /^[a-f0-9]{64,256}$/i.test(parsed.hash)
    ) {
      return parsed;
    }
  } catch (err) {
    console.error('[preview] Failed to read .auth.json:', err.message);
  }
  return null;
}

let authConfig = loadPasswordConfig();
let activeOwnerId = (() => {
  const env = readEnvMap();
  return TELEGRAM_ID_RE.test(env.INITIAL_OWNER_TELEGRAM_ID || '') ? env.INITIAL_OWNER_TELEGRAM_ID : FALLBACK_OWNER_ID;
})();

function isSetupRequired() {
  return !authConfig;
}

function isAuthRequired() {
  return Boolean(authConfig);
}

function verifyPassword(candidate) {
  if (!authConfig) return false;
  if (typeof candidate !== 'string' || !candidate) return false;
  try {
    const expected = Buffer.from(authConfig.hash, 'hex');
    const actual = crypto.scryptSync(candidate, authConfig.salt, expected.length);
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function savePasswordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  const record = {
    algorithm: 'scrypt',
    salt,
    hash,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(AUTH_FILE, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  authConfig = record;
}

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return '';
  const match = /^Bearer\s+([a-f0-9]{32,128})$/i.exec(header.trim());
  return match ? match[1] : '';
}

function isSessionValid(token) {
  if (!isAuthRequired()) return false;
  if (!token) return false;
  const entry = sessions.get(token);
  if (!entry) return false;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function createSession() {
  const now = Date.now();
  for (const [k, v] of sessions.entries()) {
    if (v.expiresAt <= now) sessions.delete(k);
  }
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = now + SESSION_TTL_MS;
  sessions.set(token, { expiresAt });
  return { token, expiresAt: new Date(expiresAt).toISOString() };
}

function getClientKey(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'local';
}

function getLoginRateState(clientKey) {
  const now = Date.now();
  const state = loginAttempts.get(clientKey);
  if (!state) return { failures: 0, locked: false, retryAfter: 0 };
  if (state.lockedUntil && state.lockedUntil > now) {
    return { failures: state.failures, locked: true, retryAfter: Math.ceil((state.lockedUntil - now) / 1000) };
  }
  if (state.lockedUntil && state.lockedUntil <= now) {
    loginAttempts.delete(clientKey);
    return { failures: 0, locked: false, retryAfter: 0 };
  }
  return { failures: state.failures, locked: false, retryAfter: 0 };
}

function recordLoginFailure(clientKey) {
  const now = Date.now();
  const current = getLoginRateState(clientKey);
  const failures = current.failures + 1;
  if (failures >= MAX_LOGIN_ATTEMPTS) {
    const lockedUntil = now + LOGIN_LOCKOUT_MS;
    loginAttempts.set(clientKey, { failures: 0, lockedUntil });
    return { locked: true, retryAfter: Math.ceil(LOGIN_LOCKOUT_MS / 1000), remaining: 0 };
  }
  loginAttempts.set(clientKey, { failures, lockedUntil: 0 });
  return { locked: false, retryAfter: 0, remaining: MAX_LOGIN_ATTEMPTS - failures };
}

function safeSetupDefaults() {
  const env = readEnvMap();
  return {
    ownerTelegramId: TELEGRAM_ID_RE.test(env.INITIAL_OWNER_TELEGRAM_ID || '') ? env.INITIAL_OWNER_TELEGRAM_ID : '',
    sourceGroupId: CHAT_ID_RE.test(env.SOURCE_GROUP_ID || '') ? env.SOURCE_GROUP_ID : '',
    destinationGroupId: CHAT_ID_RE.test(env.DESTINATION_GROUP_ID || '') ? env.DESTINATION_GROUP_ID : '',
    defaultProvider: PROVIDERS.has(env.DEFAULT_PROVIDER || '') ? (env.DEFAULT_PROVIDER || '') : '',
    providerSelectionMode: SELECTION_MODES.has(env.PROVIDER_SELECTION_MODE || '') ? (env.PROVIDER_SELECTION_MODE || 'manual') : 'manual',
    hasGplinksToken: Boolean(env.GPLINKS_API_TOKEN && env.GPLINKS_API_TOKEN.length >= 8),
    hasShrinkmeToken: Boolean(env.SHRINKME_API_TOKEN && env.SHRINKME_API_TOKEN.length >= 8),
    gplinksEnabled: env.GPLINKS_ENABLED === 'true',
    shrinkmeEnabled: env.SHRINKME_ENABLED === 'true',
  };
}

const ALLOWED_ENDPOINTS = new Map();
for (const entry of fs.readdirSync(ENDPOINTS_DIR)) {
  if (!entry.endsWith('.js')) continue;
  const name = entry.slice(0, -3);
  if (/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
    ALLOWED_ENDPOINTS.set(name, path.join(ENDPOINTS_DIR, entry));
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        if (!text) return resolve({});
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return resolve({});
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function previewContext() {
  return {
    initData: {
      user: {
        id: Number(activeOwnerId),
        username: FALLBACK_OWNER_USERNAME,
        first_name: 'Owner',
      },
    },
    update: {},
  };
}

function validateSetupInput(body) {
  const existingEnv = readEnvMap();
  const ownerTelegramId = cleanEnvValue(body.ownerTelegramId);
  if (!TELEGRAM_ID_RE.test(ownerTelegramId)) {
    return { error: 'Owner Telegram ID must be a valid positive number (from @userinfobot).' };
  }
  const password = typeof body.password === 'string' ? body.password : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : password;
  if (password.length < 4 || password.length > 128) {
    return { error: 'Login password must be between 4 and 128 characters.' };
  }
  if (password !== confirmPassword) {
    return { error: 'Password confirmation does not match.' };
  }
  const sourceGroupId = cleanEnvValue(body.sourceGroupId);
  if (sourceGroupId && !CHAT_ID_RE.test(sourceGroupId)) {
    return { error: 'Source Group ID must be a negative number (e.g. -5272756412 or -100...).' };
  }
  const destinationGroupId = cleanEnvValue(body.destinationGroupId);
  if (destinationGroupId && !CHAT_ID_RE.test(destinationGroupId)) {
    return { error: 'Destination Channel/Group ID must be a negative number (e.g. -100...).' };
  }
  const providerSelectionMode = cleanEnvValue(body.providerSelectionMode || 'manual');
  if (!SELECTION_MODES.has(providerSelectionMode)) {
    return { error: 'Provider selection mode must be manual, single, or automatic.' };
  }
  const defaultProvider = cleanEnvValue(body.defaultProvider || '');
  if (!PROVIDERS.has(defaultProvider)) {
    return { error: 'Default provider must be shrinkme, gplinks, or empty.' };
  }
  const shrinkmeApiToken = cleanEnvValue(body.shrinkmeApiToken) || existingEnv.SHRINKME_API_TOKEN || '';
  if (shrinkmeApiToken && !TOKEN_RE.test(shrinkmeApiToken)) {
    return { error: 'ShrinkMe API token must be 8–512 visible non-whitespace characters.' };
  }
  const gplinksApiToken = cleanEnvValue(body.gplinksApiToken) || existingEnv.GPLINKS_API_TOKEN || '';
  if (gplinksApiToken && !TOKEN_RE.test(gplinksApiToken)) {
    return { error: 'GPLinks API token must be 8–512 visible non-whitespace characters.' };
  }
  const shrinkmeEnabled = Boolean(body.shrinkmeEnabled) && Boolean(shrinkmeApiToken);
  const gplinksEnabled = Boolean(body.gplinksEnabled) && Boolean(gplinksApiToken);

  return {
    data: {
      ownerTelegramId,
      password,
      sourceGroupId,
      destinationGroupId,
      providerSelectionMode,
      defaultProvider,
      shrinkmeApiToken,
      gplinksApiToken,
      shrinkmeEnabled,
      gplinksEnabled,
    },
  };
}

async function main() {
  const vite = await createViteServer({
    configFile: path.join(DASHBOARD_DIR, 'vite.config.js'),
    appType: 'custom',
    resolve: {
      alias: [
        { find: /^sdk\/db$/, replacement: path.join(ROOT, 'tests', 'mocks', 'sdk-db.js') },
        { find: /^sdk$/, replacement: path.join(ROOT, 'tests', 'mocks', 'sdk.js') },
      ],
    },
    server: {
      middlewareMode: true,
      host: HOST,
      port: PORT,
      allowedHosts: true,
      hmr: false,
    },
  });

  const sdkMod = await vite.ssrLoadModule('/../tests/mocks/sdk.js');
  const sdkDbMod = await vite.ssrLoadModule('/../tests/mocks/sdk-db.js');
  const schemaMod = await vite.ssrLoadModule('/../tgcloud/schema.js');
  const repoMod = await vite.ssrLoadModule('/../tgcloud/lib/repository.js');

  const { db } = sdkMod;
  const { eq } = sdkDbMod;
  const { admins, groups } = schemaMod;

  async function seedFromEnv(env) {
    const ownerId = TELEGRAM_ID_RE.test(env.INITIAL_OWNER_TELEGRAM_ID || '') ? env.INITIAL_OWNER_TELEGRAM_ID : FALLBACK_OWNER_ID;
    activeOwnerId = ownerId;
    const now = new Date();
    const existingOwner = await db.select().from(admins).where(eq(admins.telegramId, ownerId)).get();
    if (!existingOwner) {
      await db.insert(admins).values({
        telegramId: ownerId,
        username: FALLBACK_OWNER_USERNAME,
        role: 'owner',
        status: 'active',
        createdAt: now,
        updatedAt: now,
      }).run();
    }
    if (CHAT_ID_RE.test(env.SOURCE_GROUP_ID || '')) {
      const existingSrc = await db.select().from(groups).where(eq(groups.telegramGroupId, env.SOURCE_GROUP_ID)).get();
      if (!existingSrc) {
        await db.insert(groups).values({
          telegramGroupId: env.SOURCE_GROUP_ID,
          groupName: 'Source Group',
          groupType: 'source',
          status: 'active',
          lastCheckedAt: null,
          createdAt: now,
          updatedAt: now,
        }).run();
      }
    }
    if (CHAT_ID_RE.test(env.DESTINATION_GROUP_ID || '')) {
      const existingDest = await db.select().from(groups).where(eq(groups.telegramGroupId, env.DESTINATION_GROUP_ID)).get();
      if (!existingDest) {
        await db.insert(groups).values({
          telegramGroupId: env.DESTINATION_GROUP_ID,
          groupName: 'Destination Channel',
          groupType: 'destination',
          status: 'active',
          lastCheckedAt: null,
          createdAt: now,
          updatedAt: now,
        }).run();
      }
    }
    await repoMod.ensureDefaultProviders();
  }

  await seedFromEnv(readEnvMap());

  const endpointCache = new Map();

  async function loadEndpoint(name) {
    if (endpointCache.has(name)) return endpointCache.get(name);
    const mod = await vite.ssrLoadModule(`/../tgcloud/endpoints/${name}.js`);
    const fn = mod && mod.default;
    if (typeof fn !== 'function') {
      throw new Error(`Endpoint module "${name}" does not export a default handler.`);
    }
    endpointCache.set(name, fn);
    return fn;
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, mode: 'preview', setupRequired: isSetupRequired(), authRequired: isAuthRequired() });
    }

    if (pathname === '/api/setup/status' && req.method === 'GET') {
      if (!isSetupRequired()) {
        return sendJson(res, 200, { setupRequired: false });
      }
      return sendJson(res, 200, {
        setupRequired: true,
        defaults: safeSetupDefaults(),
      });
    }

    if (pathname === '/api/setup/complete' && req.method === 'POST') {
      if (!isSetupRequired()) {
        return sendJson(res, 403, {
          ok: false,
          error: 'Setup is already complete. Delete .auth.json and restart to re-run setup.',
        });
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { ok: false, error: err.message });
      }
      const checked = validateSetupInput(body);
      if (checked.error) {
        return sendJson(res, 400, { ok: false, error: checked.error });
      }
      const d = checked.data;
      try {
        writeEnvMap({
          INITIAL_OWNER_TELEGRAM_ID: d.ownerTelegramId,
          SOURCE_GROUP_ID: d.sourceGroupId,
          DESTINATION_GROUP_ID: d.destinationGroupId,
          PROVIDER_SELECTION_MODE: d.providerSelectionMode,
          DEFAULT_PROVIDER: d.defaultProvider,
          SHRINKME_API_TOKEN: d.shrinkmeApiToken,
          SHRINKME_ENABLED: d.shrinkmeEnabled ? 'true' : 'false',
          GPLINKS_API_TOKEN: d.gplinksApiToken,
          GPLINKS_ENABLED: d.gplinksEnabled ? 'true' : 'false',
        });
        savePasswordHash(d.password);
        await seedFromEnv(readEnvMap());
        const session = createSession();
        return sendJson(res, 200, { ok: true, ...session });
      } catch (err) {
        console.error('[preview] Setup failed:', err);
        return sendJson(res, 500, { ok: false, error: 'Failed to save setup configuration.' });
      }
    }

    if (pathname === '/api/auth/status' && req.method === 'GET') {
      if (isSetupRequired()) {
        return sendJson(res, 200, {
          setupRequired: true,
          required: true,
          authenticated: false,
        });
      }
      const token = extractBearerToken(req);
      return sendJson(res, 200, {
        setupRequired: false,
        required: isAuthRequired(),
        authenticated: isSessionValid(token),
      });
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      if (isSetupRequired()) {
        return sendJson(res, 403, { ok: false, error: 'Complete one-time setup first.' });
      }
      const clientKey = getClientKey(req);
      const rate = getLoginRateState(clientKey);
      if (rate.locked) {
        return sendJson(res, 429, {
          ok: false,
          error: `Too many wrong attempts. Try again in ${rate.retryAfter} seconds.`,
        });
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { ok: false, error: err.message });
      }
      if (!verifyPassword(body.password)) {
        const next = recordLoginFailure(clientKey);
        if (next.locked) {
          return sendJson(res, 429, {
            ok: false,
            error: `Too many wrong attempts. Try again in ${next.retryAfter} seconds.`,
          });
        }
        return sendJson(res, 401, {
          ok: false,
          error: `Incorrect password. ${next.remaining} attempt(s) remaining.`,
        });
      }
      loginAttempts.delete(clientKey);
      const session = createSession();
      return sendJson(res, 200, { ok: true, ...session });
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const token = extractBearerToken(req);
      if (token) sessions.delete(token);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/__linkflow_preview_bridge.js' && req.method === 'GET') {
      const bridgeCode = fs.readFileSync(BRIDGE_FILE, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      return res.end(bridgeCode);
    }

    if (pathname.startsWith('/api/endpoint/') && req.method === 'POST') {
      if (isSetupRequired()) {
        return sendJson(res, 403, {
          ok: false,
          error: {
            type: 'FORBIDDEN',
            message: 'Complete one-time setup before accessing the dashboard.',
            parameters: { code: 'SETUP_REQUIRED' },
          },
        });
      }
      if (!isSessionValid(extractBearerToken(req))) {
        return sendJson(res, 401, {
          ok: false,
          error: {
            type: 'UNAUTHORIZED',
            message: 'Login password required.',
            parameters: { code: 'AUTH_REQUIRED' },
          },
        });
      }
      const rawName = pathname.slice('/api/endpoint/'.length);
      let name = '';
      try {
        name = decodeURIComponent(rawName);
      } catch {
        return sendJson(res, 400, {
          ok: false,
          error: { type: 'ENDPOINT_ERROR', message: 'Invalid endpoint name.', parameters: { code: 'INVALID_INPUT' } },
        });
      }
      if (!ALLOWED_ENDPOINTS.has(name)) {
        return sendJson(res, 404, {
          ok: false,
          error: { type: 'ENDPOINT_ERROR', message: `Unknown endpoint "${name}".`, parameters: { code: 'NOT_FOUND' } },
        });
      }
      let input;
      try {
        input = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, err.status || 400, {
          ok: false,
          error: { type: 'ENDPOINT_ERROR', message: err.message, parameters: { code: 'INVALID_INPUT' } },
        });
      }
      try {
        const handler = await loadEndpoint(name);
        const result = await handler(input, previewContext());
        return sendJson(res, 200, { ok: true, result });
      } catch (err) {
        if (err && (err.name === 'EndpointError' || (err.parameters && typeof err.parameters === 'object'))) {
          return sendJson(res, 400, {
            ok: false,
            error: {
              type: 'ENDPOINT_ERROR',
              message: err.description || err.message || 'Request failed.',
              parameters: err.parameters || {},
            },
          });
        }
        console.error(`[preview] Endpoint ${name} failed:`, err);
        return sendJson(res, 500, {
          ok: false,
          error: {
            type: 'INTERNAL',
            message: 'An unexpected error occurred.',
            parameters: { code: 'INTERNAL_ERROR' },
          },
        });
      }
    }

    // Serve Vite dev assets and fallback to transformed index.html for SPA routes.
    vite.middlewares(req, res, async () => {
      try {
        const indexPath = path.join(DASHBOARD_DIR, 'index.html');
        let html = fs.readFileSync(indexPath, 'utf8');
        const cdnScriptTag = /<script\s+[^>]*src=["']https:\/\/telegram\.org\/js\/telegram-web-app\.js["'][^>]*><\/script>/i;
        if (cdnScriptTag.test(html)) {
          html = html.replace(
            cdnScriptTag,
            '<script id="tg-web-app-script" src="/__linkflow_preview_bridge.js"></script>',
          );
        } else {
          html = html.replace(
            '</head>',
            '    <script id="tg-web-app-script" src="/__linkflow_preview_bridge.js"></script>\n  </head>',
          );
        }
        const transformed = await vite.transformIndexHtml(req.url || '/', html);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(transformed);
      } catch (err) {
        vite.ssrFixStacktrace(err);
        console.error('[preview] Failed to serve index.html:', err);
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal server error');
      }
    });
  });

  server.listen(PORT, HOST, () => {
    const modeLabel = isSetupRequired() ? 'FIRST-TIME SETUP WIZARD READY' : 'password lock ENABLED';
    console.log(`[LinkFlow] Preview server listening on http://${HOST}:${PORT} (in-memory SQLite mock, ${modeLabel})`);
  });

  const shutdown = () => {
    server.close(() => {
      vite.close().finally(() => process.exit(0));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[LinkFlow] Failed to start server:', err);
  process.exit(1);
});
