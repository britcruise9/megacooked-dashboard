import { createHash, randomBytes } from 'node:crypto';

export function chatMessageId(item) {
  return createHash('sha256').update(JSON.stringify([
    'chat',
    item.serverId,
    item.userId,
    item.username,
    item.displayName,
    item.timestamp,
    item.text,
  ])).digest('hex').slice(0, 24);
}

export function announcementId(sentAt) {
  return `ann_${sentAt}_${randomBytes(4).toString('hex')}`;
}
