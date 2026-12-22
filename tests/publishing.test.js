// Publishing pipeline tests (ACCEPTANCE_TESTS §4–§5):
// text/photo/video publishing, confirmed-success persistence, duplicate
// protection, permission errors, retry_after handling, bounded retries,
// ambiguous outcomes → unknown_needs_reconciliation, pause deferral.

import { describe, it, expect, beforeEach } from 'vitest';
import publishContent from '../tgcloud/tasks/publishContent.js';
import retryPublication from '../tgcloud/tasks/retryPublication.js';
import recoverPending from '../tgcloud/tasks/recoverPending.js';
import { buildPostText, classifyTelegramSendError } from '../tgcloud/lib/telegram-post.js';
import { BotApiError } from 'sdk';
import { eq } from 'sdk/db';
import {
  activityLogs, content as contentTable, errorLogs, publications, settings as settingsTable, taskRecords,
} from '../tgcloud/schema.js';
import { retryContent, getContentDetails } from './endpoints.js';
import {
  resetAll, seedAdmin, seedGroup, seedContent, seedPublication, seedShortLink, seedMedia,
  seedTaskRecord, seedSetting, db, mockState, onApi, invoke, ctxFor, getContent,
  getPublication, getTaskRecord, lastEnqueued, runEnqueued,
} from './helpers.js';

const DEST_CHAT = '-1009999999999';
const SRC_CHAT = '-1001111111111';
const OWNER = '1001';
const FILTER_TARGET = 'host';
const URL = 'https://short.example/abcd';

function setupBase({ sourceGroup = false, destination = true } = {}) {
  return (async () => {
    await seedAdmin({ telegramId: OWNER, role: 'owner' });
    if (destination) await seedGroup({ telegramGroupId: DEST_CHAT, groupType: 'destination', status: 'active' });
    if (sourceGroup) await seedGroup({ telegramGroupId: SRC_CHAT, groupType: 'source', status: 'active' });
  })();
}

async function setupReady({
  sourceGroup = false,
  destination = true,
  media = null,
  content: contentOverrides = {},
  publication: pubOverrides = {},
  link = true,
} = {}) {
  await setupBase({ sourceGroup, destination });
  const c = await seedContent({ processingStatus: 'ready', ...contentOverrides });
  const pub = await seedPublication(c.id, pubOverrides);
  if (link) await seedShortLink(c.id, { shortUrl: URL });
  if (media) await seedMedia(c.id, media);
  return { c, pub };
}

function postCalls() {
  return mockState.apiCalls.filter((call) => String(call.params.chat_id) === DEST_CHAT);
}
function sourceCalls() {
  return mockState.apiCalls.filter((call) => String(call.params.chat_id) === SRC_CHAT);
}

async function runPublish(contentId) {
  const rec = await seedTaskRecord({ contentId, taskType: 'publishContent', taskStatus: 'queued' });
  await publishContent({ contentId, taskRecordId: rec.id }, { task: { name: 'publishContent' } });
  return rec;
}

beforeEach(() => {
  resetAll();
});

// ---------------------------------------------------------------------------

describe('buildPostText', () => {
  it('formats title, description and short URL as plain text', () => {
    const text = buildPostText({ title: 'My Title', description: 'My description' }, 'https://short.example/x');
    expect(text).toBe('My Title\n\nMy description\n\nhttps://short.example/x\n\n—\nShared via LinkFlow');
  });

  it('keeps captions within Telegram caption limits and preserves the short URL', () => {
    const long = 'word '.repeat(500);
    const caption = buildPostText({ title: 'Title', description: long }, 'https://short.example/abc', { caption: true });
    expect(caption.length).toBeLessThanOrEqual(1024);
    expect(caption.endsWith('\n\n—\nShared via LinkFlow')).toBe(true);
    expect(caption).toContain('https://short.example/abc');
    expect(caption.startsWith('Title\n\n')).toBe(true);
  });

  it('truncates very long text posts to 4096 characters, keeping the URL intact', () => {
    const long = 'x'.repeat(5000);
    const text = buildPostText({ title: 'Title', description: long }, 'https://short.example/abc');
    expect(text.length).toBeLessThanOrEqual(4096);
    expect(text.endsWith('\n\nhttps://short.example/abc\n\n—\nShared via LinkFlow')).toBe(true);
  });

  it('throws a typed error when the URL itself cannot fit', () => {
    const url = 'https://short.example/' + 'a'.repeat(1030);
    expect(() => buildPostText({ title: 'T', description: 'D' }, url, { caption: true })).toThrowError(/too long/);
  });
});

describe('classifyTelegramSendError', () => {
  it('treats 429 as retryable and respects retry_after', () => {
    const e = new BotApiError({ code: 429, description: 'Too Many Requests', parameters: { retry_after: 42 }, method: 'sendMessage' });
    const r = classifyTelegramSendError(e);
    expect(r.kind).toBe('retryable');
    expect(r.code).toBe('RATE_LIMITED');
    expect(r.retryAfter).toBe(42);
  });

  it('treats 5xx and non-BotApiError failures as ambiguous', () => {
    expect(classifyTelegramSendError(new BotApiError({ code: 502, description: 'Bad Gateway' })).kind).toBe('ambiguous');
    expect(classifyTelegramSendError(new Error('socket hang up')).kind).toBe('ambiguous');
    expect(classifyTelegramSendError({}).kind).toBe('ambiguous');
  });

  it('treats other 4xx as confirmed failures', () => {
    expect(classifyTelegramSendError(new BotApiError({ code: 400, description: 'Bad Request' })).kind).toBe('failed');
    expect(classifyTelegramSendError(new BotApiError({ code: 403, description: 'Forbidden' })).kind).toBe('failed');
  });
});

// ---------------------------------------------------------------------------

describe('publishing — success paths', () => {
  it('publishes text-only content and persists destination chat/message id', async () => {
    const { c } = await setupReady({
      content: { title: 'Text Post', description: 'Description here', sourceMessageId: 't1' },
    });
    onApi('sendMessage', async (params) => ({ message_id: 77, chat: { id: Number(params.chat_id), type: 'supergroup' } }));

    const rec = await runPublish(c.id);

    expect(postCalls()).toHaveLength(1);
    const sent = postCalls()[0].params;
    expect(sent.text).toBe(`Text Post\n\nDescription here\n\n${URL}\n\n—\nShared via LinkFlow`);
    expect(sent.link_preview_options).toEqual({ is_disabled: false });
    expect(sent.parse_mode).toBeUndefined();

    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('published');
    expect(pub.destinationGroupId).toBe(DEST_CHAT);
    expect(pub.destinationMessageId).toBe('77');
    expect(pub.attempts).toBe(1);
    expect(pub.lastError).toBeNull();
    expect(pub.publishedAt).toBeInstanceOf(Date);

    const updated = await getContent(c.id);
    expect(updated.processingStatus).toBe('published');
    expect(updated.lastError).toBeNull();

    const recAfter = await getTaskRecord(rec.id);
    expect(recAfter.taskStatus).toBe('done');
    expect(recAfter.attempts).toBe(1);
    expect(recAfter.lastError).toBeNull();
  });

  it('publishes a photo with caption and stores the destination message id', async () => {
    const { c } = await setupReady({
      media: { mediaType: 'photo', mediaUrl: 'https://cdn.example.com/photo.jpg', telegramFileId: null },
      content: { title: 'Photo Post', description: 'Photo description', sourceMessageId: 't2' },
    });
    onApi('sendPhoto', async () => ({ message_id: 88, chat: { id: Number(DEST_CHAT), type: 'supergroup' } }));

    await runPublish(c.id);

    expect(postCalls().filter((x) => x.method === 'sendPhoto')).toHaveLength(1);
    expect(postCalls().filter((x) => x.method === 'sendMessage')).toHaveLength(0);
    const sent = postCalls()[0].params;
    expect(sent.chat_id).toBe(DEST_CHAT);
    expect(sent.photo).toBe('https://cdn.example.com/photo.jpg');
    expect(sent.caption).toBe(`Photo Post\n\nPhoto description\n\n${URL}\n\n—\nShared via LinkFlow`);
    expect(sent.caption.length).toBeLessThanOrEqual(1024);
    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('published');
    expect(pub.destinationMessageId).toBe('88');
  });

  it('publishes a video with caption', async () => {
    const { c } = await setupReady({
      media: { mediaType: 'video', mediaUrl: 'https://cdn.example.com/video.mp4', telegramFileId: null },
      content: { title: 'Video Post', description: 'Video description', contentType: 'video', sourceMessageId: 't3' },
    });
    onApi('sendVideo', async () => ({ message_id: 99, chat: { id: Number(DEST_CHAT), type: 'supergroup' } }));

    await runPublish(c.id);

    const videos = postCalls().filter((x) => x.method === 'sendVideo');
    expect(videos).toHaveLength(1);
    expect(videos[0].params.video).toBe('https://cdn.example.com/video.mp4');
    expect(videos[0].params.caption).toContain('Video Post');
    expect(videos[0].params.caption).toContain(URL);
    expect((await getPublication(c.id)).destinationMessageId).toBe('99');
  });

  it('uses the chat id returned by Telegram when present', async () => {
    const { c } = await setupReady({ content: { sourceMessageId: 't4' } });
    onApi('sendMessage', async () => ({ message_id: 100, chat: { id: Number(DEST_CHAT), type: 'supergroup' } }));
    await runPublish(c.id);
    const pub = await getPublication(c.id);
    expect(pub.destinationGroupId).toBe(DEST_CHAT);
    expect(pub.destinationMessageId).toBe('100');
  });

  it('prevents a second publication of already-published content', async () => {
    const { c } = await setupReady({ content: { sourceMessageId: 't5' } });
    onApi('sendMessage', async () => ({ message_id: 101, chat: { id: Number(DEST_CHAT) } }));
    await runPublish(c.id);
    const callsAfterFirst = postCalls().length;
    expect(callsAfterFirst).toBe(1);

    const secondRec = await runPublish(c.id);
    expect(postCalls().length).toBe(callsAfterFirst); // no additional send
    const pub = await getPublication(c.id);
    expect(pub.attempts).toBe(1);
    expect(pub.publicationStatus).toBe('published');
    const second = await getTaskRecord(secondRec.id);
    expect(second.taskStatus).toBe('done');
    expect(second.lastError).toBe('ALREADY_PUBLISHED');
  });

  it('skips without sending when the state has changed (e.g. still shortening)', async () => {
    const { c } = await setupReady({ content: { processingStatus: 'shortening', sourceMessageId: 't6' } });
    const pub = await getPublication(c.id);
    // publication stays pending, content is not ready -> must skip
    const rec = await runPublish(c.id);
    expect(mockState.apiCalls).toHaveLength(0);
    expect((await getPublication(c.id)).attempts).toBe(pub.attempts);
    expect((await getContent(c.id)).processingStatus).toBe('shortening');
    expect((await getTaskRecord(rec.id)).taskStatus).toBe('done');
  });

  it('does not publish when no active destination channel is configured', async () => {
    const { c } = await setupReady({ destination: false, sourceGroup: true, content: { sourceMessageId: 't7' } });
    const rec = await runPublish(c.id);
    expect(mockState.apiCalls.filter((x) => x.method === 'sendMessage' && x.params.chat_id === DEST_CHAT)).toHaveLength(0);
    expect((await getPublication(c.id)).publicationStatus).toBe('failed');
    expect((await getContent(c.id)).processingStatus).toBe('failed');
    expect((await getContent(c.id)).lastError).toContain('INVALID_INPUT');
    expect((await getTaskRecord(rec.id)).taskStatus).toBe('failed');
    expect(sourceCalls().some((x) => x.params.text.includes('❌'))).toBe(true);
  });

  it('fails safely when the active short link is missing', async () => {
    const { c } = await setupReady({ link: false, content: { sourceMessageId: 't8' } });
    await runPublish(c.id);
    expect(mockState.apiCalls.filter((x) => x.method !== 'sendMessage')).toHaveLength(0);
    expect(mockState.apiCalls.filter((x) => x.params.chat_id === DEST_CHAT)).toHaveLength(0);
    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('failed');
    expect(pub.lastError).toContain('INVALID_URL');
    expect((await getContent(c.id)).processingStatus).toBe('failed');
  });
});

// ---------------------------------------------------------------------------

describe('publishing — confirmed failures and permission errors', () => {
  it('respects destination channel permission errors (403): terminal failure, no retry', async () => {
    const { c } = await setupReady({ sourceGroup: true, content: { sourceMessageId: 'f1' } });
    onApi('sendMessage', async (params) => {
      if (String(params.chat_id) === DEST_CHAT) {
        throw new BotApiError({ code: 403, description: 'Forbidden: not enough rights to send text messages to the chat', method: 'sendMessage' });
      }
      return { message_id: 500, chat: { id: Number(params.chat_id) } };
    });

    const rec = await runPublish(c.id);

    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('failed');
    expect(pub.attempts).toBe(1);
    expect(pub.lastError).toContain('TELEGRAM_API_ERROR');
    expect(pub.lastError).toContain('Forbidden');
    expect(pub.destinationMessageId).toBeNull();

    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('failed');

    const recAfter = await getTaskRecord(rec.id);
    expect(recAfter.taskStatus).toBe('failed');
    expect(recAfter.lastError).toContain('TELEGRAM_API_ERROR');

    // No automatic retry task was queued.
    expect(mockState.enqueued.filter((e) => e.name === 'retryPublication')).toHaveLength(0);
    // Admin notification sent to the source group.
    expect(sourceCalls().some((x) => x.params.text.includes('failed'))).toBe(true);
  });

  it('treats a 400 rejection as terminal failure without retry', async () => {
    const { c } = await setupReady({ content: { sourceMessageId: 'f2' } });
    onApi('sendMessage', async () => {
      throw new BotApiError({ code: 400, description: 'Bad Request: message text is empty', method: 'sendMessage' });
    });
    await runPublish(c.id);
    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('failed');
    expect(pub.lastError).toContain('Bad Request');
    expect(mockState.enqueued.filter((e) => e.name === 'retryPublication')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------

describe('publishing — Telegram 429 retry_after and bounded retries', () => {
  async function nextRetryRecord(contentId) {
    const rows = await db.select().from(taskRecords)
      .where(eq(taskRecords.contentId, contentId)).orderBy(taskRecords.id).all();
    const retries = rows.filter((r) => r.taskType === 'retryPublication');
    return retries[retries.length - 1] || null;
  }

  it('schedules a retryPublication with max(backoff, retry_after) and completes on retry', async () => {
    const { c } = await setupReady({ content: { sourceMessageId: 'r1' } });
    let rateLimited = true;
    onApi('sendMessage', async () => {
      if (rateLimited) {
        throw new BotApiError({ code: 429, description: 'Too Many Requests: retry after 60', parameters: { retry_after: 60 }, method: 'sendMessage' });
      }
      return { message_id: 202, chat: { id: Number(DEST_CHAT) } };
    });

    const rec = await runPublish(c.id);
    expect((await getTaskRecord(rec.id)).taskStatus).toBe('done');

    const pub1 = await getPublication(c.id);
    expect(pub1.publicationStatus).toBe('retry_wait');
    expect(pub1.attempts).toBe(1);
    expect(pub1.lastError).toContain('RATE_LIMITED');
    expect(pub1.lastError).toContain('retry scheduled in 60s');
    expect((await getContent(c.id)).processingStatus).toBe('retry_wait');

    const retryRec = await nextRetryRecord(c.id);
    expect(retryRec).not.toBeNull();
    expect(retryRec.taskStatus).toBe('scheduled');
    expect(retryRec.maxAttempts).toBe(2);
    expect(retryRec.attempts).toBe(0);
    const delaySec = Math.round((retryRec.nextRunAt.getTime() - Date.now()) / 1000);
    expect(delaySec).toBeGreaterThanOrEqual(58);
    expect(delaySec).toBeLessThanOrEqual(61);

    const enq = mockState.enqueued.filter((e) => e.name === 'retryPublication');
    expect(enq).toHaveLength(1);
    expect(enq[0].options).toEqual({ delay: 60 });
    expect(enq[0].input).toEqual({ contentId: c.id, taskRecordId: retryRec.id });

    // Platform delivers the retry task; now the send succeeds.
    rateLimited = false;
    await retryPublication({ contentId: c.id, taskRecordId: retryRec.id }, { task: { name: 'retryPublication' } });

    const pub2 = await getPublication(c.id);
    expect(pub2.publicationStatus).toBe('published');
    expect(pub2.attempts).toBe(2);
    expect(pub2.destinationMessageId).toBe('202');
    expect((await getContent(c.id)).processingStatus).toBe('published');
    const retryAfter = await getTaskRecord(retryRec.id);
    expect(retryAfter.taskStatus).toBe('done');
    expect(retryAfter.attempts).toBe(1);
  });

  it('follows the bounded 30s / 2m schedule (max 2 retries) and fails terminally on attempt 3', async () => {
    const { c } = await setupReady({ content: { sourceMessageId: 'r2' } });
    onApi('sendMessage', async () => {
      throw new BotApiError({ code: 429, description: 'Too Many Requests', parameters: { retry_after: 1 }, method: 'sendMessage' });
    });

    await runPublish(c.id);
    const delays = [];
    let retry = await nextRetryRecord(c.id);
    delays.push(mockState.enqueued.filter((e) => e.name === 'retryPublication').at(-1).options.delay);

    await retryPublication({ contentId: c.id, taskRecordId: retry.id }, { task: { name: 'retryPublication' } });
    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('retry_wait');
    expect(pub.attempts).toBe(2);
    delays.push(mockState.enqueued.filter((e) => e.name === 'retryPublication').at(-1).options.delay);
    retry = await nextRetryRecord(c.id);
    expect(delays).toEqual([30, 120]);

    // Third attempt is terminal: no further retry task (max 2 retries).
    const enqueuedBefore = mockState.enqueued.filter((e) => e.name === 'retryPublication').length;
    await retryPublication({ contentId: c.id, taskRecordId: retry.id }, { task: { name: 'retryPublication' } });
    const pubFinal = await getPublication(c.id);
    expect(pubFinal.attempts).toBe(3);
    expect(pubFinal.publicationStatus).toBe('failed');
    expect(pubFinal.lastError).toContain('RATE_LIMITED');
    expect((await getContent(c.id)).processingStatus).toBe('failed');
    expect(mockState.enqueued.filter((e) => e.name === 'retryPublication').length).toBe(enqueuedBefore);
    expect((await getTaskRecord(retry.id)).taskStatus).toBe('failed');
  });

  it('respects a long retry_after value above the default backoff', async () => {
    const { c } = await setupReady({ content: { sourceMessageId: 'r3' } });
    onApi('sendMessage', async () => {
      throw new BotApiError({ code: 429, description: 'Too Many Requests', parameters: { retry_after: 240 }, method: 'sendMessage' });
    });
    await runPublish(c.id);
    const enq = mockState.enqueued.filter((e) => e.name === 'retryPublication');
    expect(enq[0].options).toEqual({ delay: 240 });
  });
});

// ---------------------------------------------------------------------------

describe('publishing — ambiguous outcomes are never blindly retried', () => {
  async function expectUnknown(c, rec) {
    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('unknown_needs_reconciliation');
    expect(pub.attempts).toBe(1);
    expect(pub.destinationMessageId).toBeNull();
    expect(pub.publishedAt).toBeNull();

    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('failed');
    expect(row.lastError).toContain('PUBLICATION_RECONCILIATION_REQUIRED');

    const recAfter = await getTaskRecord(rec.id);
    expect(recAfter.taskStatus).toBe('failed');

    expect(mockState.enqueued.filter((e) => e.name === 'retryPublication')).toHaveLength(0);
    expect(mockState.enqueued.filter((e) => e.name === 'publishContent')).toHaveLength(0);
  }

  it('marks a network timeout as unknown_needs_reconciliation and notifies admins', async () => {
    const { c } = await setupReady({ sourceGroup: true, content: { sourceMessageId: 'a1' } });
    onApi('sendMessage', async () => { throw new Error('ETIMEDOUT: request timed out'); });

    const rec = await runPublish(c.id);
    await expectUnknown(c, rec);

    const notes = sourceCalls();
    expect(notes.some((x) => x.params.text.includes('unknown') && x.params.text.includes('NOT be retried automatically'))).toBe(true);

    const logs = await db.select().from(errorLogs).all();
    expect(logs.some((l) => l.module === 'task.publishContent' && l.errorCode === 'TELEGRAM_API_ERROR')).toBe(true);
  });

  it('marks a 5xx Telegram error as unknown_needs_reconciliation', async () => {
    const { c } = await setupReady({ content: { sourceMessageId: 'a2' } });
    onApi('sendMessage', async () => {
      throw new BotApiError({ code: 502, description: 'Bad Gateway', method: 'sendMessage' });
    });
    const rec = await runPublish(c.id);
    await expectUnknown(c, rec);
  });

  it('marks an unexpected (non-Message) result as unknown_needs_reconciliation', async () => {
    const { c } = await setupReady({ content: { sourceMessageId: 'a3' } });
    onApi('sendMessage', async () => ({ ok: true }));
    const rec = await runPublish(c.id);
    await expectUnknown(c, rec);
  });

  it('never auto-retries unknown publications during recovery', async () => {
    const { c } = await setupReady({ sourceGroup: true, content: { sourceMessageId: 'a4' } });
    onApi('sendMessage', async () => { throw new Error('socket hang up'); });
    await runPublish(c.id);

    await recoverPending({}, { task: { name: 'recoverPending' } });
    await recoverPending({}, { task: { name: 'recoverPending' } });

    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('unknown_needs_reconciliation');
    expect(pub.attempts).toBe(1);
    expect(mockState.apiCalls.filter((x) => String(x.params.chat_id) === DEST_CHAT)).toHaveLength(1);
    expect(mockState.enqueued.filter((e) => e.name === 'publishContent' || e.name === 'retryPublication')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------

describe('publishing — pause/resume and manual retry', () => {
  it('defers publication tasks for 15 minutes while automation is paused without consuming an attempt', async () => {
    const { c } = await setupReady({ content: { sourceMessageId: 'p1' } });
    await seedSetting('automation_paused', true);
    onApi('sendMessage', async () => ({ message_id: 301, chat: { id: Number(DEST_CHAT) } }));

    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'publishContent', taskStatus: 'queued' });
    await publishContent({ contentId: c.id, taskRecordId: rec.id }, { task: { name: 'publishContent' } });

    expect(mockState.apiCalls).toHaveLength(0);
    expect((await getPublication(c.id)).attempts).toBe(0);
    expect((await getPublication(c.id)).publicationStatus).toBe('pending');

    const after = await getTaskRecord(rec.id);
    expect(after.taskStatus).toBe('scheduled');
    expect(after.attempts).toBe(0);
    const delaySec = Math.round((after.nextRunAt.getTime() - Date.now()) / 1000);
    expect(delaySec).toBeGreaterThanOrEqual(898);
    expect(delaySec).toBeLessThanOrEqual(901);
    const enq = mockState.enqueued.filter((e) => e.name === 'publishContent');
    expect(enq).toHaveLength(1);
    expect(enq[0].options).toEqual({ delay: 900 });

    // Resume automation and deliver the deferred task again.
    await db.update(settingsTable).set({ settingValue: 'false', updatedAt: new Date() }).where(eq(settingsTable.settingKey, 'automation_paused')).run();
    await publishContent({ contentId: c.id, taskRecordId: rec.id }, { task: { name: 'publishContent' } });
    expect((await getPublication(c.id)).publicationStatus).toBe('published');
    expect((await getPublication(c.id)).attempts).toBe(1);
    expect((await getTaskRecord(rec.id)).attempts).toBe(1);
  });

  it('defers retryPublication tasks while paused without consuming an attempt', async () => {
    const { c } = await setupReady({ content: { sourceMessageId: 'p2' }, publication: { publicationStatus: 'retry_wait', attempts: 1 } });
    await db.update(contentTable).set({ processingStatus: 'retry_wait' }).where(eq(contentTable.id, c.id)).run();
    await seedSetting('automation_paused', true);
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'retryPublication', taskStatus: 'scheduled', attempts: 0, maxAttempts: 2, nextRunAt: new Date() });
    await retryPublication({ contentId: c.id, taskRecordId: rec.id }, { task: { name: 'retryPublication' } });
    expect(mockState.apiCalls).toHaveLength(0);
    expect((await getPublication(c.id)).attempts).toBe(1);
    const after = await getTaskRecord(rec.id);
    expect(after.taskStatus).toBe('scheduled');
    expect(after.attempts).toBe(0);
  });

  it('requires explicit reconciliation confirmation before retrying an unknown publication', async () => {
    const { c } = await setupReady({
      sourceGroup: true,
      content: { sourceMessageId: 'm1' },
      publication: { publicationStatus: 'unknown_needs_reconciliation', attempts: 1, lastError: 'TELEGRAM_API_ERROR: timeout' },
    });
    const ownerCtx = ctxFor(OWNER);

    const refused = await invoke(retryContent, { contentId: c.id }, ownerCtx);
    expect(refused.ok).toBe(false);
    expect(refused.code).toBe('PUBLICATION_RECONCILIATION_REQUIRED');
    expect((await getPublication(c.id)).publicationStatus).toBe('unknown_needs_reconciliation');
    expect((await getContent(c.id)).processingStatus).toBe('ready'); // unchanged state fields except none

    const details = await invoke(getContentDetails, { contentId: c.id }, ownerCtx);
    expect(details.ok).toBe(true);
    expect(details.data.retryInfo).toMatchObject({ canRetry: true, requiresReconciliation: true });

    const confirmed = await invoke(retryContent, { contentId: c.id, confirmReconciliation: true }, ownerCtx);
    expect(confirmed.ok).toBe(true);
    expect(confirmed.data.queued).toBe(true);
    expect(confirmed.data.stage).toBe('publish');
    expect(confirmed.data.contentId).toBe(c.id);

    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('pending');
    expect(pub.attempts).toBe(0);
    expect(pub.destinationMessageId).toBeNull();
    expect(pub.destinationGroupId).toBeNull();
    expect(pub.publishedAt).toBeNull();
    expect(pub.lastError).toBeNull();

    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('ready');
    expect(row.lastError).toBeNull();

    const enq = mockState.enqueued.filter((e) => e.name === 'publishContent');
    expect(enq).toHaveLength(1);
    const activities = await db.select().from(activityLogs).all();
    expect(activities.some((a) => a.action === 'content.retry' && a.targetId === String(c.id))).toBe(true);

    // Deliver the queued task; the send now succeeds.
    onApi('sendMessage', async () => ({ message_id: 404, chat: { id: Number(DEST_CHAT) } }));
    await runEnqueued(lastEnqueued());
    const finalPub = await getPublication(c.id);
    expect(finalPub.publicationStatus).toBe('published');
    expect(finalPub.destinationMessageId).toBe('404');
    expect((await getContent(c.id)).processingStatus).toBe('published');
  });

  it('resetForManualRetry drops destination ids, resets attempts and requeues', async () => {
    const { c } = await setupReady({
      content: { processingStatus: 'failed', sourceMessageId: 'm2' },
      publication: {
        publicationStatus: 'failed',
        attempts: 3,
        destinationGroupId: 'old',
        destinationMessageId: '12345',
        lastError: 'TELEGRAM_API_ERROR: old error',
      },
    });
    const res = await invoke(retryContent, { contentId: c.id }, ctxFor(OWNER));
    expect(res.ok).toBe(true);
    expect(res.data.stage).toBe('publish');
    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('pending');
    expect(pub.attempts).toBe(0);
    expect(pub.destinationMessageId).toBeNull();
    expect(pub.destinationGroupId).toBeNull();
  });
});
