// endpoints/markNotificationsRead.js — marks one or all dashboard alerts read.

import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { toPositiveInt } from '../lib/repository.js';
import { markAllNotificationsRead, markNotificationRead } from '../lib/notifications.js';
import { logActivity } from '../lib/logger.js';

export default defineEndpoint('markNotificationsRead', async (input, { admin }) => {
  if (input.all === true || input.all === 'true' || input.id === undefined || input.id === null || input.id === '') {
    await markAllNotificationsRead();
    await logActivity({ adminId: admin.id, action: 'notifications.read_all', targetType: 'notifications', targetId: 'all' });
    return { markedAll: true };
  }
  const id = toPositiveInt(input.id);
  if (!id) throw new AppError('INVALID_INPUT', 'id must be a positive integer or all=true must be provided.');
  await markNotificationRead(id);
  await logActivity({ adminId: admin.id, action: 'notifications.read', targetType: 'notification', targetId: String(id) });
  return { markedId: id };
});
