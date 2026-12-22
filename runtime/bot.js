// Live Telegram Bot API client & long-polling runner for Termux.
// Runs directly inside Node.js 22+ using native fetch (no webhooks, no CLI,
// no extra dependencies). Handles /start, /help, /status, /shorten <url>,
// plain URLs, and labeled Title:/Description:/URL: posts.
// Always replies in chat with the shortened link; destination channel posting
// is optional and runs ONLY when autoPublishEnabled is explicitly turned on.

import { BOT_TOKEN_RE, redact, redactError, validateHttpUrl } from './security.js';
import { callProviderShorten, selectReadyProvider } from './providers.js';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const POLL_TIMEOUT_SEC = 25;
const BACKOFF_MS = [2000, 5000, 15000, 30000];
const URL_IN_TEXT_RE = /https?:\/\/[^\s<>()]+/i;

export async function callTelegramApi(token, method, params = {}, { signal, timeoutMs = 15000, fetchImpl = globalThis.fetch } = {}) {
  if (!token || !BOT_TOKEN_RE.test(token)) {
    return { ok: false, errorCode: 400, description: 'Invalid Telegram Bot Token format.' };
  }
  const url = `${TELEGRAM_API_BASE}/bot${token}/${method}`;
  const combinedSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params || {}),
      signal: combinedSignal,
    });
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      return { ok: false, aborted: err.name === 'AbortError', errorCode: 0, description: err.name === 'TimeoutError' ? 'Telegram request timed out.' : 'Request aborted.' };
    }
    return { ok: false, errorCode: 0, description: redactError(err, 180) };
  }
  let body;
  try {
    body = await response.json();
  } catch {
    return { ok: false, errorCode: response.status, description: `Invalid Telegram response (HTTP ${response.status}).` };
  }
  if (!body || body.ok !== true) {
    return {
      ok: false,
      errorCode: Number(body?.error_code || response.status || 0),
      description: redact(body?.description || 'Telegram API error.', 240),
      parameters: body?.parameters || null,
    };
  }
  return { ok: true, result: body.result };
}

export async function verifyBotToken(token, opts = {}) {
  const clean = typeof token === 'string' ? token.trim() : '';
  if (!BOT_TOKEN_RE.test(clean)) {
    return { ok: false, error: 'Bot Token format looks invalid. Copy the full token from @BotFather.' };
  }
  const res = await callTelegramApi(clean, 'getMe', {}, opts);
  if (!res.ok) {
    return { ok: false, error: res.description || 'Telegram rejected the Bot Token.' };
  }
  const bot = res.result || {};
  return {
    ok: true,
    bot: {
      id: String(bot.id || ''),
      username: bot.username || '',
      firstName: bot.first_name || 'Bot',
    },
  };
}

export function parseIncomingMessage(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // Labeled format: Title: ... / Description: ... / URL: ...
  const titleMatch = /(?:^|\n)\s*title\s*:\s*(.+)/i.exec(text);
  const urlMatch = /(?:^|\n)\s*(?:url|link)\s*:\s*(https?:\/\/\S+)/i.exec(text);
  if (titleMatch && urlMatch) {
    const descMatch = /(?:^|\n)\s*description\s*:\s*([\s\S]+?)(?=\n\s*(?:title|url|link|category|type|media)\s*:|$)/i.exec(text);
    const catMatch = /(?:^|\n)\s*category\s*:\s*([a-z0-9 -]{2,40})/i.exec(text);
    return {
      title: titleMatch[1].trim().slice(0, 300),
      description: (descMatch ? descMatch[1].trim() : 'Shared link').slice(0, 3000),
      url: urlMatch[1].trim(),
      category: catMatch ? catMatch[1].trim().toLowerCase().replace(/\s+/g, '-') : 'links',
    };
  }

  // Command /shorten <url> [optional title]
  const shortenCmd = /^\/shorten(?:@[A-Za-z0-9_]+)?\s+(https?:\/\/\S+)(?:\s+([\s\S]+))?$/i.exec(text);
  if (shortenCmd) {
    const url = shortenCmd[1].trim();
    const extra = (shortenCmd[2] || '').trim();
    let hostTitle = 'Shortened Link';
    try { hostTitle = new URL(url).hostname; } catch { /* ignore */ }
    return {
      title: (extra || hostTitle).slice(0, 300),
      description: extra || `Link from ${hostTitle}`,
      url,
      category: 'links',
    };
  }

  // Plain message containing a URL
  const anyUrl = URL_IN_TEXT_RE.exec(text);
  if (anyUrl) {
    const url = anyUrl[0].trim();
    const stripped = text.replace(url, '').trim();
    let hostTitle = 'Shortened Link';
    try { hostTitle = new URL(url).hostname; } catch { /* ignore */ }
    return {
      title: (stripped || hostTitle).slice(0, 300),
      description: stripped || `Link shared to ${hostTitle}`,
      url,
      category: 'links',
    };
  }

  return null;
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    }
  });
}

export function createBotManager(store, { fetchImpl = globalThis.fetch } = {}) {
  let controller = null;
  let running = false;
  let status = 'stopped';
  let lastError = null;
  let loopPromise = null;

  function getStoredToken() {
    const saved = store.getMeta('bot_token', '');
    if (typeof saved === 'string' && BOT_TOKEN_RE.test(saved)) return saved;
    const envTok = typeof process.env.TELEGRAM_BOT_TOKEN === 'string' ? process.env.TELEGRAM_BOT_TOKEN.trim() : '';
    return envTok && BOT_TOKEN_RE.test(envTok) ? envTok : '';
  }

  function getStatus() {
    const token = getStoredToken();
    const botUsername = store.getMeta('bot_username', '') || '';
    const botId = store.getMeta('bot_id', '') || '';
    const firstName = store.getMeta('bot_first_name', '') || '';
    const lastUpdateAt = store.getMeta('bot_last_update_at', null);
    const autoPublishEnabled = store.getMeta('auto_publish_enabled', false) === true;
    return {
      configured: Boolean(token),
      running,
      status: token ? status : 'unconfigured',
      botId,
      botUsername,
      firstName,
      lastError: lastError || store.getMeta('bot_last_error', null) || null,
      lastUpdateAt,
      autoPublishEnabled,
    };
  }

  async function replySafe(token, chatId, replyToMessageId, text) {
    const params = {
      chat_id: chatId,
      text: redact(text, 3900),
      link_preview_options: { is_disabled: false },
    };
    if (replyToMessageId) {
      params.reply_parameters = { message_id: replyToMessageId, allow_sending_without_reply: true };
    }
    await callTelegramApi(token, 'sendMessage', params, { fetchImpl });
  }

  async function handleMessage(token, message) {
    if (!message || typeof message !== 'object') return;
    const chat = message.chat;
    const from = message.from;
    if (!chat || !from || from.is_bot) return;

    const chatId = String(chat.id);
    const senderId = String(from.id);
    const isPrivate = chat.type === 'private';
    const isGroup = chat.type === 'group' || chat.type === 'supergroup';
    if (!isPrivate && !isGroup) return;

    // For groups, restrict to configured active source group (if configured).
    if (isGroup) {
      const sourceGroup = store.getActiveGroup('source');
      if (!sourceGroup || sourceGroup.telegram_group_id !== chatId) return;
    }

    const admin = store.getAdminByTelegramId(senderId);
    if (!admin || admin.status !== 'active') {
      if (isPrivate) {
        await replySafe(token, chat.id, message.message_id, `Access restricted to LinkFlow admins.\nYour Telegram ID: ${senderId}`);
      }
      return;
    }

    const rawText = typeof message.text === 'string'
      ? message.text
      : (typeof message.caption === 'string' ? message.caption : '');
    const trimmed = rawText.trim();
    if (!trimmed) return;

    const lower = trimmed.toLowerCase();
    const cmd = lower.split(/[\s@]/)[0];

    if (cmd === '/start' || cmd === '/help') {
      const provider = selectReadyProvider(store);
      const autoPub = store.getMeta('auto_publish_enabled', false) === true;
      const lines = [
        'LinkFlow Bot is live in Termux.',
        '',
        'Commands:',
        '/shorten <url> — shorten a link now',
        '/status — view bot & provider status',
        '/help — show this help',
        '',
        'You can also paste any https:// link directly or send:',
        'Title: My Title',
        'Description: Short note',
        'URL: https://example.com',
        '',
        `Active provider: ${provider ? provider.provider_name : 'None configured yet'}`,
        `Auto-publish to channel: ${autoPub ? 'ON' : 'OFF (reply only)'}`,
      ];
      await replySafe(token, chat.id, message.message_id, lines.join('\n'));
      return;
    }

    if (cmd === '/status') {
      const provider = selectReadyProvider(store);
      const totalLinks = store.raw.prepare('SELECT COUNT(*) AS c FROM short_links').get()?.c || 0;
      const autoPub = store.getMeta('auto_publish_enabled', false) === true;
      const lines = [
        `Status: ${running ? 'Running' : status}`,
        `Bot: ${store.getMeta('bot_username') ? '@' + store.getMeta('bot_username') : 'Connected'}`,
        `Provider: ${provider ? `${provider.provider_name} (ready)` : 'None ready — add API key in dashboard'}`,
        `Auto-publish to channel: ${autoPub ? 'ON' : 'OFF'}`,
        `Short links created: ${totalLinks}`,
      ];
      await replySafe(token, chat.id, message.message_id, lines.join('\n'));
      return;
    }

    const parsed = parseIncomingMessage(trimmed);
    if (!parsed) {
      if (isPrivate) {
        await replySafe(token, chat.id, message.message_id, 'Send any https:// link (or /shorten https://example.com) to shorten it.');
      }
      return;
    }

    const allowHttp = store.getMeta('allow_http_urls', false) === true;
    const urlCheck = validateHttpUrl(parsed.url, { allowHttp });
    if (!urlCheck.ok) {
      await replySafe(token, chat.id, message.message_id, `Rejected URL: ${urlCheck.error}`);
      return;
    }

    const messageId = String(message.message_id);
    const idempotencyKey = `${chatId}:${messageId}`;
    const existing = store.raw.prepare('SELECT id FROM content WHERE idempotency_key = ?').get(idempotencyKey);
    if (existing) return;

    const nowSec = Math.floor(Date.now() / 1000);
    const insertRes = store.raw.prepare(`
      INSERT INTO content (
        source_chat_id, source_message_id, sender_telegram_id,
        title, description, original_url, content_type, category,
        processing_status, idempotency_key, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'website', ?, 'shortening', ?, ?, ?)
    `).run(chatId, messageId, senderId, parsed.title, parsed.description, urlCheck.value, parsed.category, idempotencyKey, nowSec, nowSec);
    const contentId = Number(insertRes.lastInsertRowid);

    store.raw.prepare(`
      INSERT OR IGNORE INTO publications (content_id, publication_status, attempts, created_at, updated_at)
      VALUES (?, 'pending', 0, ?, ?)
    `).run(contentId, nowSec, nowSec);

    const provider = selectReadyProvider(store);
    if (!provider) {
      store.raw.prepare("UPDATE content SET processing_status = 'provider_pending', last_error = ?, updated_at = ? WHERE id = ?")
        .run('No verified, enabled short-link provider configured.', nowSec, contentId);
      store.logActivity({ adminId: admin.id, action: 'content.received', targetType: 'content', targetId: contentId });
      await replySafe(token, chat.id, message.message_id, 'Link saved, but no short-link provider (ShrinkMe / GPLinks) is enabled yet. Add your API token in the dashboard under Providers.');
      return;
    }

    const shortened = await callProviderShorten(provider.adapter_name, provider.api_token, urlCheck.value, { fetchImpl });
    store.raw.prepare(`
      INSERT INTO provider_logs (provider_id, content_id, operation, request_status, http_status, error_code, created_at)
      VALUES (?, ?, 'shorten', ?, ?, ?, ?)
    `).run(provider.id, contentId, shortened.ok ? 'success' : 'error', shortened.httpStatus ?? null, shortened.ok ? null : shortened.code, nowSec);

    if (!shortened.ok) {
      store.raw.prepare("UPDATE content SET processing_status = 'failed', last_error = ?, updated_at = ? WHERE id = ?")
        .run(redact(shortened.message, 400), nowSec, contentId);
      store.logError({ module: 'bot.shorten', code: shortened.code, error: shortened.message, contentId });
      await replySafe(token, chat.id, message.message_id, `Shortening failed (${provider.provider_name}): ${shortened.message}`);
      return;
    }

    store.raw.prepare(`
      INSERT INTO short_links (content_id, provider_id, original_url, short_url, status, created_at)
      VALUES (?, ?, ?, ?, 'active', ?)
    `).run(contentId, provider.id, urlCheck.value, shortened.shortUrl, nowSec);

    // Optional channel auto-publishing (OFF by default).
    const autoPublish = store.getMeta('auto_publish_enabled', false) === true;
    const paused = store.getMeta('automation_paused', false) === true;
    const destGroup = store.getActiveGroup('destination');
    let channelNote = '';

    if (autoPublish && !paused && destGroup) {
      const postText = `${parsed.title}\n\n${parsed.description}\n\n${shortened.shortUrl}`;
      const pubRes = await callTelegramApi(token, 'sendMessage', {
        chat_id: destGroup.telegram_group_id,
        text: redact(postText, 4000),
        link_preview_options: { is_disabled: false },
      }, { fetchImpl });

      if (pubRes.ok) {
        const destMsgId = String(pubRes.result?.message_id || '');
        store.raw.prepare(`
          UPDATE publications SET destination_group_id = ?, destination_message_id = ?, publication_status = 'published', attempts = attempts + 1, published_at = ?, last_error = NULL, updated_at = ?
          WHERE content_id = ?
        `).run(destGroup.telegram_group_id, destMsgId, nowSec, nowSec, contentId);
        store.raw.prepare("UPDATE content SET processing_status = 'published', last_error = NULL, updated_at = ? WHERE id = ?")
          .run(nowSec, contentId);
        channelNote = `\nPosted to channel: ${destGroup.group_name || destGroup.telegram_group_id}`;
      } else {
        store.raw.prepare(`
          UPDATE publications SET destination_group_id = ?, publication_status = 'failed', attempts = attempts + 1, last_error = ?, updated_at = ?
          WHERE content_id = ?
        `).run(destGroup.telegram_group_id, redact(pubRes.description, 400), nowSec, contentId);
        store.raw.prepare("UPDATE content SET processing_status = 'ready', last_error = ?, updated_at = ? WHERE id = ?")
          .run(redact(pubRes.description, 400), nowSec, contentId);
        store.logError({ module: 'bot.publish', code: 'TELEGRAM_API_ERROR', error: pubRes.description, contentId });
        channelNote = `\nChannel post failed: ${pubRes.description}`;
      }
    } else {
      store.raw.prepare("UPDATE content SET processing_status = 'ready', last_error = NULL, updated_at = ? WHERE id = ?")
        .run(nowSec, contentId);
    }

    store.logActivity({ adminId: admin.id, action: 'link.shortened', targetType: 'content', targetId: contentId });
    await replySafe(token, chat.id, message.message_id, `Shortened via ${provider.provider_name}:\n${shortened.shortUrl}${channelNote}`);
  }

  async function pollLoop(token, localController) {
    let backoffIdx = 0;
    const delRes = await callTelegramApi(token, 'deleteWebhook', { drop_pending_updates: false }, { signal: localController.signal, fetchImpl });
    if (!delRes.ok && !delRes.aborted && delRes.errorCode === 401) {
      lastError = 'Bot Token was rejected or revoked (401 Unauthorized).';
      store.setMeta('bot_last_error', lastError);
      status = 'error';
      running = false;
      return;
    }

    while (!localController.signal.aborted) {
      const offset = Number(store.getMeta('bot_offset', 0)) || 0;
      const res = await callTelegramApi(token, 'getUpdates', {
        offset: offset > 0 ? offset : undefined,
        timeout: POLL_TIMEOUT_SEC,
        allowed_updates: ['message'],
      }, { signal: localController.signal, timeoutMs: (POLL_TIMEOUT_SEC + 10) * 1000, fetchImpl });

      if (localController.signal.aborted) break;

      if (!res.ok) {
        if (res.aborted) break;
        lastError = res.description || 'Polling error.';
        store.setMeta('bot_last_error', lastError);
        store.logError({ module: 'bot.polling', code: String(res.errorCode || 'NETWORK'), error: lastError });
        if (res.errorCode === 401) {
          status = 'error';
          running = false;
          return;
        }
        status = 'reconnecting';
        const retryAfter = Number(res.parameters?.retry_after || 0);
        const waitMs = retryAfter > 0 ? retryAfter * 1000 : BACKOFF_MS[Math.min(backoffIdx, BACKOFF_MS.length - 1)];
        backoffIdx += 1;
        await sleep(waitMs, localController.signal);
        continue;
      }

      backoffIdx = 0;
      lastError = null;
      status = 'running';
      store.setMeta('bot_last_error', null);

      const updates = Array.isArray(res.result) ? res.result : [];
      let currentOffset = offset;
      for (const update of updates) {
        const nextOffset = Number(update.update_id) + 1;
        if (Number.isFinite(nextOffset) && nextOffset > currentOffset) {
          currentOffset = nextOffset;
          store.setMeta('bot_offset', nextOffset);
        }
        store.setMeta('bot_last_update_at', new Date().toISOString());
        if (update.message) {
          try {
            await handleMessage(token, update.message);
          } catch (err) {
            store.logError({ module: 'bot.handler', code: 'INTERNAL_ERROR', error: err });
          }
        }
      }
    }
    running = false;
    if (status !== 'error') status = 'stopped';
  }

  async function start() {
    if (running) return { ok: true, status: getStatus() };
    const token = getStoredToken();
    if (!token) {
      status = 'unconfigured';
      lastError = 'No Telegram Bot Token configured yet.';
      return { ok: false, error: lastError, status: getStatus() };
    }
    const verified = await verifyBotToken(token, { fetchImpl });
    if (!verified.ok) {
      status = 'error';
      lastError = verified.error;
      store.setMeta('bot_last_error', lastError);
      return { ok: false, error: lastError, status: getStatus() };
    }
    store.setMeta('bot_id', verified.bot.id);
    store.setMeta('bot_username', verified.bot.username);
    store.setMeta('bot_first_name', verified.bot.firstName);
    store.setMeta('bot_last_error', null);

    controller = new AbortController();
    running = true;
    status = 'running';
    lastError = null;
    loopPromise = pollLoop(token, controller).catch((err) => {
      running = false;
      status = 'error';
      lastError = redactError(err, 200);
      store.setMeta('bot_last_error', lastError);
    });
    return { ok: true, bot: verified.bot, status: getStatus() };
  }

  async function stop() {
    if (controller) {
      controller.abort();
      controller = null;
    }
    if (loopPromise) {
      await Promise.race([loopPromise, sleep(2500)]);
      loopPromise = null;
    }
    running = false;
    if (status !== 'unconfigured') status = 'stopped';
    return { ok: true, status: getStatus() };
  }

  async function restart() {
    await stop();
    return start();
  }

  async function setTokenAndStart(newToken) {
    const clean = typeof newToken === 'string' ? newToken.trim() : '';
    const verified = await verifyBotToken(clean, { fetchImpl });
    if (!verified.ok) {
      return { ok: false, error: verified.error };
    }
    store.setMeta('bot_token', clean);
    store.setMeta('bot_id', verified.bot.id);
    store.setMeta('bot_username', verified.bot.username);
    store.setMeta('bot_first_name', verified.bot.firstName);
    store.setMeta('bot_last_error', null);
    await restart();
    return { ok: true, bot: verified.bot, status: getStatus() };
  }

  async function clearToken() {
    await stop();
    store.deleteMeta('bot_token');
    store.deleteMeta('bot_username');
    store.deleteMeta('bot_id');
    store.deleteMeta('bot_first_name');
    store.deleteMeta('bot_last_error');
    status = 'unconfigured';
    lastError = null;
    return { ok: true, status: getStatus() };
  }

  return {
    start,
    stop,
    restart,
    setTokenAndStart,
    clearToken,
    getStatus,
    handleMessage,
  };
}
