// URL validation and SSRF-oriented host checks.
// LinkFlow Bot does not fetch user-submitted URLs. Validation still blocks
// unsafe schemes, embedded credentials, localhost/private/link-local hosts and
// malformed Unicode hostnames so that stored/forwarded URLs can never be used
// to reach internal destinations by a provider or future integration.

import { LIMITS } from './constants.js';

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan', '.intranet', '.corp'];
const BLOCKED_HOSTS = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback', '0.0.0.0']);

function fail(message, code = 'INVALID_URL') {
  return { ok: false, code, message };
}

function parseIpv4(host) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  const parts = host.split('.').map((p) => Number(p));
  if (parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
  return parts;
}

function isUnsafeIpv4([a, b, c]) {
  if (a === 0) return true; // "this" network
  if (a === 10) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, TEST-NET-1
  if (a === 192 && b === 168) return true; // private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

function isUnsafeIpv6(address) {
  const a = address.toLowerCase();
  if (a === '::' || a === '::1') return true;
  if (a.startsWith('::ffff:')) return true; // IPv4-mapped: reject entirely (avoids embedded-private bypasses)
  if (a.startsWith('64:ff9b:')) return true; // NAT64
  if (a.startsWith('fc') || a.startsWith('fd')) return true; // unique local fc00::/7
  if (/^fe[89ab]/.test(a)) return true; // link-local fe80::/10
  if (a.startsWith('ff')) return true; // multicast
  if (a.startsWith('2001:db8')) return true; // documentation
  if (a.startsWith('100::')) return true; // discard prefix
  return false;
}

export function isUnsafeHost(hostname) {
  if (!hostname) return true;
  let host = String(hostname).toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (!host || host.length > 253) return true;
  if (BLOCKED_HOSTS.has(host)) return true;
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;

  const ipv4 = parseIpv4(host);
  if (ipv4) return isUnsafeIpv4(ipv4);

  if (host.includes(':')) return isUnsafeIpv6(host);

  // Require a public-looking domain with at least two labels. Single-label
  // names are intranet-style hosts and are rejected.
  if (!host.includes('.')) return true;
  const labels = host.split('.');
  for (const label of labels) {
    if (!label || label.length > 63) return true;
    if (label.startsWith('-') || label.endsWith('-')) return true;
    if (!/^[a-z0-9-]+$/.test(label)) return true;
  }
  const tld = labels[labels.length - 1];
  if (tld.length < 2 || /^\d+$/.test(tld)) return true;
  return false;
}

function validateUrl(raw, { allowHttp = false, maxLength = LIMITS.MAX_URL_LENGTH, label = 'URL' } = {}) {
  if (typeof raw !== 'string') return fail(`A valid ${label} is required.`);
  const value = raw.trim();
  if (!value) return fail(`${label} is required.`);
  if (value.length > maxLength) return fail(`${label} must be at most ${maxLength} characters.`);
  if (/[\u0000-\u0020\u007f]/.test(value)) return fail(`${label} contains invalid characters.`);

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return fail(`${label} is malformed.`);
  }

  const protocol = parsed.protocol.toLowerCase();
  const allowedProtocols = allowHttp ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(protocol)) {
    return fail(allowHttp ? `${label} must use http or https.` : `${label} must use HTTPS.`);
  }
  if (parsed.username || parsed.password) {
    return fail(`${label} must not contain embedded credentials.`);
  }
  if (!parsed.hostname) return fail(`${label} is missing a hostname.`);

  const hostname = parsed.hostname.toLowerCase();
  if (isUnsafeHost(hostname)) {
    return fail(`${label} host is not allowed.`);
  }

  return { ok: true, value: parsed.href, hostname };
}

export function validateOriginalUrl(raw, { allowHttp = false } = {}) {
  return validateUrl(raw, { allowHttp, maxLength: LIMITS.MAX_URL_LENGTH, label: 'Original URL' });
}

// Provider-returned short URLs must be public HTTPS URLs. They are never
// opened or fetched by the backend.
export function validateShortUrl(raw, { allowHttp = false } = {}) {
  return validateUrl(raw, { allowHttp, maxLength: 2048, label: 'Short URL' });
}

// External media URLs (photo/video links) are accepted instead of persistent
// Telegram file_id values. They must be public HTTPS URLs; backend code never
// fetches them. Telegram itself may fetch the URL to attach media, so private
// literal hosts and the same SSRF-oriented blocks apply.
export function validateMediaUrl(raw, { allowHttp = false } = {}) {
  const check = validateUrl(raw, { allowHttp, maxLength: LIMITS.MAX_URL_LENGTH, label: 'Media URL' });
  if (!check.ok) return check;
  let parsed;
  try {
    parsed = new URL(check.value);
  } catch {
    return fail('Media URL is malformed.');
  }
  if (parsed.port && !['80', '443'].includes(parsed.port)) {
    // Media links on uncommon ports are a common SSRF/abuse pattern. Rejecting
    // them is not a domain allowlist; every public hostname remains eligible.
    return fail('Media URL must use the standard port.');
  }
  return { ...check, value: parsed.href, hostname: parsed.hostname.toLowerCase() };
}

// Defense in depth for any future backend fetch/redirect handling. The bot's
// submitted URLs are never fetched by the backend; provider endpoints are
// pinned separately by adapters.
export function validateResolvedAddress(address) {
  if (typeof address !== 'string' || !address.trim()) return { ok: false, message: 'Invalid resolved address.' };
  let host = address.trim();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (parseIpv4(host)) {
    return isUnsafeIpv4(parseIpv4(host))
      ? { ok: false, message: 'Resolved address is private or reserved.' }
      : { ok: true };
  }
  if (host.includes(':') && /^[0-9a-f:]+$/i.test(host)) {
    return isUnsafeIpv6(host)
      ? { ok: false, message: 'Resolved address is private or reserved.' }
      : { ok: true };
  }
  return { ok: false, message: 'Resolved address is not an IP literal.' };
}

// Validate that a redirect target stays on the same HTTPS origin/host as the
// pinned endpoint. This is used after provider fetch responses to reject any
// unexpected off-host redirect.
export function validateRedirectTarget(initialUrl, finalUrl) {
  let a;
  let b;
  try {
    a = new URL(initialUrl);
    b = new URL(finalUrl);
  } catch {
    return { ok: false, message: 'Redirect target is malformed.' };
  }
  if (a.protocol !== 'https:' || b.protocol !== 'https:') {
    return { ok: false, message: 'Redirects must remain HTTPS.' };
  }
  if (a.hostname.toLowerCase() !== b.hostname.toLowerCase()) {
    return { ok: false, message: 'Off-host redirect rejected.' };
  }
  if (isUnsafeHost(b.hostname)) return { ok: false, message: 'Redirect target host is not allowed.' };
  return { ok: true, value: b.href };
}
