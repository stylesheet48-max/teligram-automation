// Dashboard helper and static-integrity tests. UI components are built by
// Vite; these tests cover the pure client helpers (formatting, endpoint bridge
// normalization) and enforce structural/security invariants on the source.

import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTIVITY_ACTIONS, CONTENT_STATUSES, CONTENT_STATUS_OPTIONS, PUBLICATION_STATUSES,
  PROVIDER_APPROVAL_OPTIONS, actionLabel, contentStatusTone, contentTypeLabel, formatBytes,
  formatDateTime, formatMoney, formatNumber, mediaLabel, publicationStatusTone, taskStatusTone,
  titleCase,
} from '../dashboard/src/lib/format.js';
import {
  ApiError, callEndpoint, copyToClipboard, describeError, openExternal,
} from '../dashboard/src/lib/api.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DASH = path.join(ROOT, 'dashboard');

function walk(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

const ALLOWED_TONES = new Set(['success', 'warning', 'danger', 'info', 'purple', 'muted']);

describe('dashboard formatting helpers', () => {
  it('labels statuses readably', () => {
    expect(titleCase('published')).toBe('Published');
    expect(titleCase('provider_pending')).toBe('Awaiting provider');
    expect(titleCase('unknown_needs_reconciliation')).toBe('Needs reconciliation');
    expect(titleCase('custom_state')).toBe('Custom State');
    expect(titleCase(null)).toBe('—');
    expect(actionLabel('provider.save')).toBe('Provider saved');
    expect(contentTypeLabel('video')).toBe('Video');
    expect(contentTypeLabel('website')).toBe('Website');
    expect(mediaLabel('photo')).toBe('Photo');
    expect(mediaLabel('none')).toBe('Text only');
  });

  it('exposes allowlisted status filters matching the backend contract', () => {
    expect(CONTENT_STATUS_OPTIONS).toHaveLength(11);
    expect(CONTENT_STATUS_OPTIONS).toContain('provider_pending');
    expect(CONTENT_STATUS_OPTIONS).toContain('retry_wait');
    expect(PUBLICATION_STATUSES).toHaveLength(6);
    expect(PUBLICATION_STATUSES).toContain('unknown_needs_reconciliation');
    expect(PROVIDER_APPROVAL_OPTIONS).toEqual(['pending', 'approved', 'rejected', 'suspended']);
    expect(ACTIVITY_ACTIONS).toContain('owner.bootstrap');
  });

  it('maps every content, publication and task status to a styled tone', () => {
    for (const status of CONTENT_STATUSES) {
      expect(ALLOWED_TONES.has(contentStatusTone(status))).toBe(true);
    }
    for (const status of PUBLICATION_STATUSES) {
      expect(ALLOWED_TONES.has(publicationStatusTone(status))).toBe(true);
    }
    for (const status of ['queued', 'scheduled', 'running', 'done', 'failed']) {
      expect(ALLOWED_TONES.has(taskStatusTone(status))).toBe(true);
    }
    expect(contentStatusTone('published')).toBe('success');
    expect(contentStatusTone('failed')).toBe('danger');
    expect(contentStatusTone('provider_pending')).toBe('warning');
    expect(publicationStatusTone('unknown_needs_reconciliation')).toBe('purple');
    expect(taskStatusTone('done')).toBe('success');
  });

  it('formats numbers, money, bytes and dates safely', () => {
    expect(formatNumber(null)).toBe('Not available');
    expect(formatNumber('nope')).toBe('Not available');
    expect(formatNumber(0)).toBe('0');
    expect(formatMoney(null, 'USD')).toBe('Not available');
    expect(formatMoney(10)).toBe('10');
    expect(formatMoney(12.5, 'USD')).toMatch(/12[.,]5/);
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(-1)).toBe('—');
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('not-a-date')).toBe('—');
    expect(formatDateTime('2026-12-17T10:00:00.000Z')).not.toBe('—');
  });
});

describe('dashboard endpoint bridge', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  });

  function installBridge(serverless, extra = {}) {
    globalThis.window = {
      Telegram: {
        WebApp: {
          Serverless: serverless,
          ...extra,
        },
      },
    };
  }

  it('fails closed with BRIDGE_UNAVAILABLE outside the Telegram Mini App', async () => {
    globalThis.window = {};
    await expect(callEndpoint('getSettings', {})).rejects.toMatchObject({
      name: 'ApiError',
      code: 'BRIDGE_UNAVAILABLE',
    });
  });

  it('unwraps the { success, data } envelope and forwards input', async () => {
    let seen = null;
    installBridge({
      call(name, input, cb) {
        seen = { name, input };
        cb(null, { success: true, data: { settings: { automationPaused: false } } });
      },
    });
    const data = await callEndpoint('getSettings', { probe: 1 });
    expect(seen).toEqual({ name: 'getSettings', input: { probe: 1 } });
    expect(data).toEqual({ settings: { automationPaused: false } });
  });

  it('normalizes EndpointError platform refusals using parameters.code', async () => {
    installBridge({
      call(_name, _input, cb) {
        cb({ message: 'Only the owner can do this.', type: 'ENDPOINT_ERROR', parameters: { code: 'OWNER_ONLY' } });
      },
    });
    await expect(callEndpoint('saveSettings', {})).rejects.toMatchObject({
      name: 'ApiError',
      code: 'OWNER_ONLY',
      message: 'Only the owner can do this.',
    });
  });

  it('maps authentication session errors to AUTH_REQUIRED', async () => {
    installBridge({
      call(_name, _input, cb) {
        cb({ message: 'Invalid init data', type: 'UNAUTHORIZED', parameters: {} });
      },
    });
    await expect(callEndpoint('getDashboard', {})).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  });

  it('normalizes an application { success:false, error } payload', async () => {
    installBridge({
      call(_name, _input, cb) {
        cb(null, { success: false, error: { code: 'CONTENT_NOT_FOUND', message: 'Content was not found.' } });
      },
    });
    await expect(callEndpoint('getContentDetails', { contentId: 9 })).rejects.toMatchObject({
      code: 'CONTENT_NOT_FOUND',
      message: 'Content was not found.',
    });
  });

  it('handles synchronous bridge exceptions and describeError', async () => {
    installBridge({
      call() {
        throw new Error('bridge crashed');
      },
    });
    let caught = null;
    try {
      await callEndpoint('getDashboard', {});
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect(caught.code).toBe('INTERNAL_ERROR');
    expect(describeError(caught)).toEqual({ code: 'INTERNAL_ERROR', message: 'bridge crashed' });
    expect(describeError(null).code).toBe('INTERNAL_ERROR');
  });

  it('blocks unsafe links and opens only http(s) URLs', () => {
    const opened = [];
    installBridge({}, { openLink: (url, opts) => opened.push({ url, opts }) });
    expect(openExternal('javascript:alert(1)')).toBe(false);
    expect(openExternal('data:text/html,<script>1</script>')).toBe(false);
    expect(openExternal('file:///etc/passwd')).toBe(false);
    expect(opened).toHaveLength(0);
    expect(openExternal('https://example.com/a')).toBe(true);
    expect(opened[0].url).toBe('https://example.com/a');
    expect(opened[0].opts).toEqual({ try_instant_view: false });
  });

  it('copyToClipboard returns false for empty input without touching DOM', async () => {
    expect(await copyToClipboard('')).toBe(false);
  });
});

describe('dashboard source integrity', () => {
  const sourceFiles = walk(path.join(DASH, 'src'), ['.js', '.jsx']);
  const allSource = sourceFiles.map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }));

  it('calls only endpoints that exist in tgcloud/endpoints', () => {
    const actual = new Set(
      fs.readdirSync(path.join(ROOT, 'tgcloud', 'endpoints'))
        .filter((name) => name.endsWith('.js'))
        .map((name) => name.replace(/\.js$/, '')),
    );
    const called = new Set();
    for (const { text } of allSource) {
      for (const match of text.matchAll(/callEndpoint\(\s*'([A-Za-z0-9_]+)'/g)) {
        called.add(match[1]);
      }
    }
    expect(called.size).toBe(20);
    for (const name of called) expect(actual.has(name), `${name} has no endpoint module`).toBe(true);
  });

  it('has a screen for every dashboard route', () => {
    const screens = fs.readdirSync(path.join(DASH, 'src', 'screens'));
    for (const name of [
      'Overview', 'ContentList', 'ContentDetails', 'Links', 'Publishing', 'Analytics',
      'Providers', 'Groups', 'Logs', 'Settings', 'Security', 'NotFound',
    ]) {
      expect(screens).toContain(`${name}.jsx`);
    }
  });

  it('loads the official Telegram WebApp script without inline scripts', () => {
    const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
    expect(html).toContain('https://telegram.org/js/telegram-web-app.js');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it('never trusts client-side initDataUnsafe, raw fetch, or innerHTML', () => {
    for (const { file, text } of allSource) {
      expect(text, file).not.toMatch(/initDataUnsafe\s*[.[]/);
      expect(text, file).not.toMatch(/\bdangerouslySetInnerHTML\b/);
      expect(text, file).not.toMatch(/\.innerHTML\s*=/);
      expect(text, file).not.toMatch(/\beval\s*\(/);
      expect(text, file).not.toMatch(/\bnew\s+Function\s*\(/);
      expect(text, file).not.toMatch(/(^|[^A-Za-z0-9_.])fetch\s*\(/);
    }
  });

  it('ships both glass themes, mobile bottom navigation and desktop sidebar', () => {
    const layout = fs.readFileSync(path.join(DASH, 'src', 'components', 'Layout.jsx'), 'utf8');
    const css = fs.readFileSync(path.join(DASH, 'src', 'styles.css'), 'utf8');
    expect(layout).toContain('hidden lg:flex');
    expect(layout).toContain('bottom-nav');
    for (const label of ['Home', 'Content', 'Links', 'Analytics', 'Settings']) {
      expect(layout).toContain(`label: '${label}'`);
    }
    expect(css).toContain(':root');
    expect(css).toContain('[data-theme="dark"]');
    expect(css).toContain('prefers-reduced-motion');
    expect(css).toContain('backdrop-filter');
  });

  it('exposes all 13 required dashboard sections with real routes', () => {
    const app = fs.readFileSync(path.join(DASH, 'src', 'App.jsx'), 'utf8');
    const layout = fs.readFileSync(path.join(DASH, 'src', 'components', 'Layout.jsx'), 'utf8');
    for (const title of [
      'Overview', 'Telegram Groups', 'Content Manager', 'Content Details', 'Link Manager',
      'Publishing Manager', 'Provider Management', 'Earnings & Analytics', 'Activity Logs',
      'Error Logs', 'Security', 'Settings', 'Admin Management',
    ]) {
      expect(`${app}\n${layout}`).toContain(title);
    }
    for (const pathName of ['/groups', '/content', '/links', '/publishing', '/providers', '/analytics', '/logs?kind=activity', '/logs?kind=error', '/security', '/admins', '/settings']) {
      expect(`${app}\n${layout}`).toContain(pathName);
    }
    expect(layout).not.toContain('first verified Mini App caller');
    const security = fs.readFileSync(path.join(DASH, 'src', 'screens', 'Security.jsx'), 'utf8');
    expect(security).not.toContain('first verified Mini App caller');
  });

  it('gates owner-only Admin Management navigation by viewer.isOwner', () => {
    const layout = fs.readFileSync(path.join(DASH, 'src', 'components', 'Layout.jsx'), 'utf8');
    const settings = fs.readFileSync(path.join(DASH, 'src', 'screens', 'Settings.jsx'), 'utf8');
    expect(layout).toMatch(/ownerOnly:\s*true/);
    expect(layout).toMatch(/!item\.ownerOnly\s*\|\|\s*Boolean\(viewer\?\.isOwner\)/);
    expect(settings).toMatch(/ownerOnly:\s*true/);
    expect(settings).toMatch(/!page\.ownerOnly\s*\|\|\s*isOwner/);
  });

  it('keeps credential and secret strings out of the dashboard source', () => {
    for (const { file, text } of allSource) {
      expect(/\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/.test(text), file).toBe(false);
      expect(/\bapp\d+:[A-Za-z0-9_-]{12,}\b/.test(text), file).toBe(false);
      expect(/sk_(live|test)_[A-Za-z0-9]{16,}/.test(text), file).toBe(false);
    }
  });
});
