// Group/channel connection and type verification.
//
// Telegram's getChat response is the source of truth for the chat type. The
// numeric ID shape alone is never used to infer whether a chat is a group,
// supergroup, or channel. Verification is fail-closed: if getChat fails or the
// reported type does not match the configured role, the caller must not save
// the configuration.

import { api } from 'sdk';
import { redact } from './redaction.js';

const SOURCE_CHAT_TYPES = Object.freeze(['group', 'supergroup']);
const DESTINATION_CHAT_TYPES = Object.freeze(['channel']);
const ALL_CHAT_TYPES = Object.freeze(['group', 'supergroup', 'channel']);

const EXPECTED_TYPES = Object.freeze({
  source: SOURCE_CHAT_TYPES,
  destination: DESTINATION_CHAT_TYPES,
});

export function getAllowedChatTypes(groupType) {
  return EXPECTED_TYPES[groupType] || null;
}

export async function checkGroupConnection(telegramGroupId, { groupType = null } = {}) {
  try {
    const chat = await api.getChat({ chat_id: telegramGroupId });
    const chatType = chat && typeof chat.type === 'string' ? chat.type : null;
    const title = chat && typeof chat.title === 'string' ? chat.title.slice(0, 120) : null;

    if (!chatType || !ALL_CHAT_TYPES.includes(chatType)) {
      return {
        ok: false,
        chatType,
        chatTitle: title,
        error: 'Telegram did not report a supported group, supergroup, or channel type for this chat.',
      };
    }

    const expected = getAllowedChatTypes(groupType);
    if (expected && !expected.includes(chatType)) {
      const expectedLabel = groupType === 'source'
        ? 'a Telegram group or supergroup'
        : 'a Telegram channel';
      return {
        ok: false,
        chatType,
        chatTitle: title,
        error: `The configured ${groupType} chat must be ${expectedLabel}; Telegram reported type "${chatType}".`,
      };
    }

    return { ok: true, chatType, chatTitle: title, error: null };
  } catch (err) {
    const description = err && (err.description || err.message)
      ? String(err.description || err.message)
      : 'Telegram getChat request failed.';
    return { ok: false, chatType: null, chatTitle: null, error: redact(description, 200) };
  }
}
