// Persistent local SQLite database for LinkFlow Bot (Termux Edition).
// Uses Node 22+ built-in node:sqlite (zero native npm builds needed on Android).
// Every query uses parameterized prepared statements.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { redact, sha256Hex } from './security.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DB_DIR = path.join(ROOT, 'data');
const DEFAULT_DB_PATH = path.join(DEFAULT_DB_DIR, 'linkflow.sqlite');

export const BUILTIN_CATEGORIES = Object.freeze([
  { slug: 'videos', name: 'Videos' },
  { slug: 'images', name: 'Images' },
  { slug: 'documents', name: 'Documents/Files' },
  { slug: 'links', name: 'Links' },
  { slug: 'text-posts', name: 'Text Posts' },
]);

export function openDatabase(dbPath = process.env.LINKFLOW_DB_PATH || DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    try { fs.chmodSync(dbPath, 0o600); } catch { /* ignore on filesystems without chmod */ }
  }
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      telegram_id TEXT NOT NULL UNIQUE,
      username TEXT,
      role TEXT NOT NULL DEFAULT 'admin',
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      telegram_group_id TEXT NOT NULL UNIQUE,
      group_name TEXT,
      group_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      last_checked_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS providers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider_name TEXT NOT NULL UNIQUE,
      adapter_name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      approval_status TEXT NOT NULL DEFAULT 'pending',
      selection_priority INTEGER NOT NULL DEFAULT 0,
      credential_status TEXT NOT NULL DEFAULT 'missing',
      api_token TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS content (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_chat_id TEXT NOT NULL,
      source_message_id TEXT NOT NULL,
      sender_telegram_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      original_url TEXT NOT NULL,
      content_type TEXT NOT NULL DEFAULT 'website',
      category TEXT NOT NULL DEFAULT 'links',
      processing_status TEXT NOT NULL DEFAULT 'received',
      idempotency_key TEXT NOT NULL UNIQUE,
      last_error TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content_id INTEGER NOT NULL,
      telegram_file_id TEXT,
      file_unique_id TEXT,
      media_type TEXT NOT NULL DEFAULT 'none',
      media_url TEXT,
      file_size INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS short_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content_id INTEGER NOT NULL,
      provider_id INTEGER NOT NULL,
      original_url TEXT NOT NULL,
      short_url TEXT NOT NULL,
      provider_link_id TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS publications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content_id INTEGER NOT NULL UNIQUE,
      destination_group_id TEXT,
      destination_message_id TEXT,
      publication_status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      published_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS task_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content_id INTEGER,
      task_type TEXT NOT NULL,
      task_status TEXT NOT NULL DEFAULT 'done',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_run_at INTEGER,
      last_error TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS provider_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider_id INTEGER,
      content_id INTEGER,
      operation TEXT NOT NULL DEFAULT 'shorten',
      request_status TEXT NOT NULL,
      http_status INTEGER,
      error_code TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS provider_earnings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider_id INTEGER NOT NULL,
      report_date TEXT NOT NULL,
      reported_clicks INTEGER,
      valid_visits INTEGER,
      reported_earnings REAL,
      currency TEXT,
      synced_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(provider_id, report_date)
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id INTEGER,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS error_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      module TEXT NOT NULL,
      error_code TEXT NOT NULL,
      error_message TEXT,
      content_id INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      audience TEXT NOT NULL DEFAULT 'owner',
      notification_type TEXT NOT NULL DEFAULT 'system',
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      content_id INTEGER,
      severity TEXT NOT NULL DEFAULT 'info',
      read_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      is_custom INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      admin_id INTEGER,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_content_status ON content(processing_status);
    CREATE INDEX IF NOT EXISTS idx_content_created ON content(created_at);
    CREATE INDEX IF NOT EXISTS idx_short_links_content ON short_links(content_id);
    CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_error_created ON error_logs(created_at);
  `);

  // Seed default providers (disabled/pending until token is added & verified).
  const insertProvider = db.prepare(`
    INSERT OR IGNORE INTO providers (provider_name, adapter_name, enabled, approval_status, selection_priority, credential_status)
    VALUES (?, ?, 0, 'pending', ?, 'missing')
  `);
  insertProvider.run('shrinkme', 'shrinkme', 10);
  insertProvider.run('gplinks', 'gplinks', 20);

  // Seed built-in categories.
  const insertCat = db.prepare(`
    INSERT OR IGNORE INTO categories (slug, name, is_custom)
    VALUES (?, ?, 0)
  `);
  for (const cat of BUILTIN_CATEGORIES) {
    insertCat.run(cat.slug, cat.name);
  }

  // Helpers
  const getMetaStmt = db.prepare('SELECT value FROM meta WHERE key = ?');
  const setMetaStmt = db.prepare(`
    INSERT INTO meta (key, value, updated_at) VALUES (?, ?, unixepoch())
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()
  `);
  const delMetaStmt = db.prepare('DELETE FROM meta WHERE key = ?');

  function getMeta(key, fallback = null) {
    const row = getMetaStmt.get(String(key));
    if (!row || row.value === null || row.value === undefined) return fallback;
    try { return JSON.parse(row.value); } catch { return row.value; }
  }

  function setMeta(key, value) {
    setMetaStmt.run(String(key), JSON.stringify(value));
  }

  function deleteMeta(key) {
    delMetaStmt.run(String(key));
  }

  function logActivity({ adminId = null, action, targetType = null, targetId = null }) {
    db.prepare(`
      INSERT INTO activity_logs (admin_id, action, target_type, target_id, created_at)
      VALUES (?, ?, ?, ?, unixepoch())
    `).run(adminId, String(action), targetType ? String(targetType) : null, targetId !== null && targetId !== undefined ? String(targetId) : null);
  }

  function logError({ module, code, error, contentId = null }) {
    const msg = redact(error && typeof error === 'object' ? (error.message || String(error)) : String(error || ''), 480);
    db.prepare(`
      INSERT INTO error_logs (module, error_code, error_message, content_id, created_at)
      VALUES (?, ?, ?, ?, unixepoch())
    `).run(String(module || 'app'), String(code || 'INTERNAL_ERROR'), msg, contentId);
  }

  function createSession(adminId, ttlHours = 12, rawToken) {
    const nowSec = Math.floor(Date.now() / 1000);
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowSec);
    const expiresAtSec = nowSec + ttlHours * 3600;
    db.prepare(`
      INSERT INTO sessions (token_hash, admin_id, expires_at, created_at)
      VALUES (?, ?, ?, unixepoch())
    `).run(sha256Hex(rawToken), adminId ?? null, expiresAtSec);
    return new Date(expiresAtSec * 1000).toISOString();
  }

  function verifySession(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') return null;
    const nowSec = Math.floor(Date.now() / 1000);
    const row = db.prepare('SELECT token_hash, admin_id, expires_at FROM sessions WHERE token_hash = ?').get(sha256Hex(rawToken));
    if (!row || Number(row.expires_at) <= nowSec) {
      if (row) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash);
      return null;
    }
    return row;
  }

  function deleteSession(rawToken) {
    if (!rawToken) return;
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256Hex(rawToken));
  }

  function clearAllSessions() {
    db.prepare('DELETE FROM sessions').run();
  }

  function getActiveOwner() {
    return db.prepare("SELECT * FROM admins WHERE role = 'owner' AND status = 'active' ORDER BY id ASC LIMIT 1").get() || null;
  }

  function getAdminByTelegramId(telegramId) {
    return db.prepare('SELECT * FROM admins WHERE telegram_id = ?').get(String(telegramId)) || null;
  }

  function upsertOwner(telegramId, username = 'owner') {
    const existing = getAdminByTelegramId(telegramId);
    if (existing) {
      db.prepare("UPDATE admins SET role = 'owner', status = 'active', updated_at = unixepoch() WHERE id = ?").run(existing.id);
      return getAdminByTelegramId(telegramId);
    }
    db.prepare(`
      INSERT INTO admins (telegram_id, username, role, status, created_at, updated_at)
      VALUES (?, ?, 'owner', 'active', unixepoch(), unixepoch())
    `).run(String(telegramId), username || null);
    return getAdminByTelegramId(telegramId);
  }

  function getActiveGroup(groupType) {
    return db.prepare("SELECT * FROM groups WHERE group_type = ? AND status = 'active' ORDER BY updated_at DESC, id DESC LIMIT 1").get(String(groupType)) || null;
  }

  function upsertGroup({ telegramGroupId, groupType, groupName = null, status = 'active' }) {
    const now = Math.floor(Date.now() / 1000);
    if (status === 'active') {
      db.prepare("UPDATE groups SET status = 'inactive', updated_at = ? WHERE group_type = ? AND telegram_group_id <> ?").run(now, groupType, String(telegramGroupId));
    }
    const existing = db.prepare('SELECT id FROM groups WHERE telegram_group_id = ?').get(String(telegramGroupId));
    if (existing) {
      db.prepare('UPDATE groups SET group_type = ?, group_name = COALESCE(?, group_name), status = ?, updated_at = ? WHERE id = ?')
        .run(groupType, groupName, status, now, existing.id);
    } else {
      db.prepare(`
        INSERT INTO groups (telegram_group_id, group_name, group_type, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(String(telegramGroupId), groupName, groupType, status, now, now);
    }
    return db.prepare('SELECT * FROM groups WHERE telegram_group_id = ?').get(String(telegramGroupId));
  }

  function toIso(epochSeconds) {
    if (epochSeconds === null || epochSeconds === undefined) return null;
    const n = Number(epochSeconds);
    if (!Number.isFinite(n) || n <= 0) return null;
    return new Date(n * 1000).toISOString();
  }

  return {
    raw: db,
    dbPath,
    getMeta,
    setMeta,
    deleteMeta,
    logActivity,
    logError,
    createSession,
    verifySession,
    deleteSession,
    clearAllSessions,
    getActiveOwner,
    getAdminByTelegramId,
    upsertOwner,
    getActiveGroup,
    upsertGroup,
    toIso,
    close: () => db.close(),
  };
}
