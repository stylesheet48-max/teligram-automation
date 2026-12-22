// URL validation + SSRF-oriented host checks (ACCEPTANCE_TESTS §2).

import { describe, it, expect } from 'vitest';
import { validateOriginalUrl, validateShortUrl, isUnsafeHost } from '../tgcloud/lib/urls.js';

describe('validateOriginalUrl', () => {
  it('accepts valid HTTPS URLs and normalizes them', () => {
    const r = validateOriginalUrl('https://example.com/watch/123?x=1#t');
    expect(r.ok).toBe(true);
    expect(r.value).toBe('https://example.com/watch/123?x=1#t');
    expect(r.hostname).toBe('example.com');

    const sub = validateOriginalUrl('https://sub.domain.co.uk/path');
    expect(sub.ok).toBe(true);
  });

  it('handles internationalized hostnames safely via IDNA normalization', () => {
    const r = validateOriginalUrl('https://bücher.example/');
    expect(r.ok).toBe(true);
    expect(r.hostname).toBe('xn--bcher-kva.example');
    expect(validateOriginalUrl('https://xn--bcher-kva.example/').ok).toBe(true);
  });

  it('rejects malformed hostnames and invalid unicode', () => {
    expect(validateOriginalUrl('https://exa mple.com/').ok).toBe(false);
    expect(validateOriginalUrl('https://example..com/').ok).toBe(false);
    expect(validateOriginalUrl('https://-bad.example/').ok).toBe(false);
    expect(validateOriginalUrl('https://bad-.example/').ok).toBe(false);
    expect(validateOriginalUrl('https://exa\u0000mple.com/').ok).toBe(false);
    expect(validateOriginalUrl('https://' + 'a'.repeat(64) + '.com/').ok).toBe(false);
    expect(validateOriginalUrl('not a url').ok).toBe(false);
    expect(validateOriginalUrl('').ok).toBe(false);
    expect(validateOriginalUrl(null).ok).toBe(false);
    expect(validateOriginalUrl(12345).ok).toBe(false);
  });

  it('rejects unsafe schemes', () => {
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'ftp://example.com/file',
      'tg://resolve?domain=telegram',
      'mailto:user@example.com',
      'blob:https://example.com/uuid',
      'view-source:https://example.com',
    ]) {
      const r = validateOriginalUrl(url);
      expect(r.ok, url).toBe(false);
      expect(r.code).toBe('INVALID_URL');
    }
  });

  it('requires HTTPS unless allowHttp is enabled', () => {
    expect(validateOriginalUrl('http://example.com/').ok).toBe(false);
    const allowed = validateOriginalUrl('http://example.com/', { allowHttp: true });
    expect(allowed.ok).toBe(true);
    expect(validateOriginalUrl('http://example.com/').code).toBe('INVALID_URL');
  });

  it('rejects localhost/private/loopback/link-local destinations even with allowHttp', () => {
    const hosts = [
      'https://localhost/', 'https://localhost.localdomain/', 'https://app.localhost/',
      'https://127.0.0.1/', 'https://127.1/', 'https://2130706433/', 'https://0x7f000001/',
      'https://10.0.0.5/', 'https://172.16.0.1/', 'https://172.31.255.255/', 'https://192.168.1.10/',
      'https://169.254.169.254/latest/meta-data/', 'https://100.64.0.1/', 'https://0.0.0.0/',
      'https://[::1]/', 'https://[::]/', 'https://[fe80::1]/', 'https://[fc00::1]/',
      'https://[fd12:3456::1]/', 'https://[::ffff:127.0.0.1]/', 'https://[::ffff:7f00:1]/',
      'https://example.local/', 'https://metadata.google.internal/', 'https://router.home.arpa/',
      'https://intranet/', 'https://printer.local./',
    ];
    for (const url of hosts) {
      const r = validateOriginalUrl(url, { allowHttp: true });
      expect(r.ok, url).toBe(false);
      expect(r.code, url).toBe('INVALID_URL');
    }
  });

  it('rejects embedded credentials, whitespace and control characters', () => {
    expect(validateOriginalUrl('https://user:pass@example.com/').ok).toBe(false);
    expect(validateOriginalUrl('https://user@example.com/').ok).toBe(false);
    expect(validateOriginalUrl('https://example.com/a b').ok).toBe(false);
    expect(validateOriginalUrl('https://example.com/\nnext').ok).toBe(false);
    expect(validateOriginalUrl('https://example.com/\u0007').ok).toBe(false);
  });

  it('rejects URLs over the maximum length', () => {
    const long = 'https://example.com/' + 'a'.repeat(2100);
    const r = validateOriginalUrl(long);
    expect(r.ok).toBe(false);
    expect(r.code).toBe('INVALID_URL');
  });
});

describe('validateShortUrl', () => {
  it('accepts public HTTPS short URLs', () => {
    const r = validateShortUrl('https://short.example/abc');
    expect(r.ok).toBe(true);
  });

  it('rejects unsafe provider-returned URLs', () => {
    for (const url of ['javascript:alert(1)', 'http://short.example/abc', 'https://127.0.0.1/x', 'https://localhost/x', 'not-a-url', '']) {
      expect(validateShortUrl(url).ok, url).toBe(false);
    }
  });
});

describe('isUnsafeHost', () => {
  it('flags reserved ranges and allows normal public domains', () => {
    expect(isUnsafeHost('example.com')).toBe(false);
    expect(isUnsafeHost('a.b.example.co')).toBe(false);
    expect(isUnsafeHost('198.51.100.1')).toBe(true);
    expect(isUnsafeHost('203.0.113.5')).toBe(true);
    expect(isUnsafeHost('224.0.0.1')).toBe(true);
    expect(isUnsafeHost('255.255.255.255')).toBe(true);
    expect(isUnsafeHost('8.8.8.8')).toBe(false);
    expect(isUnsafeHost('')).toBe(true);
  });
});
