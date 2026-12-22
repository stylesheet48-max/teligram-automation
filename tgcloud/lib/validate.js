// Input validation and normalization helpers. All throw AppError with
// code INVALID_INPUT (or INVALID_URL) so endpoints/handlers can map them.

import { AppError } from './errors.js';
import { LIMITS } from './constants.js';

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function invalid(message) {
  return new AppError('INVALID_INPUT', message);
}

export function parsePositiveInt(value, field, { min = 1, max = 2147483647 } = {}) {
  let n;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && /^\d{1,12}$/.test(value.trim())) n = Number(value.trim());
  else throw invalid(`${field} must be a positive integer.`);
  if (!Number.isInteger(n) || n < min || n > max) throw invalid(`${field} is out of range.`);
  return n;
}

export function parseLimit(value, fallback = LIMITS.DEFAULT_PAGE_SIZE, max = LIMITS.MAX_PAGE_SIZE) {
  if (value === undefined || value === null || value === '') return fallback;
  return parsePositiveInt(value, 'limit', { min: 1, max });
}

export function parseOffset(value) {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value === 'string' && value.trim() === '0') return 0;
  return parsePositiveInt(value, 'offset', { min: 0, max: 100000000 });
}

export function parseEnum(value, allowed, field) {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw invalid(`${field} must be one of: ${allowed.join(', ')}.`);
  }
  return value;
}

export function parseOptionalEnum(value, allowed, field) {
  if (value === undefined || value === null || value === '') return null;
  return parseEnum(value, allowed, field);
}

export function parseBoolean(value, field) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw invalid(`${field} must be true or false.`);
}

export function parseRequiredString(value, field, { min = 1, max = 500 } = {}) {
  if (typeof value !== 'string') throw invalid(`${field} is required.`);
  const s = value.trim();
  if (s.length < min) throw invalid(`${field} is required.`);
  if (s.length > max) throw invalid(`${field} must be at most ${max} characters.`);
  return s;
}

export function parseOptionalString(value, field, { max = 500 } = {}) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid(`${field} must be a string.`);
  const s = value.trim();
  if (s.length === 0) return null;
  if (s.length > max) throw invalid(`${field} must be at most ${max} characters.`);
  return s;
}

// Telegram user IDs are positive integers, stored as decimal text.
export function normalizeTelegramUserId(value, field = 'telegramId') {
  const s = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^[1-9]\d{0,19}$/.test(s)) throw invalid(`${field} must be a positive Telegram user ID.`);
  return s;
}

// Telegram chat IDs are negative integers (groups, supergroups, and channels).
export function normalizeTelegramGroupId(value, field = 'telegramGroupId') {
  const s = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^-\d{4,20}$/.test(s)) throw invalid(`${field} must be a negative Telegram chat ID (for example -1001234567890).`);
  return s;
}

export function sanitizeUsername(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim().replace(/^@/, '');
  if (!s) return null;
  return s.slice(0, LIMITS.MAX_USERNAME_LENGTH);
}

export function chunk(array, size) {
  const out = [];
  for (let i = 0; i < array.length; i += size) out.push(array.slice(i, i + size));
  return out;
}
