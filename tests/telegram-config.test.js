// Regression tests for the confirmed Telegram configuration:
// one bot (@Stylesheet_user_bot), source = group/supergroup only,
// destination = channel only, fail-closed owner configuration, and redaction.

import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'sdk/db';
import messageHandler from '../tgcloud/handlers/message.js';
import { checkGroupConnection } from '../tgcloud/lib/group-service.js';
import { ownerInitConfig } from '../tgcloud/lib/owner-config.js';
import { content, groups } from '../tgcloud/schema.js';
import { saveGroup, getSettings, initializeOwner } from './endpoints.js';
import {
  resetAll, seedAdmin, seedGroup, db, mockState, onApi, invoke, ctxFor,
} from './helpers.js';

const OWNER = '1001';
const ADMIN = '2002';
const SOURCE = '-1001111111111';
const DEST = '-1002222222222';
const OTHER_CHAT = '-1009999999999';
const FAKE_TOKEN = '123456789:AAFakeTokenValueThatIsLongEnough12345';

function mockChat(type, title = 'Test Chat') {
  onApi('getChat', async (params) => ({
    id: Number(params.chat_id),
    type,
    title,
  }));
}

function intakeMessage(overrides = {}) {
  return {
    message_id: 801,
    date: 1_700_000_000,
    chat: { id: Number(SOURCE), type: 'supergroup', title: 'Source Group' },
    from: { id: Number(OWNER), is_bot: false, first_name: 'Owner' },
    text: 'Title: Config Test\nDescription: Source intake regression\nURL: https://example.com/test',
    ...overrides,
  };
}

beforeEach(async () => {
  resetAll();
  ownerInitConfig.initialOwnerTelegramId = '';
  await seedAdmin({ telegramId: OWNER, role: 'owner' });
  await seedAdmin({ telegramId: ADMIN, role: 'admin' });
});

describe('Telegram chat validation — source must be a group or supergroup', () => {
  it('accepts a source Group and source Supergroup verified by getChat.type', async () => {
    for (const [index, type] of ['group', 'supergroup'].entries()) {
      const chatId = `-10011111111${index + 1}`;
      mockChat(type, `Source ${type}`);
      const res = await invoke(saveGroup, {
        telegramGroupId: chatId,
        groupType: 'source',
        groupName: `Source ${type}`,
        testConnection: true,
      }, ctxFor(OWNER));
      expect(res.ok, type).toBe(true);
      expect(res.data.check).toMatchObject({ ok: true, chatType: type, chatTitle: `Source ${type}`, error: null });
      const row = await db.select().from(groups).where(eq(groups.telegramGroupId, chatId)).get();
      expect(row).toMatchObject({ telegramGroupId: chatId, groupType: 'source', status: 'active' });
    }
  });

  it('rejects a source Channel reported by getChat before saving', async () => {
    mockChat('channel', 'Destination Channel');
    const res = await invoke(saveGroup, {
      telegramGroupId: SOURCE,
      groupType: 'source',
    }, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('INVALID_INPUT');
    expect(res.message).toContain('Telegram group or supergroup');
    expect(await db.$count(groups)).toBe(0);
  });

  it('never infers chat type from the numeric ID prefix', async () => {
    mockChat('channel', 'Looks Like A Supergroup ID');
    const check = await checkGroupConnection(SOURCE, { groupType: 'source' });
    expect(check.ok).toBe(false);
    expect(check.chatType).toBe('channel');
    expect(check.error).toContain('group or supergroup');
  });
});

describe('Telegram chat validation — destination must be a channel', () => {
  it('accepts a destination Channel verified by getChat.type', async () => {
    mockChat('channel', 'Destination Channel');
    const res = await invoke(saveGroup, {
      telegramGroupId: DEST,
      groupType: 'destination',
      groupName: 'Destination Channel',
      testConnection: true,
    }, ctxFor(OWNER));
    expect(res.ok).toBe(true);
    expect(res.data.group).toMatchObject({ telegramGroupId: DEST, groupType: 'destination', status: 'active' });
    expect(res.data.check).toMatchObject({ ok: true, chatType: 'channel', chatTitle: 'Destination Channel', error: null });
  });

  it('rejects a destination Group or Supergroup reported by getChat before saving', async () => {
    for (const type of ['group', 'supergroup']) {
      mockChat(type, `Destination ${type}`);
      const res = await invoke(saveGroup, {
        telegramGroupId: DEST,
        groupType: 'destination',
      }, ctxFor(OWNER));
      expect(res.ok, type).toBe(false);
      expect(res.code).toBe('INVALID_INPUT');
      expect(res.message).toContain('Telegram channel');
      expect(await db.$count(groups)).toBe(0);
    }
  });

  it('rejects an unsupported chat type such as private chat', async () => {
    mockChat('private', 'Private Chat');
    const res = await invoke(saveGroup, {
      telegramGroupId: DEST,
      groupType: 'destination',
    }, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('INVALID_INPUT');
    expect(await db.$count(groups)).toBe(0);
  });
});

describe('message handler — configured source group and active admins only', () => {
  it('accepts a valid submission from the configured source Group by an active admin', async () => {
    await seedGroup({ telegramGroupId: SOURCE, groupType: 'source', status: 'active' });
    await messageHandler(intakeMessage());
    const rows = await db.select().from(content).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sourceChatId: SOURCE,
      sourceMessageId: '801',
      senderTelegramId: OWNER,
      title: 'Config Test',
    });
    expect(mockState.enqueued.filter((task) => task.name === 'processContent')).toHaveLength(1);
  });

  it('ignores messages from a wrong chat ID even when it looks like a supergroup', async () => {
    await seedGroup({ telegramGroupId: SOURCE, groupType: 'source', status: 'active' });
    await messageHandler(intakeMessage({ chat: { id: Number(OTHER_CHAT), type: 'supergroup', title: 'Other Group' } }));
    expect(await db.$count(content)).toBe(0);
    expect(mockState.apiCalls).toHaveLength(0);
    expect(mockState.enqueued).toHaveLength(0);
  });

  it('ignores channel-type messages even if the chat ID matches the source configuration', async () => {
    await seedGroup({ telegramGroupId: SOURCE, groupType: 'source', status: 'active' });
    await messageHandler(intakeMessage({ chat: { id: Number(SOURCE), type: 'channel', title: 'Source Channel' } }));
    expect(await db.$count(content)).toBe(0);
    expect(mockState.enqueued).toHaveLength(0);
  });

  it('rejects a sender who is not an active LinkFlow administrator', async () => {
    await seedGroup({ telegramGroupId: SOURCE, groupType: 'source', status: 'active' });
    await messageHandler(intakeMessage({ from: { id: 9999, is_bot: false, first_name: 'Stranger' } }));
    expect(await db.$count(content)).toBe(0);
    expect(mockState.enqueued).toHaveLength(0);
    const replies = mockState.apiCalls.filter((call) => call.method === 'sendMessage');
    expect(replies).toHaveLength(1);
    expect(replies[0].params.text).toContain('Only active LinkFlow administrators');
  });
});

describe('secret handling and fail-closed owner configuration', () => {
  it('redacts token-like values from getChat failures before returning them', async () => {
    onApi('getChat', async () => {
      throw new Error(`Bad Request: chat not found token ${FAKE_TOKEN}`);
    });

    const check = await checkGroupConnection(DEST, { groupType: 'destination' });
    expect(check.ok).toBe(false);
    expect(check.error).toContain('[redacted-token]');
    expect(check.error).not.toContain(FAKE_TOKEN);
    expect(check.error).not.toContain('AAFakeTokenValueThatIsLongEnough12345');

    const res = await invoke(saveGroup, {
      telegramGroupId: DEST,
      groupType: 'destination',
    }, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('INVALID_INPUT');
    expect(res.message).not.toContain(FAKE_TOKEN);
    expect(res.message).not.toContain('AAFakeTokenValueThatIsLongEnough12345');
    expect(await db.$count(groups)).toBe(0);
  });

  it('keeps initialOwnerTelegramId empty and first-owner initialization disabled by default', async () => {
    expect(ownerInitConfig.initialOwnerTelegramId).toBe('');

    const settings = await invoke(getSettings, {}, ctxFor(OWNER));
    expect(settings.ok).toBe(true);
    expect(settings.data.system.ownerInitializationConfigured).toBe(false);

    const init = await invoke(initializeOwner, {}, ctxFor(OWNER));
    expect(init.ok).toBe(false);
    expect(init.code).toBe('SETUP_DISABLED');
    expect(await db.$count(groups)).toBe(0);
  });
});
