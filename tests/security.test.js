// Security-focused tests: redaction of secret-bearing text, no secrets in
// source/bundles/responses, safe parameterized queries and fail-closed config.

import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact, redactError } from '../tgcloud/lib/redaction.js';
import * as E from './endpoints.js';
import {
  resetAll, seedAdmin, seedGroup, seedContent, seedPublication, seedShortLink, seedTaskRecord,
  db, mockState, invoke, ctxFor, seedSetting,
} from './helpers.js';
import { ensureDefaultProviders } from '../tgcloud/lib/repository.js';
import { validateOriginalUrl, validateShortUrl } from '../tgcloud/lib/urls.js';
import { parseSubmission } from '../tgcloud/lib/parser.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = '1001';
const ADMIN = '2002';

function walk(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
      out.push(...walk(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

describe('redaction', () => {
  it('redacts Telegram bot tokens, app tokens, auth headers, key=value pairs and query values', () => {
    const botToken = '123456789:AAFakeTokenValueThatIsLongEnough12345';
    const appToken = 'app123:abcdefSECRETvalue';
    const input = [
      `url https://api.telegram.org/bot${botToken}/sendMessage?parse_mode=HTML&chat_id=1`,
      `token ${appToken}`,
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      'Basic dXNlcjpwYXNzd29yZA==',
      'api_key=ABCDEF123456 secret:topsecret password=hunter2',
      'provider=https://x.example/cb?token=abc123&code=zzz',
    ].join(' | ');
    const out = redact(input, 2000);
    for (const secret of ['AAFakeTokenValueThatIsLongEnough12345', 'abcdefSECRETvalue', 'eyJhbGciOiJIUzI1NiJ9', 'dXNlcjpwYXNzd29yZA==', 'ABCDEF123456', 'topsecret', 'hunter2', 'abc123', 'zzz']) {
      expect(out, secret).not.toContain(secret);
    }
    expect(out).toContain('https://api.telegram.org/bot[redacted-token]/sendMessage');
    expect(out).toContain('parse_mode=[redacted]');
    expect(out).toContain('token=[redacted]');
    expect(out).toContain('Authorization: [redacted]');
    expect(out).toContain('Basic [redacted]');
    expect(out).toContain('secret:[redacted]');
    expect(out).toContain('[redacted]');
  });

  it('handles errors, null/undefined, control characters and length limits', () => {
    expect(redactError(new Error('failed with api_key=SECRET999'), 200)).toBe('failed with api_key=[redacted]');
    expect(redactError(new Error('failed with api_key=SECRET999'), 200)).not.toContain('SECRET999');
    expect(redact(null, 50)).toBe('');
    expect(redact(undefined, 50)).toBe('');
    expect(redact('a\u0000b\u0007c', 50)).toBe('a b c');
    const long = redact('x'.repeat(1000), 100);
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('no hardcoded credentials in source', () => {
  const patterns = [
    /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/, // Telegram bot token literal
    /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/, // repeated intentionally
  ];

  it('contains no Telegram bot token or app-token literals in tgcloud/ and dashboard/ source', () => {
    const files = [...walk(path.join(ROOT, 'tgcloud'), ['.js']), ...walk(path.join(ROOT, 'dashboard', 'src'), ['.js', '.jsx', '.css', '.html'])];
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      expect(/\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/.test(text), `${file} has a bot-token-like literal`).toBe(false);
      expect(/\bapp\d+:[A-Za-z0-9_-]{12,}\b/.test(text), `${file} has an app-token-like literal`).toBe(false);
      expect(/sk_(live|test)_[A-Za-z0-9]{16,}/.test(text), `${file} has an API key literal`).toBe(false);
    }
  });

  it('keeps the redaction module free of literal credentials in its tests', () => {
    // The fake token used in test files is not present in runtime sources.
    const runtimeFiles = walk(path.join(ROOT, 'tgcloud'), ['.js']);
    for (const file of runtimeFiles) {
      expect(fs.readFileSync(file, 'utf8').includes('AAFakeTokenValueThatIsLongEnough12345'), file).toBe(false);
    }
  });

  it('uses only platform-supported runtime APIs and .js relative imports in tgcloud/', () => {
    const allowedSdk = new Set(['sdk', 'sdk/db', 'sdk/api', 'sdk/fetch', 'sdk/cache', 'sdk/kv', 'sdk/tasks']);
    const runtimeFiles = walk(path.join(ROOT, 'tgcloud'), ['.js']);
    for (const file of runtimeFiles) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `${file} uses unsupported setTimeout/setInterval`).not.toMatch(/\bset(?:Timeout|Interval)\s*\(/);
      expect(text, `${file} uses Node Buffer`).not.toMatch(/\bBuffer\b/);
      expect(text, `${file} uses process.env`).not.toMatch(/\bprocess\.env\b/);
      expect(text, `${file} uses initDataUnsafe`).not.toMatch(/\binitDataUnsafe\b/);
      expect(text, `${file} uses unsupported .references()`).not.toMatch(/\.references\s*\(/);
      for (const match of text.matchAll(/^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/gm)) {
        const spec = match[1];
        if (spec.startsWith('.')) {
          expect(spec.endsWith('.js'), `${file} relative import ${spec} must end with .js`).toBe(true);
        } else {
          expect(allowedSdk.has(spec), `${file} imports unsupported package ${spec}`).toBe(true);
        }
      }
    }
  });

  it('keeps secrets and initDataUnsafe trust out of the built frontend bundle when present', () => {
    const distDir = path.join(ROOT, 'dashboard', 'dist');
    if (!fs.existsSync(distDir)) return;
    const bundleFiles = walk(distDir, ['.js', '.html', '.css']);
    expect(bundleFiles.length).toBeGreaterThan(0);
    for (const file of bundleFiles) {
      const text = fs.readFileSync(file, 'utf8');
      expect(/\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/.test(text), `${file} has a bot-token-like literal`).toBe(false);
      expect(/\bapp\d+:[A-Za-z0-9_-]{12,}\b/.test(text), `${file} has an app-token-like literal`).toBe(false);
      expect(/sk_(live|test)_[A-Za-z0-9]{16,}/.test(text), `${file} has an API key literal`).toBe(false);
      expect(text, `${file} leaks secretReference`).not.toMatch(/secretReference|secret_reference/);
      expect(text, `${file} touches initDataUnsafe`).not.toMatch(/initDataUnsafe/);
    }
  });
});

describe('API responses never expose secret references or secret-looking fields', () => {
  beforeEach(async () => {
    resetAll();
    await seedAdmin({ telegramId: OWNER, role: 'owner' });
    await seedAdmin({ telegramId: ADMIN, role: 'admin' });
    await ensureDefaultProviders();
    await seedSetting('automation_paused', false);
  });

  it('all read endpoints return JSON without secretReference/apiKey/token fields', async () => {
    await seedGroup({ telegramGroupId: '-1001111111111', groupType: 'source', status: 'active' });
    await seedGroup({ telegramGroupId: '-1002222222222', groupType: 'destination', status: 'active' });
    const c = await seedContent({ processingStatus: 'failed' });
    await seedShortLink(c.id);
    await seedPublication(c.id, { publicationStatus: 'failed', attempts: 1, lastError: 'TELEGRAM_API_ERROR: failed' });
    await seedTaskRecord({ contentId: c.id, taskType: 'publishContent', taskStatus: 'failed', lastError: 'TELEGRAM_API_ERROR: failed' });

    const reads = [
      ['getDashboard', E.getDashboard, {}],
      ['getGroups', E.getGroups, {}],
      ['getContent', E.getContent, {}],
      ['getContentDetails', E.getContentDetails, { contentId: c.id }],
      ['getLinks', E.getLinks, {}],
      ['getPublications', E.getPublications, {}],
      ['getProviders', E.getProviders, {}],
      ['getAnalytics', E.getAnalytics, {}],
      ['getEarnings', E.getEarnings, {}],
      ['getLogs', E.getLogs, { kind: 'activity' }],
      ['getLogs:error', E.getLogs, { kind: 'error' }],
      ['getSettings', E.getSettings, {}],
      ['manageAdmins:list', E.manageAdmins, { action: 'list' }],
    ];
    for (const [name, fn, input] of reads) {
      const res = await invoke(fn, input, ctxFor(OWNER));
      expect(res.ok, name).toBe(true);
      const json = JSON.stringify(res.raw);
      expect(json, name).not.toMatch(/secretReference|secret_reference|apiKey|api_key|"password"|"token"/i);
    }
  });

  it('redacts API-shaped errors and never returns provider credentials', async () => {
    const c = await seedContent({ processingStatus: 'ready' });
    await seedPublication(c.id);
    await seedShortLink(c.id);
    await db.update((await import('../tgcloud/schema.js')).shortLinks)
      .set({ shortUrl: 'https://short.example/ok' }).where((await import('sdk/db')).eq((await import('../tgcloud/schema.js')).shortLinks.contentId, c.id)).run();
    const res = await invoke(E.saveProvider, {
      providerName: 'custom-x', adapterName: 'custom', apiKey: 'sk_live_1234567890abcdef1234567890',
    }, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('INVALID_INPUT');
    expect(JSON.stringify(res)).not.toContain('sk_live_1234567890abcdef1234567890');
    expect(mockState.enqueued).toHaveLength(0);
  });
});

describe('parameterized queries and input safety', () => {
  beforeEach(async () => {
    resetAll();
    await seedAdmin({ telegramId: OWNER, role: 'owner' });
  });

  it('treats SQL metacharacters in search/filter inputs as plain values', async () => {
    await seedContent({ title: 'Normal', processingStatus: 'published' });
    for (const search of ["' OR 1=1 --", '"; DROP TABLE content; --', '%', '_', '\\']) {
      const res = await invoke(E.getContent, { search }, ctxFor(OWNER));
      expect(res.ok, search).toBe(true);
      expect(Array.isArray(res.data.items), search).toBe(true);
    }
    const stillThere = await db.$count((await import('../tgcloud/schema.js')).content);
    expect(stillThere).toBe(1);
  });

  it('rejects unsafe URLs at validation and parsing layers', () => {
    expect(validateOriginalUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateOriginalUrl('https://169.254.169.254/latest/meta-data/').ok).toBe(false);
    expect(validateShortUrl('https://127.0.0.1/abc').ok).toBe(false);
    const parsed = parseSubmission({
      text: 'Title: T\nDescription: D\nURL: https://10.0.0.1/admin',
    }, { allowHttp: true });
    expect(parsed.ok).toBe(false);
  });
});
