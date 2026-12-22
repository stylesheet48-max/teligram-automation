// Telegram intake handler tests (ACCEPTANCE_TESTS §1).

import { describe, it, expect, beforeEach } from 'vitest';
import messageHandler from '../tgcloud/handlers/message.js';
import { content, media, publications, settings as settingsTable, taskRecords } from '../tgcloud/schema.js';
import {
  resetAll, seedAdmin, seedGroup, db, mockState, enqueuedFor, failNextEnqueues,
} from './helpers.js';

const SOURCE_CHAT = -1001000000001;
const ADMIN_ID = 1001;

function makeMessage(overrides = {}) {
  return {
    message_id: 501,
    date: 1_700_000_000,
    chat: { id: SOURCE_CHAT, type: 'supergroup', title: 'Admin Group' },
    from: { id: ADMIN_ID, is_bot: false, first_name: 'Owner' },
    text: 'Title: My Title\nDescription: My description\nURL: https://example.com/page',
    ...overrides,
  };
}

function replies() {
  return mockState.apiCalls.filter((c) => c.method === 'sendMessage');
}

async function allContent() {
  return db.select().from(content).all();
}

beforeEach(async () => {
  resetAll();
  await seedAdmin({ telegramId: String(ADMIN_ID), role: 'owner' });
  await seedGroup({ telegramGroupId: String(SOURCE_CHAT), groupType: 'source', status: 'active' });
});

describe('message handler — intake restrictions', () => {
  it('ignores messages outside the configured source group', async () => {
    await messageHandler(makeMessage({ chat: { id: -1009999999999, type: 'supergroup' } }));
    expect(await allContent()).toHaveLength(0);
    expect(mockState.apiCalls).toHaveLength(0);
    expect(mockState.enqueued).toHaveLength(0);
  });

  it('ignores everything when no active source group is configured', async () => {
    resetAll();
    await seedAdmin({ telegramId: String(ADMIN_ID), role: 'owner' });
    await messageHandler(makeMessage());
    expect(await allContent()).toHaveLength(0);
    expect(mockState.enqueued).toHaveLength(0);
  });

  it('ignores messages from bots and non-group chats', async () => {
    await messageHandler(makeMessage({ from: { id: ADMIN_ID, is_bot: true } }));
    await messageHandler(makeMessage({ chat: { id: ADMIN_ID, type: 'private' } }));
    expect(await allContent()).toHaveLength(0);
    expect(mockState.apiCalls).toHaveLength(0);
  });

  it('ignores admin bot commands such as /start', async () => {
    await messageHandler(makeMessage({ text: '/start' }));
    expect(await allContent()).toHaveLength(0);
    expect(replies()).toHaveLength(0);
    expect(mockState.enqueued).toHaveLength(0);
  });

  it('rejects senders who are not active administrators', async () => {
    await messageHandler(makeMessage({ from: { id: 5555, is_bot: false } }));
    expect(await allContent()).toHaveLength(0);
    expect(mockState.enqueued).toHaveLength(0);
    expect(replies()).toHaveLength(1);
    expect(replies()[0].params.text).toContain('Only active LinkFlow administrators');
    expect(replies()[0].params.reply_parameters).toEqual({ message_id: 501, allow_sending_without_reply: true });
  });

  it('rejects senders whose admin account is disabled', async () => {
    await seedAdmin({ telegramId: '5555', role: 'admin', status: 'disabled' });
    await messageHandler(makeMessage({ from: { id: 5555, is_bot: false } }));
    expect(await allContent()).toHaveLength(0);
    expect(replies()[0].params.text).toContain('Only active LinkFlow administrators');
  });
});

describe('message handler — accepted submissions', () => {
  it('accepts a valid labeled text submission and persists content, publication and a queued task', async () => {
    await messageHandler(makeMessage());
    const rows = await allContent();
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.title).toBe('My Title');
    expect(row.description).toBe('My description');
    expect(row.originalUrl).toBe('https://example.com/page');
    expect(row.contentType).toBe('website');
    expect(row.processingStatus).toBe('received');
    expect(row.sourceChatId).toBe(String(SOURCE_CHAT));
    expect(row.sourceMessageId).toBe('501');
    expect(row.senderTelegramId).toBe(String(ADMIN_ID));
    expect(row.idempotencyKey).toBe(`${SOURCE_CHAT}:501`);
    expect(row.lastError).toBeNull();

    const pubs = await db.select().from(publications).all();
    expect(pubs).toHaveLength(1);
    expect(pubs[0].contentId).toBe(row.id);
    expect(pubs[0].publicationStatus).toBe('pending');
    expect(pubs[0].attempts).toBe(0);

    expect(mockState.enqueued).toHaveLength(1);
    expect(mockState.enqueued[0].name).toBe('processContent');
    expect(mockState.enqueued[0].input.contentId).toBe(row.id);
    expect(typeof mockState.enqueued[0].input.taskRecordId).toBe('number');

    const reply = replies()[0];
    expect(reply.params.chat_id).toBe(SOURCE_CHAT);
    expect(reply.params.text).toContain('✅ Received');
    expect(reply.params.text).toContain(`#${row.id}`);
    expect(reply.params.link_preview_options).toEqual({ is_disabled: true });
  });

  it('accepts the Original URL: and Link: label aliases and multi-line descriptions', async () => {
    await messageHandler(makeMessage({
      message_id: 502,
      text: 'Title: Alias Test\nDescription: First line\nsecond line continues\nOriginal URL: https://example.org/x',
    }));
    const rows = await allContent();
    expect(rows).toHaveLength(1);
    expect(rows[0].description).toBe('First line\nsecond line continues');
    expect(rows[0].originalUrl).toBe('https://example.org/x');
  });

  it('accepts an external Media: URL with a labeled caption and rejects Telegram photo attachments', async () => {
    await messageHandler(makeMessage({
      message_id: 503,
      text: undefined,
      caption: 'Title: Photo Post\nDescription: With an external photo URL\nURL: https://example.com/pic\nMedia: https://cdn.example.com/pic.jpg',
    }));
    const rows = await allContent();
    expect(rows).toHaveLength(1);
    expect(rows[0].contentType).toBe('website');
    const mediaRows = await db.select().from(media).all();
    expect(mediaRows).toHaveLength(1);
    expect(mediaRows[0].telegramFileId).toBeNull();
    expect(mediaRows[0].mediaUrl).toBe('https://cdn.example.com/pic.jpg');
    expect(mediaRows[0].mediaType).toBe('photo');
    expect(mockState.enqueued[0].name).toBe('processContent');

    const before = (await allContent()).length;
    await messageHandler(makeMessage({
      message_id: 506,
      text: undefined,
      caption: 'Title: Attached\nDescription: d\nURL: https://example.com/x',
      photo: [{ file_id: 'large_file_id', file_unique_id: 'u_large', width: 1280, height: 720, file_size: 120000 }],
    }));
    expect(await allContent()).toHaveLength(before);
    const last = replies()[replies().length - 1].params.text;
    expect(last).toContain('Telegram photo/video attachments are not accepted');
  });

  it('accepts an external video URL and marks the content type as video', async () => {
    await messageHandler(makeMessage({
      message_id: 504,
      text: undefined,
      caption: 'Title: Video Post\nDescription: With an external video URL\nURL: https://example.com/vid\nVideo: https://cdn.example.com/video.mp4',
    }));
    const rows = await allContent();
    expect(rows).toHaveLength(1);
    expect(rows[0].contentType).toBe('video');
    const mediaRows = await db.select().from(media).all();
    expect(mediaRows).toHaveLength(1);
    expect(mediaRows[0].mediaType).toBe('video');
    expect(mediaRows[0].mediaUrl).toBe('https://cdn.example.com/video.mp4');
    expect(mediaRows[0].telegramFileId).toBeNull();
  });

  it('accepts a category label and rejects unsupported categories', async () => {
    await messageHandler(makeMessage({
      message_id: 508,
      text: 'Title: Categorized\nDescription: d\nURL: https://example.com/x\nCategory: tutorial',
    }));
    const rows = await allContent();
    expect(rows[0].category).toBe('tutorial');
    const before = rows.length;
    await messageHandler(makeMessage({
      message_id: 509,
      text: 'Title: Bad cat\nDescription: d\nURL: https://example.com/x\nCategory: unknown-cat',
    }));
    expect(await allContent()).toHaveLength(before);
  });

  it('does not download media or call getFile for external media URLs', async () => {
    await messageHandler(makeMessage({
      message_id: 505,
      text: 'Title: Media URL\nDescription: d\nURL: https://example.com/x\nMedia: https://cdn.example.com/p.jpg',
    }));
    expect(mockState.apiCalls.every((c) => c.method === 'sendMessage')).toBe(true);
  });
});

describe('message handler — rejected submissions', () => {
  async function expectRejected(message, expectedFragment, expectedCode) {
    const before = replies().length;
    await messageHandler(message);
    expect(await allContent()).toHaveLength(0);
    expect(mockState.enqueued).toHaveLength(0);
    expect(replies()).toHaveLength(before + 1);
    const text = replies()[replies().length - 1].params.text;
    expect(text).toContain('Submission rejected');
    if (expectedCode) expect(text).toContain(expectedCode);
    if (expectedFragment) expect(text).toContain(expectedFragment);
  }

  it('rejects missing title', async () => {
    await expectRejected(makeMessage({ message_id: 601, text: 'Description: d\nURL: https://example.com/x' }), 'Title is required', 'INVALID_INPUT');
  });

  it('rejects blank title', async () => {
    await expectRejected(makeMessage({ message_id: 602, text: 'Title:   \nDescription: d\nURL: https://example.com/x' }), 'Title is required', 'INVALID_INPUT');
  });

  it('rejects missing description', async () => {
    await expectRejected(makeMessage({ message_id: 603, text: 'Title: t\nURL: https://example.com/x' }), 'Description is required', 'INVALID_INPUT');
  });

  it('rejects missing URL', async () => {
    await expectRejected(makeMessage({ message_id: 604, text: 'Title: t\nDescription: d' }), 'URL is required', 'INVALID_INPUT');
  });

  it('rejects malformed URLs', async () => {
    await expectRejected(makeMessage({ message_id: 605, text: 'Title: t\nDescription: d\nURL: notaurl' }), 'malformed', 'INVALID_URL');
  });

  it('rejects unsupported URL schemes', async () => {
    await expectRejected(makeMessage({ message_id: 606, text: 'Title: t\nDescription: d\nURL: javascript:alert(1)' }), 'must use HTTPS', 'INVALID_URL');
    await expectRejected(makeMessage({ message_id: 607, text: 'Title: t\nDescription: d\nURL: file:///etc/passwd' }), 'must use HTTPS', 'INVALID_URL');
  });

  it('rejects http URLs by default and accepts them only when allowHttpUrls is enabled', async () => {
    await expectRejected(makeMessage({ message_id: 608, text: 'Title: t\nDescription: d\nURL: http://example.com/x' }), 'must use HTTPS', 'INVALID_URL');
    await db.insert(settingsTable).values({
      settingKey: 'allow_http_urls', settingValue: 'true', updatedAt: new Date(),
    }).run();
    await messageHandler(makeMessage({ message_id: 609, text: 'Title: t\nDescription: d\nURL: http://example.com/x' }));
    expect(await allContent()).toHaveLength(1);
  });

  it('rejects unlabeled text with format help', async () => {
    await expectRejected(makeMessage({ message_id: 610, text: 'just some random text' }), 'labels', 'INVALID_INPUT');
  });

  it('rejects duplicate labels', async () => {
    await expectRejected(
      makeMessage({ message_id: 611, text: 'Title: a\nTitle: b\nDescription: d\nURL: https://example.com/x' }),
      'more than once',
      'INVALID_INPUT',
    );
  });

  it('rejects unsupported attachments like documents', async () => {
    await expectRejected(
      makeMessage({ message_id: 612, document: { file_id: 'doc1' } }),
      'Only text, photo, or video',
      'INVALID_INPUT',
    );
  });

  it('rejects overlong titles and descriptions', async () => {
    await expectRejected(makeMessage({ message_id: 613, text: `Title: ${'x'.repeat(301)}\nDescription: d\nURL: https://example.com/x` }), 'at most 300', 'INVALID_INPUT');
    await expectRejected(makeMessage({ message_id: 614, text: `Title: t\nDescription: ${'y'.repeat(3001)}\nURL: https://example.com/x` }), 'at most 3000', 'INVALID_INPUT');
  });

  it('replies with format help when an admin sends an empty message', async () => {
    await messageHandler(makeMessage({ message_id: 615, text: '   ' }));
    expect(await allContent()).toHaveLength(0);
    expect(replies()).toHaveLength(1);
    expect(replies()[0].params.text).toContain('Send Title:, Description: and URL: in one message to submit content.');
  });
});

describe('message handler — idempotency', () => {
  it('prevents duplicate submissions for the same source chat + message id', async () => {
    await messageHandler(makeMessage({ message_id: 700 }));
    await messageHandler(makeMessage({ message_id: 700 }));
    const rows = await allContent();
    expect(rows).toHaveLength(1);
    expect(replies()).toHaveLength(1);
    expect(enqueuedFor('processContent')).toHaveLength(1);
  });

  it('treats a different message id as a new submission', async () => {
    await messageHandler(makeMessage({ message_id: 701 }));
    await messageHandler(makeMessage({ message_id: 702 }));
    expect(await allContent()).toHaveLength(2);
    expect(enqueuedFor('processContent')).toHaveLength(2);
  });

  it('keeps the submission saved when the queue enqueue fails and tells the admin', async () => {
    failNextEnqueues(1);
    await messageHandler(makeMessage({ message_id: 703 }));
    const rows = await allContent();
    expect(rows).toHaveLength(1);
    expect(mockState.enqueued).toHaveLength(0);
    expect(replies()[0].params.text).toContain('✅ Received');
    expect(replies()[0].params.text).toContain('will start when the task queue is available');

    // The task record stays queued with a TASK_QUEUE_ERROR note for recovery.
    const recs = await db.select().from(taskRecords).all();
    expect(recs).toHaveLength(1);
    expect(recs[0].taskStatus).toBe('queued');
    expect(recs[0].lastError).toContain('TASK_QUEUE_ERROR');
  });
});
