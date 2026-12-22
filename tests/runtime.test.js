// Unit and integration tests for the standalone Termux runtime modules.
// Covers security helpers, persistent SQLite database CRUD, provider adapters,
// and live Telegram Bot message handling (reply-only vs optional auto-publish).

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  createRateLimiter,
  hashPassword,
  redact,
  validateHttpUrl,
  validatePinnedShortUrl,
  verifyPasswordHash,
} from '../runtime/security.js';
import { openDatabase } from '../runtime/db.js';
import { callProviderShorten } from '../runtime/providers.js';
import { createBotManager, parseIncomingMessage } from '../runtime/bot.js';

describe('runtime/security', () => {
  it('hashes and verifies passwords with salted scrypt', () => {
    const rec = hashPassword('S3curePass!');
    expect(rec.algorithm).toBe('scrypt');
    expect(verifyPasswordHash('S3curePass!', rec)).toBe(true);
    expect(verifyPasswordHash('wrong-pass', rec)).toBe(false);
    expect(verifyPasswordHash('', rec)).toBe(false);
  });

  it('redacts telegram bot tokens, auth headers and api keys', () => {
    const sample = 'Error calling https://api.telegram.org/bot123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567/getMe?api=mysecretkey123 Authorization: Bearer abcdef1234567890';
    const out = redact(sample);
    expect(out).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567');
    expect(out).not.toContain('mysecretkey123');
    expect(out).not.toContain('abcdef1234567890');
    expect(out).toContain('[redacted');
  });

  it('blocks unsafe, local, private and credentialed URLs', () => {
    expect(validateHttpUrl('https://example.com/path').ok).toBe(true);
    expect(validateHttpUrl('http://example.com/path').ok).toBe(false);
    expect(validateHttpUrl('http://example.com/path', { allowHttp: true }).ok).toBe(true);
    expect(validateHttpUrl('https://localhost/admin').ok).toBe(false);
    expect(validateHttpUrl('https://127.0.0.1/test').ok).toBe(false);
    expect(validateHttpUrl('https://192.168.1.5/router').ok).toBe(false);
    expect(validateHttpUrl('https://10.0.0.1/internal').ok).toBe(false);
    expect(validateHttpUrl('https://user:pass@example.com/').ok).toBe(false);
    expect(validateHttpUrl('javascript:alert(1)').ok).toBe(false);
  });

  it('pins provider short URLs to allowed domains only', () => {
    expect(validatePinnedShortUrl('https://shrinki.cc/abc12', ['shrinki.cc'], 'https://example.com/a').ok).toBe(true);
    expect(validatePinnedShortUrl('https://evil.example/abc12', ['shrinki.cc'], 'https://example.com/a').ok).toBe(false);
    expect(validatePinnedShortUrl('http://shrinki.cc/abc12', ['shrinki.cc'], 'https://example.com/a').ok).toBe(false);
    expect(validatePinnedShortUrl('https://shrinki.cc/abc12', ['shrinki.cc'], 'https://shrinki.cc/abc12').ok).toBe(false);
  });

  it('rate-limits repeated login failures', () => {
    const limiter = createRateLimiter({ maxAttempts: 3, lockoutMs: 5000 });
    expect(limiter.recordFailure('ip1').remaining).toBe(2);
    expect(limiter.recordFailure('ip1').remaining).toBe(1);
    const locked = limiter.recordFailure('ip1');
    expect(locked.locked).toBe(true);
    expect(limiter.state('ip1').locked).toBe(true);
    limiter.clear('ip1');
    expect(limiter.state('ip1').locked).toBe(false);
  });
});

describe('runtime/db', () => {
  let store;

  beforeEach(() => {
    store = openDatabase(':memory:');
  });

  afterEach(() => {
    store.close();
  });

  it('seeds default disabled providers and built-in categories', () => {
    const providers = store.raw.prepare('SELECT provider_name, enabled FROM providers ORDER BY provider_name').all();
    expect(providers).toEqual([
      { provider_name: 'gplinks', enabled: 0 },
      { provider_name: 'shrinkme', enabled: 0 },
    ]);
    const cats = store.raw.prepare('SELECT slug FROM categories').all();
    expect(cats.length).toBeGreaterThanOrEqual(5);
  });

  it('stores and verifies SHA-256 hashed sessions', () => {
    const owner = store.upsertOwner('123456789', 'owner');
    store.createSession(owner.id, 1, 'raw-secret-token-value');
    expect(store.verifySession('raw-secret-token-value')?.admin_id).toBe(owner.id);
    expect(store.verifySession('wrong-token')).toBeNull();
    const row = store.raw.prepare('SELECT token_hash FROM sessions').get();
    expect(row.token_hash).not.toBe('raw-secret-token-value');
    store.deleteSession('raw-secret-token-value');
    expect(store.verifySession('raw-secret-token-value')).toBeNull();
  });

  it('deactivates previous active group of the same type', () => {
    store.upsertGroup({ telegramGroupId: '-1001111111111', groupType: 'destination', groupName: 'Old' });
    store.upsertGroup({ telegramGroupId: '-1002222222222', groupType: 'destination', groupName: 'New' });
    expect(store.getActiveGroup('destination').telegram_group_id).toBe('-1002222222222');
  });
});

describe('runtime/providers', () => {
  it('shortens URLs via ShrinkMe and rejects unexpected domains', async () => {
    const okFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 'success', shortenedUrl: 'https://shrinki.cc/xyz99' }),
    });
    const okRes = await callProviderShorten('shrinkme', 'validtoken12345', 'https://example.com/page', { fetchImpl: okFetch });
    expect(okRes).toEqual({ ok: true, provider: 'shrinkme', shortUrl: 'https://shrinki.cc/xyz99', httpStatus: 200 });

    const badHostFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 'success', shortenedUrl: 'https://phish.example/xyz99' }),
    });
    const badRes = await callProviderShorten('shrinkme', 'validtoken12345', 'https://example.com/page', { fetchImpl: badHostFetch });
    expect(badRes.ok).toBe(false);
    expect(badRes.code).toBe('PROVIDER_API_ERROR');
    expect(badRes.message).toContain('unexpected domain');
  });
});

describe('runtime/bot', () => {
  it('parses /shorten commands, plain URLs, and labeled posts', () => {
    expect(parseIncomingMessage('/shorten https://example.com/a My Title')).toMatchObject({
      title: 'My Title',
      url: 'https://example.com/a',
    });
    expect(parseIncomingMessage('Check https://example.com/b')).toMatchObject({
      url: 'https://example.com/b',
    });
    expect(parseIncomingMessage('Title: Demo\nDescription: Notes\nURL: https://example.com/c')).toMatchObject({
      title: 'Demo',
      description: 'Notes',
      url: 'https://example.com/c',
    });
  });

  it('replies in chat without publishing to channel when autoPublishEnabled is false', async () => {
    const store = openDatabase(':memory:');
    store.upsertOwner('123456789', 'owner');
    store.upsertGroup({ telegramGroupId: '-1009999999999', groupType: 'destination', groupName: 'Dest Channel' });
    store.raw.prepare("UPDATE providers SET api_token = 'validtoken12345', credential_status = 'verified', approval_status = 'approved', enabled = 1 WHERE provider_name = 'shrinkme'").run();
    store.setMeta('default_provider_id', 1);
    store.setMeta('auto_publish_enabled', false);

    const calls = [];
    const fetchImpl = async (url, init) => {
      if (url.includes('shrinkme.io')) {
        return { ok: true, status: 200, json: async () => ({ status: 'success', shortenedUrl: 'https://shrinki.cc/demo1' }) };
      }
      if (url.includes('api.telegram.org')) {
        calls.push({ url, body: JSON.parse(init.body) });
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 55 } }) };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const bot = createBotManager(store, { fetchImpl });
    const fakeToken = '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567';
    await bot.handleMessage(fakeToken, {
      message_id: 10,
      chat: { id: 123456789, type: 'private' },
      from: { id: 123456789, is_bot: false },
      text: 'https://example.com/article',
    });

    // Only replied to sender DM — did NOT post to destination channel.
    expect(calls).toHaveLength(1);
    expect(calls[0].body.chat_id).toBe(123456789);
    expect(calls[0].body.text).toContain('https://shrinki.cc/demo1');

    // Duplicate message_id should be ignored idempotently.
    await bot.handleMessage(fakeToken, {
      message_id: 10,
      chat: { id: 123456789, type: 'private' },
      from: { id: 123456789, is_bot: false },
      text: 'https://example.com/article',
    });
    expect(calls).toHaveLength(1);

    // Enable autoPublishEnabled -> now posts to destination channel AND replies in DM.
    store.setMeta('auto_publish_enabled', true);
    await bot.handleMessage(fakeToken, {
      message_id: 11,
      chat: { id: 123456789, type: 'private' },
      from: { id: 123456789, is_bot: false },
      text: 'https://example.com/article-2',
    });
    expect(calls).toHaveLength(3);
    expect(calls[1].body.chat_id).toBe('-1009999999999');
    expect(calls[2].body.chat_id).toBe(123456789);

    store.close();
  });

  it('blocks unauthorized private senders without leaking short links', async () => {
    const store = openDatabase(':memory:');
    store.upsertOwner('123456789', 'owner');
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 9 } }) };
    };
    const bot = createBotManager(store, { fetchImpl });
    await bot.handleMessage('123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567', {
      message_id: 20,
      chat: { id: 987654321, type: 'private' },
      from: { id: 987654321, is_bot: false },
      text: 'https://example.com/secret',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toContain('Access restricted');
    expect(store.raw.prepare('SELECT COUNT(*) AS c FROM content').get().c).toBe(0);
    store.close();
  });
});
