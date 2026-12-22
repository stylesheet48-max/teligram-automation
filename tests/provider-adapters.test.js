// Provider adapter and owner-only kv credential flow tests.
// All outbound HTTP is mocked via onFetch(); no real provider is contacted.

import { describe, it, expect, beforeEach } from 'vitest';
import { kv } from 'sdk';
import { eq } from 'sdk/db';
import {
  credentialKeyForAdapter,
  deleteProviderCredential,
  readProviderCredential,
  secretReferenceForAdapter,
  storeProviderCredential,
  supportsProviderCredentials,
} from '../tgcloud/lib/providers/credentials.js';
import { getAdapter } from '../tgcloud/lib/providers/registry.js';
import { encodeQuery } from '../tgcloud/lib/providers/http.js';
import { saveProviderRules } from '../tgcloud/lib/providers/rules.js';
import { ensureDefaultProviders } from '../tgcloud/lib/repository.js';
import generateShortLink from '../tgcloud/tasks/generateShortLink.js';
import {
  activityLogs, errorLogs, providers, providerCredentials, providerLogs, shortLinks,
} from '../tgcloud/schema.js';
import {
  saveProvider, saveProviderCredential, setProviderStatus, testProvider, getProviders,
} from './endpoints.js';
import {
  resetAll, seedAdmin, seedContent, seedProvider, seedTaskRecord, db, mockState, invoke, ctxFor,
  getContent, getPublication, enqueuedFor,
} from './helpers.js';
import { jsonResponse, onFetch } from './mocks/state.js';

const OWNER = '1001';
const ADMIN = '2002';
const GPLINKS_TOKEN = 'test_gplinks_token_1234567890';
const SHRINKME_TOKEN = 'test_shrinkme_token_1234567890';
const GPLINKS_SUCCESS = { status: 'success', shortenedUrl: 'https://gplinks.co/AbC1' };
const SHRINKME_SUCCESS = { status: 'success', shortenedUrl: 'https://shrinki.cc/XyZ9' };

async function seedOwnerAndProviders() {
  resetAll();
  await seedAdmin({ telegramId: OWNER, role: 'owner' });
  await seedAdmin({ telegramId: ADMIN, role: 'admin' });
  await ensureDefaultProviders();
}

function parseFetchUrl(index = 0) {
  const call = mockState.fetchCalls[index];
  expect(call, `fetch call ${index}`).toBeTruthy();
  return new URL(call.url);
}

describe('provider HTTP query building and credential helpers', () => {
  beforeEach(() => {
    resetAll();
  });

  it('supports only the allowlisted provider adapters and derives opaque references', () => {
    for (const name of ['gplinks', 'shrinkme', ' ShrinkMe ', 'GPLINKS']) {
      expect(supportsProviderCredentials(name), String(name)).toBe(true);
    }
    for (const name of ['', 'custom', 'gplinks-other', null, undefined, 42, {}]) {
      expect(supportsProviderCredentials(name), String(name)).toBe(false);
    }
    expect(credentialKeyForAdapter('gplinks')).toBe('provider:gplinks:api_token');
    expect(secretReferenceForAdapter('shrinkme')).toBe('kv:provider:shrinkme:api_token');
    expect(credentialKeyForAdapter('custom')).toBeNull();
    expect(secretReferenceForAdapter('custom')).toBeNull();
  });

  it('stores, reads, trims, rotates and deletes provider credentials through kv', async () => {
    await expect(storeProviderCredential('custom', 'token-value')).rejects.toMatchObject({ code: 'PROVIDER_NOT_APPROVED' });
    await expect(storeProviderCredential('gplinks', '')).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(storeProviderCredential('gplinks', 12345)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(await readProviderCredential('gplinks')).toBeNull();
    expect(await readProviderCredential('custom')).toBeNull();
    expect(await deleteProviderCredential('custom')).toBe(false);

    const ref = await storeProviderCredential('gplinks', ' first-token-value ');
    expect(ref).toBe('kv:provider:gplinks:api_token');
    expect(mockState.kvStore.get('provider:gplinks:api_token')).toBe(' first-token-value ');
    expect(await readProviderCredential('gplinks')).toBe('first-token-value');

    await storeProviderCredential('gplinks', 'second-token-value');
    expect(await readProviderCredential('gplinks')).toBe('second-token-value');

    expect(await deleteProviderCredential('gplinks')).toBe(true);
    expect(await readProviderCredential('gplinks')).toBeNull();
    expect(await deleteProviderCredential('gplinks')).toBe(false);

    // Non-string values are treated as absent, not executed or coerced.
    await kv.set('provider:gplinks:api_token', { nested: 'value' });
    expect(await readProviderCredential('gplinks')).toBeNull();
    await kv.set('provider:gplinks:api_token', '   ');
    expect(await readProviderCredential('gplinks')).toBeNull();
  });

  it('fails closed when kv operations throw', async () => {
    const originalGet = kv.get;
    const originalSet = kv.set;
    const originalDelete = kv.delete;
    try {
      kv.set = async () => { throw new Error('kv set failed'); };
      await expect(storeProviderCredential('gplinks', 'some-token-value'))
        .rejects.toMatchObject({ code: 'INTERNAL_ERROR' });

      kv.get = async () => { throw new Error('kv get failed'); };
      await expect(readProviderCredential('gplinks'))
        .rejects.toMatchObject({ code: 'PROVIDER_CREDENTIALS_UNAVAILABLE' });

      kv.delete = async () => { throw new Error('kv delete failed'); };
      expect(await deleteProviderCredential('gplinks')).toBe(false);
    } finally {
      kv.get = originalGet;
      kv.set = originalSet;
      kv.delete = originalDelete;
    }
  });

  it('URL-encodes every query parameter', () => {
    expect(encodeQuery({ api: 'a b&c=d/e+f', url: 'https://example.com/?x=1&y=2#z', omit: null, skip: undefined }))
      .toBe('api=a%20b%26c%3Dd%2Fe%2Bf&url=https%3A%2F%2Fexample.com%2F%3Fx%3D1%26y%3D2%23z');
  });
});

describe('GPLinks and ShrinkMe adapters — request and response handling', () => {
  beforeEach(() => {
    resetAll();
  });

  it('GPLinks calls the fixed endpoint with encoded api/url and normalizes success', async () => {
    await storeProviderCredential('gplinks', 'tok+en/with&special=chars');
    onFetch(() => jsonResponse(GPLINKS_SUCCESS));
    const originalUrl = 'https://example.com/path?a=1&b=two+three#frag';

    const result = await getAdapter('gplinks').createShortLink({ originalUrl, requestId: 'req-1' });

    expect(mockState.fetchCalls).toHaveLength(1);
    const fetched = new URL(mockState.fetchCalls[0].url);
    const expectedUrl = new URL(originalUrl).href;
    expect(`${fetched.origin}${fetched.pathname}`).toBe('https://api.gplinks.com/api');
    expect(fetched.searchParams.get('api')).toBe('tok+en/with&special=chars');
    expect(fetched.searchParams.get('url')).toBe(expectedUrl);
    expect(fetched.searchParams.has('alias')).toBe(false);
    expect(fetched.searchParams.has('format')).toBe(false);
    expect(mockState.fetchCalls[0].url).toContain('api=tok%2Ben%2Fwith%26special%3Dchars');
    expect(mockState.fetchCalls[0].url)
      .toContain(`url=${encodeURIComponent(expectedUrl)}`);
    expect(mockState.fetchCalls[0].method).toBe('GET');
    expect(result).toEqual({
      success: true,
      shortUrl: 'https://gplinks.co/AbC1',
      providerLinkId: null,
      requestId: 'req-1',
    });
  });

  it('ShrinkMe calls the fixed endpoint with encoded api/url and normalizes success', async () => {
    await storeProviderCredential('shrinkme', 'shrink_token_X&Y=Z/ok');
    onFetch(() => jsonResponse(SHRINKME_SUCCESS));
    const originalUrl = 'https://example.com/café?q=a+b&x=1#z';

    const result = await getAdapter('shrinkme').createShortLink({ originalUrl, requestId: 'req-2' });

    expect(mockState.fetchCalls).toHaveLength(1);
    const fetched = new URL(mockState.fetchCalls[0].url);
    const expectedUrl = new URL(originalUrl).href;
    expect(`${fetched.origin}${fetched.pathname}`).toBe('https://shrinkme.io/api');
    expect(fetched.searchParams.get('api')).toBe('shrink_token_X&Y=Z/ok');
    expect(fetched.searchParams.get('url')).toBe(expectedUrl);
    expect(fetched.searchParams.has('alias')).toBe(false);
    expect(fetched.searchParams.has('format')).toBe(false);
    expect(mockState.fetchCalls[0].url).toContain('api=shrink_token_X%26Y%3DZ%2Fok');
    expect(mockState.fetchCalls[0].url).toContain(`url=${encodeURIComponent(expectedUrl)}`);
    expect(result).toEqual({
      success: true,
      shortUrl: 'https://shrinki.cc/XyZ9',
      providerLinkId: null,
      requestId: 'req-2',
    });
  });

  it('GPLinks pins short links to GPLinks-operated domains and rejects other hosts', async () => {
    await storeProviderCredential('gplinks', GPLINKS_TOKEN);
    for (const host of ['gplinks.com', 'gplinks.co', 'gplinks.pro', 'gplinks.in', 'www.gplinks.co']) {
      onFetch(() => jsonResponse({ status: 'success', shortenedUrl: `https://${host}/ok1` }));
      const res = await getAdapter('gplinks').createShortLink({ originalUrl: 'https://example.com/a', requestId: null });
      expect(res.shortUrl, host).toBe(`https://${host}/ok1`);
    }
    for (const host of ['evil.example', 'gplinks.com.evil.example', 'notgplinks.com', 'shrinkme.io']) {
      onFetch(() => jsonResponse({ status: 'success', shortenedUrl: `https://${host}/bad1` }));
      await expect(getAdapter('gplinks').createShortLink({ originalUrl: 'https://example.com/a' }))
        .rejects.toMatchObject({ code: 'PROVIDER_API_ERROR', message: 'GPLinks returned a short link on an unexpected domain.' });
    }
  });

  it('ShrinkMe pins short links to shrinki.cc and rejects other hosts', async () => {
    await storeProviderCredential('shrinkme', SHRINKME_TOKEN);
    for (const host of ['shrinki.cc', 'sub.shrinki.cc']) {
      onFetch(() => jsonResponse({ status: 'success', shortenedUrl: `https://${host}/ok1` }));
      const res = await getAdapter('shrinkme').createShortLink({ originalUrl: 'https://example.com/a' });
      expect(res.shortUrl, host).toBe(`https://${host}/ok1`);
    }
    for (const host of ['shrinkme.io', 'evilshrinki.cc', 'shrinki.cc.evil.example', 'evil.example']) {
      onFetch(() => jsonResponse({ status: 'success', shortenedUrl: `https://${host}/bad1` }));
      await expect(getAdapter('shrinkme').createShortLink({ originalUrl: 'https://example.com/a' }))
        .rejects.toMatchObject({ code: 'PROVIDER_API_ERROR', message: 'ShrinkMe returned a short link on an unexpected domain.' });
    }
  });

  it('rejects malformed success payloads, unsafe short links and unchanged URLs', async () => {
    await storeProviderCredential('gplinks', GPLINKS_TOKEN);
    await storeProviderCredential('shrinkme', SHRINKME_TOKEN);
    const cases = [
      ['gplinks', { status: 'success', shortenedUrl: '' }, 'https://example.com/a'],
      ['gplinks', { status: 'success', shortenedUrl: 123 }, 'https://example.com/a'],
      ['gplinks', { status: 'success', shortenedUrl: 'http://gplinks.co/abc' }, 'https://example.com/a'],
      ['gplinks', { status: 'success', shortenedUrl: 'https://127.0.0.1/abc' }, 'https://example.com/a'],
      ['gplinks', { status: 'weird', shortenedUrl: 'https://gplinks.co/abc' }, 'https://example.com/a'],
      ['gplinks', { status: 'success', shortenedUrl: 'https://gplinks.co/abc' }, 'https://gplinks.co/abc'],
      ['shrinkme', { status: 'success', shortenedUrl: '' }, 'https://example.com/a'],
      ['shrinkme', { status: 'success', shortenedUrl: 'https://shrinki.cc/abc' }, 'https://shrinki.cc/abc'],
      ['shrinkme', { status: 'ok', shortenedUrl: 'https://shrinki.cc/abc' }, 'https://example.com/a'],
    ];
    for (const [id, body, originalUrl] of cases) {
      onFetch(() => jsonResponse(body));
      await expect(getAdapter(id).createShortLink({ originalUrl }), JSON.stringify(body))
        .rejects.toMatchObject({ code: 'PROVIDER_API_ERROR' });
    }
  });

  it('fails closed without a credential and never calls fetch', async () => {
    for (const id of ['gplinks', 'shrinkme']) {
      await expect(getAdapter(id).createShortLink({ originalUrl: 'https://example.com/a' }))
        .rejects.toMatchObject({ code: 'PROVIDER_CREDENTIALS_UNAVAILABLE' });
      await expect(getAdapter(id).validateConfiguration({}))
        .rejects.toMatchObject({ code: 'PROVIDER_CREDENTIALS_UNAVAILABLE' });
    }
    expect(mockState.fetchCalls).toHaveLength(0);
  });

  it('rejects invalid original URLs before any outbound request', async () => {
    await storeProviderCredential('gplinks', GPLINKS_TOKEN);
    for (const originalUrl of ['https://localhost/a', 'http://10.0.0.5/a', 'javascript:alert(1)', '', null]) {
      await expect(getAdapter('gplinks').createShortLink({ originalUrl }))
        .rejects.toMatchObject({ code: 'PROVIDER_API_ERROR' });
    }
    expect(mockState.fetchCalls).toHaveLength(0);
  });
});

describe('provider adapter error mapping and redaction', () => {
  beforeEach(() => {
    resetAll();
  });

  it('maps HTTP-200 error envelopes to fixed typed errors without echoing provider text or tokens', async () => {
    await storeProviderCredential('gplinks', GPLINKS_TOKEN);
    await storeProviderCredential('shrinkme', SHRINKME_TOKEN);

    const tokenCases = [
      ['gplinks', { status: 'error', message: 'Invalid API token SECRET_MARKER', shortenedUrl: '' }, 'GPLinks rejected the stored API token.'],
      ['gplinks', { status: 'error', message: 'Unauthorized API key', shortenedUrl: '' }, 'GPLinks rejected the stored API token.'],
      ['shrinkme', { status: 'error', message: 'Invalid API token SECRET_MARKER', shortenedUrl: '' }, 'ShrinkMe rejected the stored API token.'],
      ['shrinkme', { status: 'error', message: ['Invalid API token SECRET_MARKER'], shortenedUrl: '' }, 'ShrinkMe rejected the stored API token.'],
    ];
    for (const [id, body, expectedMessage] of tokenCases) {
      onFetch(() => jsonResponse(body));
      let caught;
      try {
        await getAdapter(id).createShortLink({ originalUrl: 'https://example.com/a' });
      } catch (err) {
        caught = err;
      }
      expect(caught, `${id} ${JSON.stringify(body)}`).toBeTruthy();
      expect(caught.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');
      expect(caught.message).toBe(expectedMessage);
      expect(caught.message).not.toContain('SECRET_MARKER');
      expect(caught.message).not.toContain(GPLINKS_TOKEN);
      expect(caught.message).not.toContain(SHRINKME_TOKEN);
    }

    for (const id of ['gplinks', 'shrinkme']) {
      onFetch(() => jsonResponse({ status: 'error', message: 'Something opaque SECRET_MARKER happened', shortenedUrl: '' }));
      await expect(getAdapter(id).createShortLink({ originalUrl: 'https://example.com/a' }))
        .rejects.toMatchObject({ code: 'PROVIDER_API_ERROR' });
    }

    onFetch(() => jsonResponse({ status: 'error', message: ['Alias already exists.'], shortenedUrl: '' }));
    await expect(getAdapter('shrinkme').createShortLink({ originalUrl: 'https://example.com/a' }))
      .rejects.toMatchObject({ code: 'PROVIDER_API_ERROR', message: 'ShrinkMe rejected the link request.' });
  });

  it('maps ShrinkMe daily quota and URL/domain errors', async () => {
    await storeProviderCredential('shrinkme', SHRINKME_TOKEN);
    for (const message of [
      'Your account has exceeded its daily created short links limit.',
      ['Your account has exceeded its daily created short links limit.'],
    ]) {
      onFetch(() => jsonResponse({ status: 'error', message, shortenedUrl: '' }));
      await expect(getAdapter('shrinkme').createShortLink({ originalUrl: 'https://example.com/a' }))
        .rejects.toMatchObject({
          code: 'RATE_LIMITED',
          message: 'ShrinkMe daily link quota reached.',
          details: { retryAfter: 86400 },
        });
    }
    for (const message of ['This domain is not allowed on our system.', 'URL is invalid.']) {
      onFetch(() => jsonResponse({ status: 'error', message, shortenedUrl: '' }));
      await expect(getAdapter('shrinkme').createShortLink({ originalUrl: 'https://example.com/a' }))
        .rejects.toMatchObject({ code: 'PROVIDER_API_ERROR', message: 'ShrinkMe rejected the destination URL.' });
    }
    onFetch(() => jsonResponse({ status: 'error', message: 'Too many requests', shortenedUrl: '' }));
    await expect(getAdapter('shrinkme').createShortLink({ originalUrl: 'https://example.com/a' }))
      .rejects.toMatchObject({ code: 'RATE_LIMITED', message: 'ShrinkMe rate limit reached.' });
  });

  it('maps GPLinks quota messages to RATE_LIMITED with a day-long retryAfter', async () => {
    await storeProviderCredential('gplinks', GPLINKS_TOKEN);
    onFetch(() => jsonResponse({ status: 'error', message: 'Daily limit reached', shortenedUrl: '' }));
    await expect(getAdapter('gplinks').createShortLink({ originalUrl: 'https://example.com/a' }))
      .rejects.toMatchObject({
        code: 'RATE_LIMITED',
        message: 'GPLinks rate limit or account quota reached.',
        details: { retryAfter: 86400 },
      });
  });

  it('maps HTTP 429, Retry-After and other non-2xx statuses', async () => {
    await storeProviderCredential('gplinks', GPLINKS_TOKEN);
    await storeProviderCredential('shrinkme', SHRINKME_TOKEN);

    for (const id of ['gplinks', 'shrinkme']) {
      onFetch(() => jsonResponse({ error: 'slow down' }, { status: 429, headers: { 'Retry-After': '120' } }));
      await expect(getAdapter(id).createShortLink({ originalUrl: 'https://example.com/a' }))
        .rejects.toMatchObject({ code: 'RATE_LIMITED', details: { retryAfter: 120 } });

      onFetch(() => jsonResponse({}, { status: 429, headers: { 'Retry-After': 'soon' } }));
      const invalidHeader = await getAdapter(id).createShortLink({ originalUrl: 'https://example.com/a' }).catch((e) => e);
      expect(invalidHeader.code).toBe('RATE_LIMITED');
      expect(invalidHeader.details).toBeNull();

      onFetch(() => jsonResponse({ error: 'SECRET_MARKER' }, { status: 500 }));
      const serverError = await getAdapter(id).createShortLink({ originalUrl: 'https://example.com/a' }).catch((e) => e);
      expect(serverError.code).toBe('PROVIDER_API_ERROR');
      expect(serverError.message).not.toContain('SECRET_MARKER');
      expect(serverError.message).not.toContain('https://');
    }
  });

  it('rejects HTML/non-JSON, oversized, empty and non-object responses', async () => {
    await storeProviderCredential('shrinkme', SHRINKME_TOKEN);
    const bodies = [
      { kind: 'json', body: '<html><body>Cloudflare SECRET_MARKER</body></html>' },
      { kind: 'empty', body: '' },
      { kind: 'json', body: JSON.stringify({ status: 'success', shortenedUrl: 'https://shrinki.cc/abc', pad: 'x'.repeat(9000) }) },
      { kind: 'json', body: JSON.stringify('just a string') },
      { kind: 'json', body: JSON.stringify(['array']) },
    ];
    for (const item of bodies) {
      onFetch(() => jsonResponse(item.body));
      const err = await getAdapter('shrinkme').createShortLink({ originalUrl: 'https://example.com/a' }).catch((e) => e);
      expect(err.code, item.kind).toBe('PROVIDER_API_ERROR');
      expect(err.message).not.toContain('SECRET_MARKER');
      expect(err.message).not.toContain('Cloudflare');
    }

    onFetch(() => ({
      status: 200,
      headers: { get: () => null },
      async text() { throw new Error('stream broken SECRET_MARKER'); },
    }));
    const readError = await getAdapter('shrinkme').createShortLink({ originalUrl: 'https://example.com/a' }).catch((e) => e);
    expect(readError.code).toBe('PROVIDER_API_ERROR');
    expect(readError.message).not.toContain('SECRET_MARKER');
  });

  it('never leaks the credential-bearing request URL when fetch throws', async () => {
    await storeProviderCredential('gplinks', GPLINKS_TOKEN);
    onFetch((url) => { throw new Error(`network failure for ${url}`); });
    const err = await getAdapter('gplinks').createShortLink({ originalUrl: 'https://example.com/a' }).catch((e) => e);
    expect(err.code).toBe('PROVIDER_API_ERROR');
    expect(err.message).toBe('GPLinks request failed before receiving a response.');
    expect(err.message).not.toContain(GPLINKS_TOKEN);
    expect(err.message).not.toContain('api.gplinks.com');
    expect(err.message).not.toContain('api=');
  });

  it('validateConfiguration validates with a fixed harmless URL and getReport stays unsupported', async () => {
    await storeProviderCredential('gplinks', GPLINKS_TOKEN);
    await storeProviderCredential('shrinkme', SHRINKME_TOKEN);
    for (const [id, success] of [['gplinks', GPLINKS_SUCCESS], ['shrinkme', SHRINKME_SUCCESS]]) {
      const before = mockState.fetchCalls.length;
      onFetch(() => jsonResponse(success));
      await expect(getAdapter(id).validateConfiguration({})).resolves.toEqual({ ok: true });
      const fetched = parseFetchUrl(before);
      expect(fetched.searchParams.get('url')).toBe('https://example.com/');
      await expect(getAdapter(id).getReport({})).rejects.toMatchObject({ code: 'PROVIDER_API_ERROR' });
    }
    onFetch(() => jsonResponse({ status: 'error', message: 'Invalid API token', shortenedUrl: '' }));
    await expect(getAdapter('gplinks').validateConfiguration({}))
      .rejects.toMatchObject({ code: 'PROVIDER_CREDENTIALS_UNAVAILABLE' });
  });
});

describe('saveProviderCredential — owner-only kv provisioning flow', () => {
  beforeEach(async () => {
    await seedOwnerAndProviders();
  });

  it('is owner-only and rejects unsupported adapters without storing anything', async () => {
    onFetch(() => jsonResponse(GPLINKS_SUCCESS));
    const adminRes = await invoke(saveProviderCredential, { providerId: 1, apiToken: GPLINKS_TOKEN }, ctxFor(ADMIN));
    expect(adminRes.ok).toBe(false);
    expect(adminRes.code).toBe('OWNER_ONLY');
    expect(adminRes.message).not.toContain(GPLINKS_TOKEN);

    const custom = await seedProvider({ providerName: 'custom-provider', adapterName: 'custom', selectionPriority: 30 });
    const customRes = await invoke(saveProviderCredential, { providerId: custom.id, apiToken: GPLINKS_TOKEN }, ctxFor(OWNER));
    expect(customRes.ok).toBe(false);
    expect(customRes.code).toBe('PROVIDER_NOT_APPROVED');
    expect(customRes.message).not.toContain(GPLINKS_TOKEN);

    expect(mockState.fetchCalls).toHaveLength(0);
    expect([...mockState.kvStore.keys()].filter((k) => k.startsWith('provider:'))).toHaveLength(0);
    const cred = await db.select().from(providerCredentials).where(eq(providerCredentials.providerId, 1)).get();
    expect(cred).toMatchObject({ credentialStatus: 'missing', secretReference: null });
  });

  it('validates providerId, action and token format before storing', async () => {
    const cases = [
      [{ apiToken: GPLINKS_TOKEN }, 'providerId'],
      [{ providerId: 'abc', apiToken: GPLINKS_TOKEN }, 'providerId'],
      [{ providerId: 999, apiToken: GPLINKS_TOKEN }, 'Provider not found'],
      [{ providerId: 1, action: 'replace', apiToken: GPLINKS_TOKEN }, 'action'],
      [{ providerId: 1 }, 'apiToken'],
      [{ providerId: 1, apiToken: 12345678 }, 'apiToken'],
      [{ providerId: 1, apiToken: '' }, 'apiToken'],
      [{ providerId: 1, apiToken: 'short' }, 'apiToken'],
      [{ providerId: 1, apiToken: 'has space in token' }, 'apiToken'],
      [{ providerId: 1, apiToken: 'has\ttabintoken' }, 'apiToken'],
      [{ providerId: 1, apiToken: 'x'.repeat(513) }, 'apiToken'],
    ];
    for (const [input, fragment] of cases) {
      const res = await invoke(saveProviderCredential, input, ctxFor(OWNER));
      expect(res.ok, JSON.stringify(input)).toBe(false);
      expect(res.code, JSON.stringify(input)).toBe('INVALID_INPUT');
      expect(res.message).toContain(fragment);
      expect(JSON.stringify(res)).not.toContain(GPLINKS_TOKEN);
    }
    expect(mockState.fetchCalls).toHaveLength(0);
    expect([...mockState.kvStore.keys()].filter((k) => k.startsWith('provider:'))).toHaveLength(0);
  });

  it('stores GPLinks token in kv only, validates live, keeps provider disabled, and enables end-to-end after approval', async () => {
    onFetch(() => jsonResponse(GPLINKS_SUCCESS));

    const res = await invoke(saveProviderCredential, { providerId: 1, apiToken: GPLINKS_TOKEN }, ctxFor(OWNER));
    expect(res.ok).toBe(true);
    expect(res.data.provider).toMatchObject({
      id: 1,
      adapterName: 'gplinks',
      enabled: false,
      approvalStatus: 'pending',
      credentialStatus: 'verified',
      usable: false,
    });
    expect(JSON.stringify(res.raw)).not.toContain(GPLINKS_TOKEN);
    expect(JSON.stringify(res.raw)).not.toMatch(/secretReference|secret_reference|kv:provider/);

    const cred = await db.select().from(providerCredentials).where(eq(providerCredentials.providerId, 1)).get();
    expect(cred).toMatchObject({
      credentialStatus: 'verified',
      secretReference: 'kv:provider:gplinks:api_token',
    });
    expect(JSON.stringify(cred)).not.toContain(GPLINKS_TOKEN);
    expect(mockState.kvStore.get('provider:gplinks:api_token')).toBe(GPLINKS_TOKEN);

    expect(mockState.fetchCalls).toHaveLength(1);
    const fetched = parseFetchUrl(0);
    expect(`${fetched.origin}${fetched.pathname}`).toBe('https://api.gplinks.com/api');
    expect(fetched.searchParams.get('api')).toBe(GPLINKS_TOKEN);
    expect(fetched.searchParams.get('url')).toBe('https://example.com/');

    const logs = await db.select().from(providerLogs).all();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ providerId: 1, requestStatus: 'success', errorCode: null });
    expect(JSON.stringify(logs)).not.toContain(GPLINKS_TOKEN);

    const activities = await db.select().from(activityLogs).all();
    expect(activities.some((a) => a.action === 'provider.credential.save' && a.targetId === '1')).toBe(true);
    expect(JSON.stringify(activities)).not.toContain(GPLINKS_TOKEN);

    // Still requires approval and explicit enable.
    const enableWhilePending = await invoke(setProviderStatus, { providerId: 1, enabled: true }, ctxFor(OWNER));
    expect(enableWhilePending.ok).toBe(false);
    expect(enableWhilePending.code).toBe('PROVIDER_NOT_APPROVED');
    await invoke(saveProvider, { id: 1, approvalStatus: 'approved' }, ctxFor(OWNER));
    const enable = await invoke(setProviderStatus, { providerId: 1, enabled: true }, ctxFor(OWNER));
    expect(enable.ok).toBe(true);
    expect(enable.data.provider).toMatchObject({ enabled: true, usable: true, blockReason: null, credentialStatus: 'verified' });

    // testProvider works with the verified credential and mocked fetch.
    const testRes = await invoke(testProvider, { providerId: 1 }, ctxFor(OWNER));
    expect(testRes.ok).toBe(true);
    expect(JSON.stringify(testRes.raw)).not.toContain(GPLINKS_TOKEN);
    expect(mockState.fetchCalls).toHaveLength(2);

    // Full generateShortLink task path persists only the normalized link.
    await saveProviderRules({ selectionMode: 'manual', defaultProviderId: 1 });
    const c = await seedContent({ processingStatus: 'shortening', originalUrl: 'https://example.com/article' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'queued' });
    onFetch(() => jsonResponse({ status: 'success', shortenedUrl: 'https://gplinks.co/Content9' }));
    await generateShortLink({ contentId: c.id, taskRecordId: rec.id }, { task: { name: 'generateShortLink' } });

    const links = await db.select().from(shortLinks).all();
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      contentId: c.id,
      providerId: 1,
      shortUrl: 'https://gplinks.co/Content9',
      providerLinkId: null,
      originalUrl: 'https://example.com/article',
    });
    expect((await getContent(c.id)).processingStatus).toBe('ready');
    expect(await getPublication(c.id)).toBeTruthy();
    expect(enqueuedFor('publishContent')).toHaveLength(1);
    expect(JSON.stringify(links)).not.toContain(GPLINKS_TOKEN);
    expect(JSON.stringify(await db.select().from(errorLogs).all())).not.toContain(GPLINKS_TOKEN);
  });

  it('supports ShrinkMe credentials and rotates them in kv', async () => {
    const tokenA = 'test_shrinkme_token_AAAA1111';
    const tokenB = 'test_shrinkme_token_BBBB2222';
    onFetch((url) => {
      const token = new URL(url).searchParams.get('api');
      return jsonResponse({ status: 'success', shortenedUrl: `https://shrinki.cc/${token === tokenA ? 'FromA' : 'FromB'}` });
    });

    const first = await invoke(saveProviderCredential, { providerId: 2, apiToken: tokenA }, ctxFor(OWNER));
    expect(first.ok).toBe(true);
    expect(first.data.provider.credentialStatus).toBe('verified');
    expect(JSON.stringify(first.raw)).not.toContain(tokenA);
    expect(mockState.kvStore.get('provider:shrinkme:api_token')).toBe(tokenA);
    expect(mockState.fetchCalls).toHaveLength(1);
    expect(parseFetchUrl(0).searchParams.get('url')).toBe('https://example.com/');

    const second = await invoke(saveProviderCredential, { providerId: 2, apiToken: tokenB }, ctxFor(OWNER));
    expect(second.ok).toBe(true);
    expect(mockState.kvStore.get('provider:shrinkme:api_token')).toBe(tokenB);
    const cred = await db.select().from(providerCredentials).where(eq(providerCredentials.providerId, 2)).get();
    expect(cred).toMatchObject({
      credentialStatus: 'verified',
      secretReference: 'kv:provider:shrinkme:api_token',
    });
    expect(JSON.stringify(cred)).not.toContain(tokenA);
    expect(JSON.stringify(cred)).not.toContain(tokenB);
    expect(parseFetchUrl(1).searchParams.get('api')).toBe(tokenB);
    const logs = await db.select().from(providerLogs).all();
    expect(logs).toHaveLength(2);
    expect(JSON.stringify(logs)).not.toContain(tokenA);
    expect(JSON.stringify(logs)).not.toContain(tokenB);
  });

  it('rejects a failed credential validation: deletes kv, marks rejected, disables provider and redacts responses/logs', async () => {
    const tokenA = 'test_gplinks_token_GOOD1111';
    const tokenB = 'test_gplinks_token_BAD2222';
    onFetch(() => jsonResponse(GPLINKS_SUCCESS));
    const stored = await invoke(saveProviderCredential, { providerId: 1, apiToken: tokenA }, ctxFor(OWNER));
    expect(stored.ok).toBe(true);
    await invoke(saveProvider, { id: 1, approvalStatus: 'approved' }, ctxFor(OWNER));
    const enabled = await invoke(setProviderStatus, { providerId: 1, enabled: true }, ctxFor(OWNER));
    expect(enabled.ok).toBe(true);

    onFetch(() => jsonResponse({
      status: 'error',
      message: `Invalid API token ${tokenB} SECRET_MARKER`,
      shortenedUrl: '',
    }));
    const failed = await invoke(saveProviderCredential, { providerId: 1, apiToken: tokenB }, ctxFor(OWNER));
    expect(failed.ok).toBe(false);
    expect(failed.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');
    expect(failed.message).toBe('GPLinks rejected the stored API token.');
    expect(JSON.stringify(failed)).not.toContain(tokenB);
    expect(JSON.stringify(failed)).not.toContain('SECRET_MARKER');

    expect(mockState.kvStore.has('provider:gplinks:api_token')).toBe(false);
    const cred = await db.select().from(providerCredentials).where(eq(providerCredentials.providerId, 1)).get();
    expect(cred).toMatchObject({ credentialStatus: 'rejected', secretReference: null });
    const provider = await db.select().from(providers).where(eq(providers.id, 1)).get();
    expect(provider.enabled).toBe(false);

    const logs = await db.select().from(providerLogs).all();
    expect(logs[logs.length - 1]).toMatchObject({
      providerId: 1,
      requestStatus: 'failed',
      errorCode: 'PROVIDER_CREDENTIALS_UNAVAILABLE',
    });
    for (const table of [providerCredentials, providers, providerLogs, activityLogs, errorLogs]) {
      const rows = await db.select().from(table).all();
      const text = JSON.stringify(rows);
      expect(text, table.__name).not.toContain(tokenA);
      expect(text, table.__name).not.toContain(tokenB);
      expect(text, table.__name).not.toContain('SECRET_MARKER');
    }

    // The rejected credential blocks enabling and selection.
    const reenable = await invoke(setProviderStatus, { providerId: 1, enabled: true }, ctxFor(OWNER));
    expect(reenable.ok).toBe(false);
    expect(reenable.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');
  });

  it('maps a 429 during provisioning to RATE_LIMITED and leaves no token stored', async () => {
    onFetch(() => jsonResponse({}, { status: 429, headers: { 'Retry-After': '90' } }));
    const res = await invoke(saveProviderCredential, { providerId: 2, apiToken: SHRINKME_TOKEN }, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('RATE_LIMITED');
    expect(res.message).toBe('ShrinkMe rate limit reached.');
    expect(JSON.stringify(res)).not.toContain(SHRINKME_TOKEN);
    expect(mockState.kvStore.has('provider:shrinkme:api_token')).toBe(false);
    const cred = await db.select().from(providerCredentials).where(eq(providerCredentials.providerId, 2)).get();
    expect(cred).toMatchObject({ credentialStatus: 'rejected', secretReference: null });
    const logs = await db.select().from(providerLogs).all();
    expect(logs[logs.length - 1]).toMatchObject({ requestStatus: 'failed', errorCode: 'RATE_LIMITED' });
  });

  it('removes a stored credential, disables the provider and logs the removal without secrets', async () => {
    onFetch(() => jsonResponse(GPLINKS_SUCCESS));
    await invoke(saveProviderCredential, { providerId: 1, apiToken: GPLINKS_TOKEN }, ctxFor(OWNER));
    await invoke(saveProvider, { id: 1, approvalStatus: 'approved' }, ctxFor(OWNER));
    await invoke(setProviderStatus, { providerId: 1, enabled: true }, ctxFor(OWNER));

    const removed = await invoke(saveProviderCredential, { providerId: 1, action: 'remove' }, ctxFor(OWNER));
    expect(removed.ok).toBe(true);
    expect(removed.data.removed).toBe(true);
    expect(removed.data.provider).toMatchObject({
      enabled: false,
      approvalStatus: 'approved',
      credentialStatus: 'missing',
      usable: false,
      blockReason: 'PROVIDER_CREDENTIALS_UNAVAILABLE',
    });
    expect(JSON.stringify(removed.raw)).not.toContain(GPLINKS_TOKEN);
    expect(mockState.kvStore.has('provider:gplinks:api_token')).toBe(false);
    const cred = await db.select().from(providerCredentials).where(eq(providerCredentials.providerId, 1)).get();
    expect(cred).toMatchObject({ credentialStatus: 'missing', secretReference: null });
    const provider = await db.select().from(providers).where(eq(providers.id, 1)).get();
    expect(provider.enabled).toBe(false);
    const activities = await db.select().from(activityLogs).all();
    expect(activities.some((a) => a.action === 'provider.credential.remove' && a.targetId === '1')).toBe(true);
    expect(JSON.stringify(activities)).not.toContain(GPLINKS_TOKEN);

    const adminRemove = await invoke(saveProviderCredential, { providerId: 1, action: 'remove' }, ctxFor(ADMIN));
    expect(adminRemove.code).toBe('OWNER_ONLY');
  });

  it('verified credential alone does not allow enabling an unapproved provider', async () => {
    onFetch(() => jsonResponse(SHRINKME_SUCCESS));
    await invoke(saveProviderCredential, { providerId: 2, apiToken: SHRINKME_TOKEN }, ctxFor(OWNER));
    const res = await invoke(setProviderStatus, { providerId: 2, enabled: true }, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('PROVIDER_NOT_APPROVED');
    const list = await invoke(getProviders, {}, ctxFor(OWNER));
    const view = list.data.providers.find((p) => p.id === 2);
    expect(view).toMatchObject({
      enabled: false,
      approvalStatus: 'pending',
      credentialStatus: 'verified',
      usable: false,
      blockReason: 'PROVIDER_NOT_APPROVED',
    });
    expect(JSON.stringify(list.raw)).not.toMatch(/secretReference|secret_reference/);
    expect(JSON.stringify(list.raw)).not.toContain(SHRINKME_TOKEN);
  });

  it('testProvider reports a mocked provider error with a fixed redacted message', async () => {
    onFetch(() => jsonResponse(SHRINKME_SUCCESS));
    await invoke(saveProviderCredential, { providerId: 2, apiToken: SHRINKME_TOKEN }, ctxFor(OWNER));
    onFetch(() => jsonResponse({
      status: 'error',
      message: `Invalid API token ${SHRINKME_TOKEN} SECRET_MARKER`,
      shortenedUrl: '',
    }));
    const res = await invoke(testProvider, { providerId: 2 }, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');
    expect(res.message).toBe('ShrinkMe rejected the stored API token.');
    expect(JSON.stringify(res)).not.toContain(SHRINKME_TOKEN);
    expect(JSON.stringify(res)).not.toContain('SECRET_MARKER');
    const errors = await db.select().from(errorLogs).all();
    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(errors)).not.toContain(SHRINKME_TOKEN);
    expect(JSON.stringify(errors)).not.toContain('SECRET_MARKER');
  });

  it('selection rejects a credential reference that does not match the provider adapter', async () => {
    await seedOwnerAndProviders();
    onFetch(() => jsonResponse(GPLINKS_SUCCESS));
    await invoke(saveProviderCredential, { providerId: 1, apiToken: GPLINKS_TOKEN }, ctxFor(OWNER));
    await invoke(saveProvider, { id: 1, approvalStatus: 'approved' }, ctxFor(OWNER));
    // Simulate a tampered/corrupted pointer that references another adapter's kv key.
    await db.update(providerCredentials)
      .set({ secretReference: 'kv:provider:shrinkme:api_token' })
      .where(eq(providerCredentials.providerId, 1))
      .run();
    const res = await invoke(setProviderStatus, { providerId: 1, enabled: true }, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');
    expect(res.message).toContain('does not match');
    const row = await db.select().from(providers).where(eq(providers.id, 1)).get();
    expect(row.enabled).toBe(false);
  });

  it('saveProvider refuses to change adapterName while a verified credential is stored', async () => {
    await seedOwnerAndProviders();
    onFetch(() => jsonResponse(GPLINKS_SUCCESS));
    await invoke(saveProviderCredential, { providerId: 1, apiToken: GPLINKS_TOKEN }, ctxFor(OWNER));
    const res = await invoke(saveProvider, { id: 1, adapterName: 'shrinkme' }, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('INVALID_INPUT');
    expect(res.message).toContain('Remove the stored provider credential');
    const row = await db.select().from(providers).where(eq(providers.id, 1)).get();
    expect(row.adapterName).toBe('gplinks');
    const cred = await db.select().from(providerCredentials).where(eq(providerCredentials.providerId, 1)).get();
    expect(cred).toMatchObject({
      credentialStatus: 'verified',
      secretReference: 'kv:provider:gplinks:api_token',
    });
    expect(mockState.kvStore.get('provider:gplinks:api_token')).toBe(GPLINKS_TOKEN);
  });

  it('saveProvider rejects apiToken and access_token secret-like fields', async () => {
    for (const key of ['apiToken', 'api_token', 'accessToken', 'access_token', 'providerToken', 'provider_token']) {
      const res = await invoke(saveProvider, { providerName: 'x-token-provider', adapterName: 'custom', [key]: 'value' }, ctxFor(OWNER));
      expect(res.ok, key).toBe(false);
      expect(res.code, key).toBe('INVALID_INPUT');
      expect(res.message, key).toContain('Credentials must not be submitted');
    }
    expect(await db.$count(providers)).toBe(2);
  });
});
