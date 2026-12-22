// Smoke test for the in-memory SDK mock + endpoint wrapper. Also verifies the
// fail-closed first-owner initialization and error envelope plumbing.

import { describe, it, expect, beforeEach } from 'vitest';
import { resetAll, seedAdmin, ctxFor, invoke } from './helpers.js';
import { getDashboard, initializeOwner } from './endpoints.js';
import { ownerInitConfig } from '../tgcloud/lib/owner-config.js';

describe('test harness smoke', () => {
  beforeEach(() => {
    resetAll();
    ownerInitConfig.initialOwnerTelegramId = '';
  });

  it('blocks public bootstrap until the configured owner initializes', async () => {
    const blocked = await invoke(getDashboard, {}, ctxFor(1001));
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe('ADMIN_ONLY');

    ownerInitConfig.initialOwnerTelegramId = '1001';
    const initialized = await invoke(initializeOwner, {}, ctxFor(1001));
    expect(initialized.ok).toBe(true);
    expect(initialized.data.viewer.role).toBe('owner');

    const res = await invoke(getDashboard, {}, ctxFor(1001));
    expect(res.ok).toBe(true);
    expect(res.data.viewer.role).toBe('owner');
    expect(res.data.counts.totalContent).toBe(0);
    expect(res.data.earnings.available).toBe(false);
  });

  it('returns a dashboard for a seeded administrator', async () => {
    await seedAdmin({ telegramId: '1001', role: 'admin' });
    const res = await invoke(getDashboard, {}, ctxFor(1001));
    expect(res.ok).toBe(true);
    expect(res.data.viewer).toMatchObject({ telegramId: '1001', role: 'admin', isOwner: false });
  });

  it('rejects a caller without verified init data', async () => {
    const res = await invoke(getDashboard, {}, {});
    expect(res.ok).toBe(false);
    expect(res.code).toBe('AUTH_REQUIRED');
  });
});
