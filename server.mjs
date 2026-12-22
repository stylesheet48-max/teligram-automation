// Standalone Termux & local server for LinkFlow Bot.
// Runs a single Node.js 22+ process on 0.0.0.0:3000 with zero CLI/webhook dependencies:
//  - Persistent local SQLite database at data/linkflow.sqlite (node:sqlite)
//  - Live Telegram Bot long-polling runner (auto-starts once Bot Token is saved)
//  - One-Time Browser Setup Wizard (/api/setup/status & /api/setup/complete, locks with 403)
//  - Password-protected dashboard (salted scrypt + DB-backed SHA-256 hashed Bearer sessions)
//  - Bot control API (/api/bot/*) & dashboard endpoint dispatcher (/api/endpoint/:name)
//  - Vite middleware in dev (NODE_ENV !== 'production') or static dashboard/dist in production

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './runtime/db.js';
import {
  BOT_TOKEN_RE,
  CHAT_ID_RE,
  PROVIDER_NAMES,
  PROVIDER_TOKEN_RE,
  SELECTION_MODES,
  TELEGRAM_ID_RE,
  createRateLimiter,
  createSessionToken,
  hashPassword,
  redact,
  redactError,
  verifyPasswordHash,
} from './runtime/security.js';
import { verifyProviderToken } from './runtime/providers.js';
import { createBotManager, verifyBotToken } from './runtime/bot.js';
import { createApiDispatcher } from './runtime/api.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD_DIR = path.join(ROOT, 'dashboard');
const DIST_DIR = path.join(DASHBOARD_DIR, 'dist');
const BRIDGE_FILE = path.join(ROOT, 'scripts', 'preview-bridge.js');
const ENV_FILE = path.join(ROOT, '.env');
const LEGACY_AUTH_FILE = path.join(ROOT, '.auth.json');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const MAX_BODY_BYTES = 1024 * 1024;
const SESSION_TTL_HOURS = 12;
const IS_PROD = process.env.NODE_ENV === 'production';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function readDotEnv() {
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
    console.error('[LinkFlow] Could not read .env:', redactError(err));
  }
  return out;
}

function cleanText(val) {
  return String(val ?? '').replace(/[\r\n\0]/g, '').trim();
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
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

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return '';
  const match = /^Bearer\s+([a-f0-9]{32,128})$/i.exec(header.trim());
  return match ? match[1] : '';
}

function getClientKey(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'local';
}

function injectBridgeScript(html) {
  const cdnScriptTag = /<script\s+[^>]*src=["']https:\/\/telegram\.org\/js\/telegram-web-app\.js["'][^>]*><\/script>/i;
  if (cdnScriptTag.test(html)) {
    return html.replace(cdnScriptTag, '<script id="tg-web-app-script" src="/__linkflow_preview_bridge.js"></script>');
  }
  return html.replace('</head>', '    <script id="tg-web-app-script" src="/__linkflow_preview_bridge.js"></script>\n  </head>');
}

function bootstrapStoreFromLegacyFiles(store) {
  const env = readDotEnv();

  // Optional smooth migration of legacy .auth.json password hash into SQLite meta.
  if (!store.getMeta('auth_password_hash', null) && fs.existsSync(LEGACY_AUTH_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(LEGACY_AUTH_FILE, 'utf8'));
      if (
        parsed
        && parsed.algorithm === 'scrypt'
        && typeof parsed.salt === 'string'
        && /^[a-f0-9]{16,128}$/i.test(parsed.salt)
        && typeof parsed.hash === 'string'
        && /^[a-f0-9]{64,256}$/i.test(parsed.hash)
      ) {
        store.setMeta('auth_password_hash', parsed);
      }
    } catch {
      // Ignore invalid legacy auth file.
    }
  }

  // Optional owner/group seed from .env ONLY if DB has no owner yet.
  if (!store.getActiveOwner() && TELEGRAM_ID_RE.test(env.INITIAL_OWNER_TELEGRAM_ID || '')) {
    store.upsertOwner(env.INITIAL_OWNER_TELEGRAM_ID, 'owner');
  }
  if (!store.getActiveGroup('source') && CHAT_ID_RE.test(env.SOURCE_GROUP_ID || '')) {
    store.upsertGroup({ telegramGroupId: env.SOURCE_GROUP_ID, groupType: 'source', groupName: 'Source Group', status: 'active' });
  }
  if (!store.getActiveGroup('destination') && CHAT_ID_RE.test(env.DESTINATION_GROUP_ID || '')) {
    store.upsertGroup({ telegramGroupId: env.DESTINATION_GROUP_ID, groupType: 'destination', groupName: 'Destination Channel', status: 'active' });
  }

  // Optional bot token seed from env ONLY if DB has none yet.
  const envBotToken = (process.env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!store.getMeta('bot_token', '') && BOT_TOKEN_RE.test(envBotToken)) {
    store.setMeta('bot_token', envBotToken);
  }
}

async function main() {
  const store = openDatabase();
  bootstrapStoreFromLegacyFiles(store);

  // Optional runtime env override for DASHBOARD_PASSWORD (hashed in memory only).
  const envPasswordRaw = typeof process.env.DASHBOARD_PASSWORD === 'string' ? process.env.DASHBOARD_PASSWORD.trim() : '';
  const envPasswordHash = envPasswordRaw.length >= 4 ? hashPassword(envPasswordRaw) : null;

  const bot = createBotManager(store);
  const api = createApiDispatcher(store, bot);
  const rateLimiter = createRateLimiter({ maxAttempts: 5, lockoutMs: 60 * 1000 });

  function getActivePasswordHash() {
    return envPasswordHash || store.getMeta('auth_password_hash', null);
  }

  function isSetupRequired() {
    return !getActivePasswordHash();
  }

  function verifyRequestSession(req) {
    if (isSetupRequired()) return null;
    const raw = extractBearerToken(req);
    return store.verifySession(raw);
  }

  function issueSession(adminId) {
    const token = createSessionToken();
    const expiresAt = store.createSession(adminId, SESSION_TTL_HOURS, token);
    return { token, expiresAt };
  }

  function requireAuth(req, res) {
    if (isSetupRequired()) {
      sendJson(res, 403, {
        ok: false,
        error: {
          type: 'FORBIDDEN',
          message: 'Complete one-time setup before accessing the dashboard.',
          parameters: { code: 'SETUP_REQUIRED' },
        },
      });
      return null;
    }
    const sess = verifyRequestSession(req);
    if (!sess) {
      sendJson(res, 401, {
        ok: false,
        error: {
          type: 'UNAUTHORIZED',
          message: 'Login password required.',
          parameters: { code: 'AUTH_REQUIRED' },
        },
      });
      return null;
    }
    return sess;
  }

  function safeSetupDefaults() {
    const owner = store.getActiveOwner();
    const src = store.getActiveGroup('source');
    const dst = store.getActiveGroup('destination');
    const shrink = store.raw.prepare("SELECT api_token, enabled FROM providers WHERE provider_name = 'shrinkme'").get();
    const gp = store.raw.prepare("SELECT api_token, enabled FROM providers WHERE provider_name = 'gplinks'").get();
    const defaultId = store.getMeta('default_provider_id', null);
    let defaultProvider = '';
    if (defaultId) {
      const p = store.raw.prepare('SELECT provider_name FROM providers WHERE id = ?').get(Number(defaultId));
      if (p) defaultProvider = p.provider_name;
    }
    return {
      ownerTelegramId: owner ? String(owner.telegram_id) : '',
      sourceGroupId: src ? String(src.telegram_group_id) : '',
      destinationGroupId: dst ? String(dst.telegram_group_id) : '',
      autoPublishEnabled: store.getMeta('auto_publish_enabled', false) === true,
      defaultProvider,
      providerSelectionMode: store.getMeta('provider_selection_mode', 'manual'),
      hasBotToken: Boolean(store.getMeta('bot_token', '')),
      hasShrinkmeToken: Boolean(shrink?.api_token && shrink.api_token.length >= 8),
      hasGplinksToken: Boolean(gp?.api_token && gp.api_token.length >= 8),
      shrinkmeEnabled: Boolean(shrink?.enabled),
      gplinksEnabled: Boolean(gp?.enabled),
    };
  }

  // Setup Vite middleware only in dev mode; serve dashboard/dist in production.
  let vite = null;
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    vite = await createViteServer({
      configFile: path.join(DASHBOARD_DIR, 'vite.config.js'),
      appType: 'custom',
      server: {
        middlewareMode: true,
        host: HOST,
        port: PORT,
        allowedHosts: true,
        hmr: false,
      },
    });
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    // 1. Health check (public, non-sensitive).
    if (pathname === '/api/health' && req.method === 'GET') {
      const botSt = bot.getStatus();
      return sendJson(res, 200, {
        ok: true,
        mode: 'termux-standalone',
        setupRequired: isSetupRequired(),
        authRequired: !isSetupRequired(),
        bot: {
          configured: botSt.configured,
          running: botSt.running,
          status: botSt.status,
          botUsername: botSt.botUsername,
        },
      });
    }

    // 2. One-Time Setup Wizard status & completion (permanently locked after completion).
    if (pathname === '/api/setup/status' && req.method === 'GET') {
      if (!isSetupRequired()) {
        return sendJson(res, 200, { setupRequired: false });
      }
      return sendJson(res, 200, { setupRequired: true, defaults: safeSetupDefaults() });
    }

    if (pathname === '/api/setup/complete' && req.method === 'POST') {
      if (!isSetupRequired()) {
        return sendJson(res, 403, {
          ok: false,
          error: 'Setup is already complete and locked. To reset, remove data/linkflow.sqlite and restart.',
        });
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { ok: false, error: err.message });
      }

      const ownerTelegramId = cleanText(body.ownerTelegramId);
      if (!TELEGRAM_ID_RE.test(ownerTelegramId)) {
        return sendJson(res, 400, { ok: false, error: 'Owner Telegram ID must be a valid positive number (from @userinfobot).' });
      }
      const password = typeof body.password === 'string' ? body.password : '';
      const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : password;
      if (password.length < 4 || password.length > 128) {
        return sendJson(res, 400, { ok: false, error: 'Login password must be between 4 and 128 characters.' });
      }
      if (password !== confirmPassword) {
        return sendJson(res, 400, { ok: false, error: 'Password confirmation does not match.' });
      }

      const botToken = cleanText(body.botToken);
      if (botToken && !BOT_TOKEN_RE.test(botToken)) {
        return sendJson(res, 400, { ok: false, error: 'Telegram Bot Token format looks invalid. Copy the full token from @BotFather.' });
      }

      const sourceGroupId = cleanText(body.sourceGroupId);
      if (sourceGroupId && !CHAT_ID_RE.test(sourceGroupId)) {
        return sendJson(res, 400, { ok: false, error: 'Source Group ID must be a negative number (e.g. -1001234567890).' });
      }
      const destinationGroupId = cleanText(body.destinationGroupId);
      if (destinationGroupId && !CHAT_ID_RE.test(destinationGroupId)) {
        return sendJson(res, 400, { ok: false, error: 'Destination Channel/Group ID must be a negative number (e.g. -100...).' });
      }

      const autoPublishEnabled = Boolean(body.autoPublishEnabled);
      const providerSelectionMode = cleanText(body.providerSelectionMode || 'manual');
      if (!SELECTION_MODES.has(providerSelectionMode)) {
        return sendJson(res, 400, { ok: false, error: 'Provider selection mode must be manual, single, or automatic.' });
      }
      const defaultProvider = cleanText(body.defaultProvider || '');
      if (defaultProvider && !PROVIDER_NAMES.has(defaultProvider)) {
        return sendJson(res, 400, { ok: false, error: 'Default provider must be shrinkme, gplinks, or empty.' });
      }

      const shrinkmeApiToken = cleanText(body.shrinkmeApiToken);
      if (shrinkmeApiToken && !PROVIDER_TOKEN_RE.test(shrinkmeApiToken)) {
        return sendJson(res, 400, { ok: false, error: 'ShrinkMe API token must be 8–512 visible non-whitespace characters.' });
      }
      const gplinksApiToken = cleanText(body.gplinksApiToken);
      if (gplinksApiToken && !PROVIDER_TOKEN_RE.test(gplinksApiToken)) {
        return sendJson(res, 400, { ok: false, error: 'GPLinks API token must be 8–512 visible non-whitespace characters.' });
      }

      // Live-verify Bot Token BEFORE locking setup if user supplied one.
      let verifiedBot = null;
      if (botToken) {
        const botCheck = await verifyBotToken(botToken);
        if (!botCheck.ok) {
          return sendJson(res, 400, { ok: false, error: `Telegram Bot Token check failed: ${botCheck.error}` });
        }
        verifiedBot = botCheck.bot;
      }

      // Optional live-verification of provider tokens if user checked Enable.
      const warnings = [];
      let shrinkmeVerified = false;
      if (shrinkmeApiToken) {
        if (body.shrinkmeEnabled) {
          const chk = await verifyProviderToken('shrinkme', shrinkmeApiToken);
          if (chk.ok) shrinkmeVerified = true;
          else warnings.push(`ShrinkMe verification failed: ${chk.message} (token saved, kept disabled)`);
        }
      }
      let gplinksVerified = false;
      if (gplinksApiToken) {
        if (body.gplinksEnabled) {
          const chk = await verifyProviderToken('gplinks', gplinksApiToken);
          if (chk.ok) gplinksVerified = true;
          else warnings.push(`GPLinks verification failed: ${chk.message} (token saved, kept disabled)`);
        }
      }

      try {
        const owner = store.upsertOwner(ownerTelegramId, 'owner');
        if (sourceGroupId) {
          store.upsertGroup({ telegramGroupId: sourceGroupId, groupType: 'source', groupName: 'Source Group', status: 'active' });
        }
        if (destinationGroupId) {
          store.upsertGroup({ telegramGroupId: destinationGroupId, groupType: 'destination', groupName: 'Destination Channel', status: 'active' });
        }

        store.setMeta('auto_publish_enabled', autoPublishEnabled);
        store.setMeta('provider_selection_mode', providerSelectionMode);

        if (shrinkmeApiToken) {
          store.raw.prepare('UPDATE providers SET api_token = ?, credential_status = ?, approval_status = ?, enabled = ?, updated_at = unixepoch() WHERE provider_name = ?')
            .run(shrinkmeApiToken, shrinkmeVerified ? 'verified' : 'unverified', shrinkmeVerified ? 'approved' : 'pending', shrinkmeVerified ? 1 : 0, 'shrinkme');
        }
        if (gplinksApiToken) {
          store.raw.prepare('UPDATE providers SET api_token = ?, credential_status = ?, approval_status = ?, enabled = ?, updated_at = unixepoch() WHERE provider_name = ?')
            .run(gplinksApiToken, gplinksVerified ? 'verified' : 'unverified', gplinksVerified ? 'approved' : 'pending', gplinksVerified ? 1 : 0, 'gplinks');
        }

        if (defaultProvider) {
          const dp = store.raw.prepare('SELECT id FROM providers WHERE provider_name = ?').get(defaultProvider);
          store.setMeta('default_provider_id', dp ? dp.id : null);
        } else if (shrinkmeVerified) {
          const dp = store.raw.prepare("SELECT id FROM providers WHERE provider_name = 'shrinkme'").get();
          store.setMeta('default_provider_id', dp ? dp.id : null);
        } else if (gplinksVerified) {
          const dp = store.raw.prepare("SELECT id FROM providers WHERE provider_name = 'gplinks'").get();
          store.setMeta('default_provider_id', dp ? dp.id : null);
        }

        // Save password hash LAST — permanently locks /api/setup/complete.
        store.setMeta('auth_password_hash', hashPassword(password));
        store.logActivity({ adminId: owner.id, action: 'owner.bootstrap', targetType: 'setup', targetId: ownerTelegramId });

        // Start bot polling immediately if a verified token was provided.
        if (botToken && verifiedBot) {
          store.setMeta('bot_token', botToken);
          store.setMeta('bot_id', verifiedBot.id);
          store.setMeta('bot_username', verifiedBot.username);
          store.setMeta('bot_first_name', verifiedBot.firstName);
          store.setMeta('bot_last_error', null);
          const startRes = await bot.start();
          if (!startRes.ok) {
            warnings.push(`Bot saved but polling failed to start: ${startRes.error}`);
          }
        }

        const session = issueSession(owner.id);
        return sendJson(res, 200, { ok: true, ...session, bot: bot.getStatus(), warnings });
      } catch (err) {
        console.error('[LinkFlow] Setup failed:', redactError(err));
        return sendJson(res, 500, { ok: false, error: 'Failed to save setup configuration.' });
      }
    }

    // 3. Auth status, login, logout.
    if (pathname === '/api/auth/status' && req.method === 'GET') {
      if (isSetupRequired()) {
        return sendJson(res, 200, { setupRequired: true, required: true, authenticated: false });
      }
      const sess = verifyRequestSession(req);
      return sendJson(res, 200, {
        setupRequired: false,
        required: true,
        authenticated: Boolean(sess),
      });
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      if (isSetupRequired()) {
        return sendJson(res, 403, { ok: false, error: 'Complete one-time setup first.' });
      }
      const clientKey = getClientKey(req);
      const rate = rateLimiter.state(clientKey);
      if (rate.locked) {
        return sendJson(res, 429, { ok: false, error: `Too many wrong attempts. Try again in ${rate.retryAfter} seconds.` });
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { ok: false, error: err.message });
      }
      const record = getActivePasswordHash();
      if (!verifyPasswordHash(body.password, record)) {
        const next = rateLimiter.recordFailure(clientKey);
        if (next.locked) {
          return sendJson(res, 429, { ok: false, error: `Too many wrong attempts. Try again in ${next.retryAfter} seconds.` });
        }
        return sendJson(res, 401, { ok: false, error: `Incorrect password. ${next.remaining} attempt(s) remaining.` });
      }
      rateLimiter.clear(clientKey);
      const owner = store.getActiveOwner();
      const session = issueSession(owner?.id ?? null);
      return sendJson(res, 200, { ok: true, ...session });
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const token = extractBearerToken(req);
      if (token) store.deleteSession(token);
      return sendJson(res, 200, { ok: true });
    }

    // 4. Protected live Telegram Bot control routes.
    if (pathname.startsWith('/api/bot/')) {
      const sess = requireAuth(req, res);
      if (!sess) return;

      if (pathname === '/api/bot/status' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, bot: bot.getStatus() });
      }
      if (pathname === '/api/bot/start' && req.method === 'POST') {
        const out = await bot.start();
        return sendJson(res, out.ok ? 200 : 400, out);
      }
      if (pathname === '/api/bot/stop' && req.method === 'POST') {
        const out = await bot.stop();
        return sendJson(res, 200, out);
      }
      if (pathname === '/api/bot/restart' && req.method === 'POST') {
        const out = await bot.restart();
        return sendJson(res, out.ok ? 200 : 400, out);
      }
      if (pathname === '/api/bot/token' && req.method === 'POST') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          return sendJson(res, err.status || 400, { ok: false, error: err.message });
        }
        if (body.action === 'clear') {
          const out = await bot.clearToken();
          store.logActivity({ adminId: sess.admin_id, action: 'bot.token.clear', targetType: 'bot', targetId: 'primary' });
          return sendJson(res, 200, out);
        }
        const token = cleanText(body.botToken || body.token);
        const out = await bot.setTokenAndStart(token);
        if (!out.ok) {
          return sendJson(res, 400, out);
        }
        store.logActivity({ adminId: sess.admin_id, action: 'bot.token.update', targetType: 'bot', targetId: out.bot?.username || 'primary' });
        return sendJson(res, 200, out);
      }
      if (pathname === '/api/bot/auto-publish' && req.method === 'POST') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          return sendJson(res, err.status || 400, { ok: false, error: err.message });
        }
        const enabled = Boolean(body.enabled);
        store.setMeta('auto_publish_enabled', enabled);
        store.logActivity({ adminId: sess.admin_id, action: 'settings.update', targetType: 'settings', targetId: `autoPublishEnabled=${enabled}` });
        return sendJson(res, 200, { ok: true, autoPublishEnabled: enabled, bot: bot.getStatus() });
      }
      return sendJson(res, 404, { ok: false, error: 'Unknown bot control route.' });
    }

    // 5. Bridge script for standalone browsers (replaces Telegram CDN script).
    if (pathname === '/__linkflow_preview_bridge.js' && req.method === 'GET') {
      const bridgeCode = fs.readFileSync(BRIDGE_FILE, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(bridgeCode);
    }

    // 6. Protected dashboard endpoint dispatcher.
    if (pathname.startsWith('/api/endpoint/') && req.method === 'POST') {
      if (!requireAuth(req, res)) return;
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
        const result = await api.dispatch(name, input);
        return sendJson(res, 200, { ok: true, result });
      } catch (err) {
        if (err && (err.name === 'EndpointError' || (err.parameters && typeof err.parameters === 'object'))) {
          const status = err.code === 'NOT_FOUND' ? 404 : 400;
          return sendJson(res, status, {
            ok: false,
            error: {
              type: 'ENDPOINT_ERROR',
              message: redact(err.description || err.message || 'Request failed.', 300),
              parameters: err.parameters || {},
            },
          });
        }
        console.error(`[LinkFlow] Endpoint ${redact(name, 60)} failed:`, redactError(err));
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

    // 7. Serve frontend (Vite dev middleware or built dashboard/dist in production).
    if (vite) {
      vite.middlewares(req, res, async () => {
        try {
          const indexPath = path.join(DASHBOARD_DIR, 'index.html');
          const html = injectBridgeScript(fs.readFileSync(indexPath, 'utf8'));
          const transformed = await vite.transformIndexHtml(req.url || '/', html);
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(transformed);
        } catch (err) {
          vite.ssrFixStacktrace(err);
          console.error('[LinkFlow] Failed to serve index.html:', redactError(err));
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Internal server error');
        }
      });
      return;
    }

    // Production static serving from dashboard/dist (safe path resolution).
    const safeRel = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.(\/|\\|$))+/, '');
    const candidate = path.resolve(DIST_DIR, '.' + path.sep + safeRel);
    if (candidate.startsWith(DIST_DIR) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const ext = path.extname(candidate).toLowerCase();
      if (ext === '.html') {
        const html = injectBridgeScript(fs.readFileSync(candidate, 'utf8'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(html);
      }
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.js' || ext === '.css' ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
      });
      return fs.createReadStream(candidate).pipe(res);
    }
    const distIndex = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(distIndex)) {
      const html = injectBridgeScript(fs.readFileSync(distIndex, 'utf8'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(html);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Dashboard build not found. Run: npm run build');
  });

  server.listen(PORT, HOST, () => {
    const modeLabel = isSetupRequired() ? 'FIRST-TIME SETUP WIZARD READY' : 'password lock ENABLED';
    console.log(`[LinkFlow] Standalone server listening on http://${HOST}:${PORT} (SQLite: ${store.dbPath}, ${modeLabel})`);

    // Auto-start Telegram bot polling immediately when a token is already stored.
    const status = bot.getStatus();
    if (status.configured && !isSetupRequired()) {
      bot.start().then((res) => {
        if (res.ok) {
          console.log(`[LinkFlow] Telegram bot polling started as @${res.bot?.username || 'bot'}`);
        } else {
          console.warn(`[LinkFlow] Telegram bot polling could not start: ${redact(res.error || 'unknown error')}`);
        }
      }).catch((err) => {
        console.warn(`[LinkFlow] Telegram bot start error: ${redactError(err)}`);
      });
    }
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await bot.stop();
    server.close(() => {
      const finalize = () => {
        try { store.close(); } catch { /* ignore */ }
        process.exit(0);
      };
      if (vite) vite.close().finally(finalize);
      else finalize();
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[LinkFlow] Failed to start server:', redactError(err));
  process.exit(1);
});
