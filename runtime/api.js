// Local API dispatcher implementing the dashboard endpoint contract directly
// against the persistent Termux SQLite database and live Bot polling manager.

import { CHAT_ID_RE, PROVIDER_TOKEN_RE, SELECTION_MODES, TELEGRAM_ID_RE, redact, validateHttpUrl } from './security.js';
import { PROVIDER_SPECS, verifyProviderToken } from './providers.js';

const CONTENT_STATUSES = [
  'received', 'validating', 'validated', 'provider_pending', 'shortening',
  'ready', 'publishing', 'published', 'retry_wait', 'failed', 'rejected',
];

function err(code, message) {
  const e = new Error(message);
  e.code = code;
  e.name = 'EndpointError';
  e.description = message;
  e.parameters = { code };
  return e;
}

function viewerDto(admin) {
  if (!admin) return null;
  return {
    id: admin.id,
    telegramId: String(admin.telegram_id),
    username: admin.username || null,
    role: admin.role,
    status: admin.status,
    isOwner: admin.role === 'owner',
  };
}

function adminDto(admin, toIso) {
  return {
    ...viewerDto(admin),
    createdAt: toIso(admin.created_at),
    updatedAt: toIso(admin.updated_at),
  };
}

function providerView(row, store) {
  const spec = PROVIDER_SPECS[row.adapter_name];
  const hasToken = Boolean(row.api_token && row.api_token.trim().length >= 8);
  const adapterStatus = spec ? 'verified' : 'unverified';
  const enabled = Boolean(row.enabled);
  const approved = row.approval_status === 'approved';
  const verifiedCred = row.credential_status === 'verified' && hasToken;
  const usable = enabled && approved && adapterStatus === 'verified' && verifiedCred;
  let blockReason = null;
  if (!usable) {
    if (!approved) blockReason = 'Pending owner approval';
    else if (!verifiedCred) blockReason = 'API token missing or unverified';
    else if (!enabled) blockReason = 'Disabled by owner';
  }
  const latestLog = store.raw.prepare('SELECT request_status, error_code, created_at FROM provider_logs WHERE provider_id = ? ORDER BY id DESC LIMIT 1').get(row.id);
  return {
    id: row.id,
    providerName: row.provider_name,
    displayName: spec ? spec.displayName : row.provider_name,
    adapterName: row.adapter_name,
    enabled,
    approvalStatus: row.approval_status,
    selectionPriority: Number(row.selection_priority || 0),
    adapterStatus,
    credentialStatus: hasToken ? row.credential_status : 'missing',
    hasCredential: hasToken,
    supportsReporting: false,
    allowAutomaticSelection: usable,
    usable,
    blockReason,
    lastRequestStatus: latestLog?.request_status || null,
    lastErrorCode: latestLog?.error_code || null,
    lastRequestAt: latestLog ? store.toIso(latestLog.created_at) : null,
    createdAt: store.toIso(row.created_at),
    updatedAt: store.toIso(row.updated_at),
  };
}

export function createApiDispatcher(store, bot) {
  function requireOwner(admin) {
    if (!admin || admin.role !== 'owner') {
      throw err('OWNER_ONLY', 'Owner access is required for this action.');
    }
  }

  function getViewer() {
    return store.getActiveOwner();
  }

  function presentContentItem(row) {
    const link = store.raw.prepare("SELECT * FROM short_links WHERE content_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1").get(row.id);
    const pub = store.raw.prepare('SELECT * FROM publications WHERE content_id = ?').get(row.id);
    const med = store.raw.prepare('SELECT * FROM media WHERE content_id = ? ORDER BY id DESC LIMIT 1').get(row.id);
    const prov = link ? store.raw.prepare('SELECT id, provider_name FROM providers WHERE id = ?').get(link.provider_id) : null;
    return {
      id: row.id,
      sourceChatId: row.source_chat_id,
      sourceMessageId: row.source_message_id,
      senderTelegramId: row.sender_telegram_id,
      title: row.title,
      description: row.description,
      originalUrl: row.original_url,
      contentType: row.content_type,
      category: row.category || 'links',
      processingStatus: row.processing_status,
      lastError: row.last_error || null,
      shortUrl: link?.short_url || null,
      providerName: prov?.provider_name || null,
      publicationStatus: pub?.publication_status || 'pending',
      mediaType: med?.media_type || 'none',
      createdAt: store.toIso(row.created_at),
      updatedAt: store.toIso(row.updated_at),
    };
  }

  const handlers = {
    async getSettings() {
      const admin = getViewer();
      return {
        settings: {
          automationPaused: store.getMeta('automation_paused', false) === true,
          notifyOnFailure: store.getMeta('notify_on_failure', true) !== false,
          allowHttpUrls: store.getMeta('allow_http_urls', false) === true,
          allowHttpMedia: store.getMeta('allow_http_media', false) === true,
          autoPublishEnabled: store.getMeta('auto_publish_enabled', false) === true,
          maxPublicationRetries: 2,
          providerSelectionMode: store.getMeta('provider_selection_mode', 'manual'),
          defaultProviderId: store.getMeta('default_provider_id', null),
        },
        bot: bot.getStatus(),
        viewer: viewerDto(admin),
        system: {
          mode: 'termux-standalone',
          secureCredentialStorage: true,
          providerActivationAvailable: true,
          ownerInitializationConfigured: true,
          ownerInitializationNote: 'Running standalone in Termux with persistent local SQLite storage and live bot polling.',
          limits: { defaultPageSize: 25, maxPageSize: 100 },
          sessionTtlHours: 12,
          autoLockMinutes: 0,
          timezone: 'UTC',
        },
        generatedAt: new Date().toISOString(),
      };
    },

    async saveSettings(input) {
      const admin = getViewer();
      requireOwner(admin);
      const changed = [];
      const boolKeys = [
        ['automationPaused', 'automation_paused'],
        ['notifyOnFailure', 'notify_on_failure'],
        ['allowHttpUrls', 'allow_http_urls'],
        ['allowHttpMedia', 'allow_http_media'],
        ['autoPublishEnabled', 'auto_publish_enabled'],
      ];
      for (const [apiKey, metaKey] of boolKeys) {
        if (typeof input[apiKey] === 'boolean') {
          store.setMeta(metaKey, input[apiKey]);
          changed.push(apiKey);
        }
      }
      if (input.providerSelectionMode !== undefined) {
        if (!SELECTION_MODES.has(String(input.providerSelectionMode))) {
          throw err('INVALID_INPUT', 'providerSelectionMode must be manual, single, or automatic.');
        }
        store.setMeta('provider_selection_mode', String(input.providerSelectionMode));
        changed.push('providerSelectionMode');
      }
      if (input.defaultProviderId !== undefined) {
        if (input.defaultProviderId === null || input.defaultProviderId === '') {
          store.setMeta('default_provider_id', null);
          changed.push('defaultProviderId');
        } else {
          const id = Number(input.defaultProviderId);
          const p = store.raw.prepare('SELECT id FROM providers WHERE id = ?').get(id);
          if (!p) throw err('INVALID_INPUT', 'Selected default provider does not exist.');
          store.setMeta('default_provider_id', id);
          changed.push('defaultProviderId');
        }
      }
      if (changed.length > 0) {
        store.logActivity({ adminId: admin.id, action: 'settings.update', targetType: 'settings', targetId: changed.join(',') });
      }
      return {
        changed,
        dispatchedPendingContent: 0,
        bot: bot.getStatus(),
      };
    },

    async getDashboard() {
      const admin = getViewer();
      const statusRows = store.raw.prepare('SELECT processing_status AS status, COUNT(*) AS n FROM content GROUP BY processing_status').all();
      const byStatus = {};
      let totalContent = 0;
      for (const r of statusRows) {
        byStatus[r.status] = Number(r.n) || 0;
        totalContent += byStatus[r.status];
      }
      const published = byStatus.published || 0;
      const failed = byStatus.failed || 0;
      const rejected = byStatus.rejected || 0;
      const retryWait = byStatus.retry_wait || 0;
      const pending = Math.max(0, totalContent - published - failed - rejected);
      const linksGenerated = Number(store.raw.prepare('SELECT COUNT(*) AS c FROM short_links').get()?.c || 0);
      const unknownPublication = Number(store.raw.prepare("SELECT COUNT(*) AS c FROM publications WHERE publication_status = 'unknown_needs_reconciliation'").get()?.c || 0);

      const recentRows = store.raw.prepare('SELECT * FROM content ORDER BY created_at DESC, id DESC LIMIT 5').all();
      const actRows = store.raw.prepare('SELECT * FROM activity_logs ORDER BY created_at DESC, id DESC LIMIT 8').all();
      const recentActivity = actRows.map((row) => {
        const a = row.admin_id ? store.raw.prepare('SELECT telegram_id, username, role FROM admins WHERE id = ?').get(row.admin_id) : null;
        return {
          id: row.id,
          action: row.action,
          targetType: row.target_type,
          targetId: row.target_id,
          admin: a ? { telegramId: String(a.telegram_id), username: a.username, role: a.role } : null,
          createdAt: store.toIso(row.created_at),
        };
      });

      const provRows = store.raw.prepare('SELECT * FROM providers ORDER BY selection_priority ASC, id ASC').all();
      const provViews = provRows.map((r) => providerView(r, store));
      const unreadCount = Number(store.raw.prepare('SELECT COUNT(*) AS c FROM notifications WHERE read_at IS NULL').get()?.c || 0);

      return {
        generatedAt: new Date().toISOString(),
        viewer: viewerDto(admin),
        bot: bot.getStatus(),
        counts: {
          totalContent,
          linksGenerated,
          published,
          pending,
          failed,
          rejected,
          retryWait,
          unknownPublication,
        },
        processingSummary: CONTENT_STATUSES.map((s) => ({ status: s, count: byStatus[s] || 0 })),
        recentContent: recentRows.map(presentContentItem),
        recentActivity,
        providers: {
          items: provViews.map((v) => ({
            id: v.id,
            providerName: v.providerName,
            enabled: v.enabled,
            approvalStatus: v.approvalStatus,
            adapterStatus: v.adapterStatus,
            credentialStatus: v.credentialStatus,
            usable: v.usable,
            blockReason: v.blockReason,
          })),
          readyCount: provViews.filter((v) => v.usable).length,
          total: provViews.length,
        },
        earnings: {
          available: false,
          message: 'Provider earnings reporting is not available.',
          totals: [],
          lastSyncedAt: null,
        },
        alerts: { unreadCount },
      };
    },

    async getProviders() {
      const rows = store.raw.prepare('SELECT * FROM providers ORDER BY selection_priority ASC, id ASC').all();
      const items = rows.map((r) => providerView(r, store));
      return {
        providers: items,
        adapters: Object.values(PROVIDER_SPECS).map((s) => ({
          id: s.id,
          displayName: s.displayName,
          verificationStatus: 'verified',
          supportsReporting: false,
        })),
        rules: {
          selectionMode: store.getMeta('provider_selection_mode', 'manual'),
          defaultProviderId: store.getMeta('default_provider_id', null),
        },
        credentialStorage: {
          available: true,
          mode: 'local-sqlite-server-only',
          note: 'Stored only on your local server in data/linkflow.sqlite (never returned to the browser).',
        },
        generatedAt: new Date().toISOString(),
      };
    },

    async saveProvider(input) {
      const admin = getViewer();
      requireOwner(admin);
      const id = Number(input.providerId || input.id);
      const row = store.raw.prepare('SELECT * FROM providers WHERE id = ?').get(id);
      if (!row) throw err('NOT_FOUND', 'Provider not found.');
      const approvalStatus = ['pending', 'approved', 'rejected', 'suspended'].includes(input.approvalStatus)
        ? input.approvalStatus
        : row.approval_status;
      const priority = Number.isInteger(Number(input.selectionPriority)) ? Number(input.selectionPriority) : row.selection_priority;
      store.raw.prepare('UPDATE providers SET approval_status = ?, selection_priority = ?, updated_at = unixepoch() WHERE id = ?')
        .run(approvalStatus, priority, row.id);
      store.logActivity({ adminId: admin.id, action: 'provider.save', targetType: 'provider', targetId: row.id });
      const updated = store.raw.prepare('SELECT * FROM providers WHERE id = ?').get(row.id);
      return { provider: providerView(updated, store) };
    },

    async saveProviderCredential(input) {
      const admin = getViewer();
      requireOwner(admin);
      const id = Number(input.providerId || input.id);
      const row = store.raw.prepare('SELECT * FROM providers WHERE id = ?').get(id);
      if (!row) throw err('NOT_FOUND', 'Provider not found.');
      const action = String(input.action || 'save').toLowerCase();
      if (action === 'remove' || action === 'delete') {
        store.raw.prepare("UPDATE providers SET api_token = NULL, credential_status = 'missing', enabled = 0, updated_at = unixepoch() WHERE id = ?").run(row.id);
        store.logActivity({ adminId: admin.id, action: 'provider.credential.remove', targetType: 'provider', targetId: row.id });
        const updated = store.raw.prepare('SELECT * FROM providers WHERE id = ?').get(row.id);
        return { provider: providerView(updated, store), message: 'Provider API token removed.' };
      }
      const token = String(input.apiToken || input.token || '').trim();
      if (!PROVIDER_TOKEN_RE.test(token)) {
        throw err('INVALID_INPUT', 'API token must be 8–512 visible characters without spaces.');
      }
      const check = await verifyProviderToken(row.adapter_name, token);
      if (!check.ok) {
        store.logError({ module: 'provider.credential', code: check.code, error: check.message });
        throw err(check.code || 'PROVIDER_API_ERROR', check.message || 'Provider rejected the API token.');
      }
      store.raw.prepare("UPDATE providers SET api_token = ?, credential_status = 'verified', approval_status = 'approved', enabled = 1, updated_at = unixepoch() WHERE id = ?")
        .run(token, row.id);
      if (!store.getMeta('default_provider_id', null)) {
        store.setMeta('default_provider_id', row.id);
      }
      store.logActivity({ adminId: admin.id, action: 'provider.credential.save', targetType: 'provider', targetId: row.id });
      const updated = store.raw.prepare('SELECT * FROM providers WHERE id = ?').get(row.id);
      return { provider: providerView(updated, store), message: 'API token verified and provider enabled.' };
    },

    async testProvider(input) {
      const admin = getViewer();
      requireOwner(admin);
      const id = Number(input.providerId || input.id);
      const row = store.raw.prepare('SELECT * FROM providers WHERE id = ?').get(id);
      if (!row) throw err('NOT_FOUND', 'Provider not found.');
      if (!row.api_token) {
        throw err('PROVIDER_CREDENTIALS_UNAVAILABLE', 'No API token saved for this provider yet.');
      }
      const check = await verifyProviderToken(row.adapter_name, row.api_token);
      store.raw.prepare(`
        INSERT INTO provider_logs (provider_id, operation, request_status, http_status, error_code, created_at)
        VALUES (?, 'test', ?, ?, ?, unixepoch())
      `).run(row.id, check.ok ? 'success' : 'error', check.httpStatus ?? null, check.ok ? null : check.code);
      if (!check.ok) {
        throw err(check.code || 'PROVIDER_API_ERROR', check.message);
      }
      store.raw.prepare("UPDATE providers SET credential_status = 'verified', updated_at = unixepoch() WHERE id = ?").run(row.id);
      return { ok: true, shortUrl: check.shortUrl, provider: providerView(store.raw.prepare('SELECT * FROM providers WHERE id = ?').get(row.id), store) };
    },

    async setProviderStatus(input) {
      const admin = getViewer();
      requireOwner(admin);
      const id = Number(input.providerId || input.id);
      const row = store.raw.prepare('SELECT * FROM providers WHERE id = ?').get(id);
      if (!row) throw err('NOT_FOUND', 'Provider not found.');
      const enabled = Boolean(input.enabled);
      if (enabled && (!row.api_token || row.credential_status !== 'verified')) {
        throw err('PROVIDER_CREDENTIALS_UNAVAILABLE', 'Verify a valid API token before enabling this provider.');
      }
      if (enabled && row.approval_status !== 'approved') {
        store.raw.prepare("UPDATE providers SET approval_status = 'approved', enabled = 1, updated_at = unixepoch() WHERE id = ?").run(row.id);
      } else {
        store.raw.prepare('UPDATE providers SET enabled = ?, updated_at = unixepoch() WHERE id = ?').run(enabled ? 1 : 0, row.id);
      }
      store.logActivity({ adminId: admin.id, action: enabled ? 'provider.enable' : 'provider.disable', targetType: 'provider', targetId: row.id });
      return { provider: providerView(store.raw.prepare('SELECT * FROM providers WHERE id = ?').get(row.id), store) };
    },

    async getGroups() {
      const rows = store.raw.prepare('SELECT * FROM groups ORDER BY group_type ASC, updated_at DESC').all();
      return {
        groups: rows.map((r) => ({
          id: r.id,
          telegramGroupId: r.telegram_group_id,
          groupName: r.group_name,
          groupType: r.group_type,
          status: r.status,
          lastCheckedAt: store.toIso(r.last_checked_at),
          createdAt: store.toIso(r.created_at),
          updatedAt: store.toIso(r.updated_at),
        })),
        limits: { maxActiveSource: 1, maxActiveDestination: 1 },
      };
    },

    async saveGroup(input) {
      const admin = getViewer();
      requireOwner(admin);
      const chatId = String(input.telegramGroupId || '').trim();
      if (!CHAT_ID_RE.test(chatId)) {
        throw err('INVALID_INPUT', 'Telegram chat ID must be a negative number (e.g. -1001234567890).');
      }
      const groupType = input.groupType === 'destination' ? 'destination' : 'source';
      const status = input.status === 'inactive' ? 'inactive' : 'active';
      const groupName = typeof input.groupName === 'string' && input.groupName.trim() ? input.groupName.trim().slice(0, 120) : null;
      const saved = store.upsertGroup({ telegramGroupId: chatId, groupType, groupName, status });
      store.logActivity({ adminId: admin.id, action: 'group.save', targetType: 'group', targetId: saved.id });
      return {
        group: {
          id: saved.id,
          telegramGroupId: saved.telegram_group_id,
          groupName: saved.group_name,
          groupType: saved.group_type,
          status: saved.status,
          createdAt: store.toIso(saved.created_at),
          updatedAt: store.toIso(saved.updated_at),
        },
      };
    },

    async getContent(input) {
      const limit = Math.min(100, Math.max(1, Number(input.limit) || 25));
      const offset = Math.max(0, Number(input.offset) || 0);
      const conds = [];
      const params = [];
      if (input.status) { conds.push('processing_status = ?'); params.push(String(input.status)); }
      if (input.category) { conds.push('category = ?'); params.push(String(input.category)); }
      if (input.search) {
        const q = `%${String(input.search).trim()}%`;
        conds.push('(title LIKE ? OR original_url LIKE ? OR description LIKE ?)');
        params.push(q, q, q);
      }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const total = Number(store.raw.prepare(`SELECT COUNT(*) AS c FROM content ${where}`).get(...params)?.c || 0);
      const rows = store.raw.prepare(`SELECT * FROM content ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
      return { items: rows.map(presentContentItem), total, limit, offset };
    },

    async getContentDetails(input) {
      const id = Number(input.contentId);
      const row = store.raw.prepare('SELECT * FROM content WHERE id = ?').get(id);
      if (!row) throw err('CONTENT_NOT_FOUND', 'Content item was not found.');
      const media = store.raw.prepare('SELECT * FROM media WHERE content_id = ? ORDER BY id DESC LIMIT 1').get(id);
      const shortLinks = store.raw.prepare('SELECT * FROM short_links WHERE content_id = ? ORDER BY id DESC').all(id);
      const pub = store.raw.prepare('SELECT * FROM publications WHERE content_id = ?').get(id);
      const tasks = store.raw.prepare('SELECT * FROM task_records WHERE content_id = ? ORDER BY id DESC').all(id);
      const errors = store.raw.prepare('SELECT * FROM error_logs WHERE content_id = ? ORDER BY id DESC').all(id);
      return {
        content: presentContentItem(row),
        media: media ? { id: media.id, mediaType: media.media_type, mediaUrl: media.media_url } : null,
        shortLinks: shortLinks.map((l) => {
          const p = store.raw.prepare('SELECT provider_name FROM providers WHERE id = ?').get(l.provider_id);
          return { id: l.id, providerId: l.provider_id, providerName: p?.provider_name || 'unknown', originalUrl: l.original_url, shortUrl: l.short_url, status: l.status, createdAt: store.toIso(l.created_at) };
        }),
        publication: pub ? {
          id: pub.id,
          destinationGroupId: pub.destination_group_id,
          destinationMessageId: pub.destination_message_id,
          publicationStatus: pub.publication_status,
          attempts: pub.attempts,
          lastError: pub.last_error,
          publishedAt: store.toIso(pub.published_at),
          updatedAt: store.toIso(pub.updated_at),
        } : null,
        tasks: tasks.map((t) => ({ id: t.id, taskType: t.task_type, taskStatus: t.task_status, attempts: t.attempts, lastError: t.last_error, updatedAt: store.toIso(t.updated_at) })),
        errors: errors.map((e) => ({ id: e.id, module: e.module, errorCode: e.error_code, errorMessage: e.error_message, createdAt: store.toIso(e.created_at) })),
        canRetry: true,
      };
    },

    async updateContent(input) {
      const id = Number(input.contentId);
      const row = store.raw.prepare('SELECT * FROM content WHERE id = ?').get(id);
      if (!row) throw err('CONTENT_NOT_FOUND', 'Content item was not found.');
      const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 300) : row.title;
      const description = typeof input.description === 'string' && input.description.trim() ? input.description.trim().slice(0, 3000) : row.description;
      let originalUrl = row.original_url;
      if (typeof input.originalUrl === 'string' && input.originalUrl.trim()) {
        const check = validateHttpUrl(input.originalUrl, { allowHttp: store.getMeta('allow_http_urls', false) === true });
        if (!check.ok) throw err('INVALID_URL', check.error);
        originalUrl = check.value;
      }
      store.raw.prepare('UPDATE content SET title = ?, description = ?, original_url = ?, updated_at = unixepoch() WHERE id = ?')
        .run(title, description, originalUrl, id);
      return { content: presentContentItem(store.raw.prepare('SELECT * FROM content WHERE id = ?').get(id)) };
    },

    async deleteContent(input) {
      const id = Number(input.contentId);
      store.raw.prepare('DELETE FROM short_links WHERE content_id = ?').run(id);
      store.raw.prepare('DELETE FROM publications WHERE content_id = ?').run(id);
      store.raw.prepare('DELETE FROM media WHERE content_id = ?').run(id);
      store.raw.prepare('DELETE FROM content WHERE id = ?').run(id);
      return { deleted: true, contentId: id };
    },

    async retryContent() {
      return { ok: true, message: 'Send the link to your Telegram bot in Termux to shorten it again with your active provider.' };
    },

    async getLinks(input) {
      const limit = Math.min(100, Math.max(1, Number(input.limit) || 25));
      const offset = Math.max(0, Number(input.offset) || 0);
      const conds = [];
      const params = [];
      if (input.providerId) { conds.push('provider_id = ?'); params.push(Number(input.providerId)); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const total = Number(store.raw.prepare(`SELECT COUNT(*) AS c FROM short_links ${where}`).get(...params)?.c || 0);
      const rows = store.raw.prepare(`SELECT * FROM short_links ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
      return {
        items: rows.map((l) => {
          const p = store.raw.prepare('SELECT provider_name FROM providers WHERE id = ?').get(l.provider_id);
          const c = store.raw.prepare('SELECT title FROM content WHERE id = ?').get(l.content_id);
          return {
            id: l.id,
            contentId: l.content_id,
            contentTitle: c?.title || '—',
            providerId: l.provider_id,
            providerName: p?.provider_name || 'unknown',
            originalUrl: l.original_url,
            shortUrl: l.short_url,
            status: l.status,
            createdAt: store.toIso(l.created_at),
          };
        }),
        total,
        limit,
        offset,
      };
    },

    async getPublications(input) {
      const limit = Math.min(100, Math.max(1, Number(input.limit) || 25));
      const offset = Math.max(0, Number(input.offset) || 0);
      const conds = [];
      const params = [];
      if (input.status) { conds.push('publication_status = ?'); params.push(String(input.status)); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const total = Number(store.raw.prepare(`SELECT COUNT(*) AS c FROM publications ${where}`).get(...params)?.c || 0);
      const rows = store.raw.prepare(`SELECT * FROM publications ${where} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
      return {
        items: rows.map((r) => {
          const c = store.raw.prepare('SELECT title FROM content WHERE id = ?').get(r.content_id);
          return {
            id: r.id,
            contentId: r.content_id,
            contentTitle: c?.title || '—',
            destinationGroupId: r.destination_group_id,
            destinationMessageId: r.destination_message_id,
            publicationStatus: r.publication_status,
            attempts: r.attempts,
            lastError: r.last_error,
            publishedAt: store.toIso(r.published_at),
            createdAt: store.toIso(r.created_at),
            updatedAt: store.toIso(r.updated_at),
          };
        }),
        total,
        limit,
        offset,
      };
    },

    async getAnalytics(input) {
      const range = ['daily', 'weekly', 'monthly'].includes(input.range) ? input.range : 'weekly';
      const days = range === 'daily' ? 1 : (range === 'monthly' ? 30 : 7);
      const since = Math.floor(Date.now() / 1000) - days * 86400;
      const totalContent = Number(store.raw.prepare('SELECT COUNT(*) AS c FROM content WHERE created_at >= ?').get(since)?.c || 0);
      const totalLinks = Number(store.raw.prepare('SELECT COUNT(*) AS c FROM short_links WHERE created_at >= ?').get(since)?.c || 0);
      const totalPublished = Number(store.raw.prepare("SELECT COUNT(*) AS c FROM publications WHERE publication_status = 'published' AND updated_at >= ?").get(since)?.c || 0);
      const byStatus = store.raw.prepare('SELECT processing_status AS status, COUNT(*) AS count FROM content WHERE created_at >= ? GROUP BY processing_status').all(since);
      return {
        range,
        generatedAt: new Date().toISOString(),
        periodStart: store.toIso(since),
        periodEnd: new Date().toISOString(),
        activity: [],
        totals: { content: totalContent, links: totalLinks, published: totalPublished },
        statusBreakdown: byStatus,
        providerMetrics: [],
        lastEarningsSyncAt: null,
      };
    },

    async getEarnings(input) {
      const range = ['daily', 'weekly', 'monthly'].includes(input.range) ? input.range : 'weekly';
      return {
        range,
        sinceDate: null,
        available: false,
        message: 'Provider earnings reporting is not supported by the ShrinkMe/GPLinks shorten API.',
        currencyNote: null,
        totals: [],
        rows: [],
        lastSyncedAt: null,
        payoutStatus: 'not_available',
      };
    },

    async getLogs(input) {
      const kind = input.kind === 'error' ? 'error' : 'activity';
      const limit = Math.min(100, Math.max(1, Number(input.limit) || 25));
      const offset = Math.max(0, Number(input.offset) || 0);
      if (kind === 'error') {
        const total = Number(store.raw.prepare('SELECT COUNT(*) AS c FROM error_logs').get()?.c || 0);
        const rows = store.raw.prepare('SELECT * FROM error_logs ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?').all(limit, offset);
        return {
          kind,
          items: rows.map((r) => ({ id: r.id, module: r.module, errorCode: r.error_code, errorMessage: r.error_message, contentId: r.content_id, createdAt: store.toIso(r.created_at) })),
          total, limit, offset,
        };
      }
      const total = Number(store.raw.prepare('SELECT COUNT(*) AS c FROM activity_logs').get()?.c || 0);
      const rows = store.raw.prepare('SELECT * FROM activity_logs ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?').all(limit, offset);
      return {
        kind,
        items: rows.map((r) => {
          const a = r.admin_id ? store.raw.prepare('SELECT telegram_id, username, role FROM admins WHERE id = ?').get(r.admin_id) : null;
          return {
            id: r.id,
            action: r.action,
            targetType: r.target_type,
            targetId: r.target_id,
            admin: a ? { telegramId: String(a.telegram_id), username: a.username, role: a.role } : null,
            createdAt: store.toIso(r.created_at),
          };
        }),
        total, limit, offset,
      };
    },

    async getCategories() {
      const rows = store.raw.prepare('SELECT * FROM categories ORDER BY is_custom ASC, name ASC').all();
      return { categories: rows.map((r) => ({ id: r.id, slug: r.slug, name: r.name, isCustom: Boolean(r.is_custom) })), generatedAt: new Date().toISOString() };
    },

    async getNotifications() {
      const rows = store.raw.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 50').all();
      const unreadCount = Number(store.raw.prepare('SELECT COUNT(*) AS c FROM notifications WHERE read_at IS NULL').get()?.c || 0);
      return { unreadCount, items: rows, generatedAt: new Date().toISOString() };
    },

    async markNotificationsRead() {
      store.raw.prepare('UPDATE notifications SET read_at = unixepoch() WHERE read_at IS NULL').run();
      return { ok: true };
    },

    async manageAdmins(input) {
      const owner = getViewer();
      requireOwner(owner);
      const action = String(input.action || 'list');
      if (action === 'add') {
        const tgId = String(input.telegramId || '').trim();
        if (!TELEGRAM_ID_RE.test(tgId)) throw err('INVALID_INPUT', 'Telegram ID must be a positive number.');
        const role = input.role === 'owner' ? 'owner' : 'admin';
        const username = typeof input.username === 'string' && input.username.trim() ? input.username.trim().replace(/^@/, '').slice(0, 64) : null;
        store.raw.prepare(`
          INSERT INTO admins (telegram_id, username, role, status, created_at, updated_at)
          VALUES (?, ?, ?, 'active', unixepoch(), unixepoch())
          ON CONFLICT(telegram_id) DO UPDATE SET username = COALESCE(excluded.username, admins.username), role = excluded.role, status = 'active', updated_at = unixepoch()
        `).run(tgId, username, role);
        store.logActivity({ adminId: owner.id, action: 'admin.add', targetType: 'admin', targetId: tgId });
      } else if (action === 'disable' || action === 'enable') {
        const tgId = String(input.telegramId || '').trim();
        const target = store.getAdminByTelegramId(tgId);
        if (!target) throw err('NOT_FOUND', 'Administrator not found.');
        if (action === 'disable' && String(target.telegram_id) === String(owner.telegram_id)) {
          throw err('INVALID_INPUT', 'You cannot disable your own active owner account.');
        }
        store.raw.prepare('UPDATE admins SET status = ?, updated_at = unixepoch() WHERE id = ?').run(action === 'enable' ? 'active' : 'disabled', target.id);
        store.logActivity({ adminId: owner.id, action: `admin.${action}`, targetType: 'admin', targetId: tgId });
      }
      const rows = store.raw.prepare('SELECT * FROM admins ORDER BY role DESC, id ASC').all();
      return { admins: rows.map((r) => adminDto(r, store.toIso)), viewer: viewerDto(owner) };
    },

    async getAuthStatus() {
      return {
        pinConfigured: Boolean(store.getMeta('auth_password_hash', null)),
        sessionValid: true,
        sessionRequired: false,
        viewer: viewerDto(getViewer()),
      };
    },

    async getBackups() {
      return { backups: [], note: 'Your persistent database lives directly at data/linkflow.sqlite in Termux.' };
    },

    async getProviderResponses(input) {
      const limit = Math.min(100, Math.max(1, Number(input.limit) || 25));
      const rows = store.raw.prepare('SELECT * FROM provider_logs ORDER BY created_at DESC LIMIT ?').all(limit);
      return {
        items: rows.map((r) => ({ id: r.id, providerId: r.provider_id, contentId: r.content_id, operation: r.operation, requestStatus: r.request_status, httpStatus: r.http_status, errorCode: r.error_code, createdAt: store.toIso(r.created_at) })),
      };
    },

    async initializeOwner() {
      throw err('SETUP_COMPLETED', 'Initial owner setup is already complete.');
    },
  };

  async function dispatch(name, input = {}) {
    const fn = handlers[name];
    if (!fn) {
      throw err('NOT_FOUND', `Unknown endpoint "${redact(name, 60)}".`);
    }
    const safeInput = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const data = await fn(safeInput);
    return { success: true, data: data === undefined ? null : data };
  }

  return { dispatch, handlers };
}
