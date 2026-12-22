// Small, dependency-free text redaction helpers for logs.

const REDACTIONS = [
  // Telegram bot tokens: 123456789:AA... or URLs like /bot123456789:AA...
  [/\b(bot)?(\d{5,15}):([A-Za-z0-9_-]{25,})\b/gi, '$1[redacted-token]'],
  // tgcloud CLI tokens: app<id>:<secret>
  [/\bapp\d+:[A-Za-z0-9_-]{6,}\b/g, 'app[id]:[redacted]'],
  // Authorization headers and bearer/basic credentials
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
  // Common secret key/value pairs
  [/\b(api[_-]?key|apikey|token|secret|password|passwd|authorization|auth)\b(\s*[:=]\s*)([^\s&,;"']+)/gi, '$1$2[redacted]'],
  // Query-string values (could contain signed tokens) -> keep keys, mask values
  [/([?&])([A-Za-z0-9_.~-]+)=([^&#\s"']*)/g, '$1$2=[redacted]'],
];

export function redact(input, maxLength = 500) {
  let text = input instanceof Error
    ? `${input.name || 'Error'}: ${input.message || ''}`
    : String(input ?? '');
  for (const [pattern, replacement] of REDACTIONS) {
    text = text.replace(pattern, replacement);
  }
  // Collapse control characters and excessive whitespace
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length > maxLength) text = `${text.slice(0, Math.max(0, maxLength - 1))}…`;
  return text;
}

export function redactError(err, maxLength = 500) {
  const parts = [];
  if (err && typeof err === 'object') {
    const code = err.code ?? err.status ?? err.type;
    if (code !== undefined && code !== null) parts.push(String(code));
    if (err.description) parts.push(String(err.description));
    else if (err.message) parts.push(String(err.message));
  } else if (err !== undefined && err !== null) {
    parts.push(String(err));
  }
  return redact(parts.join(' '), maxLength);
}
