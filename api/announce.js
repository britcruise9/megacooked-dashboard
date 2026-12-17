import { requireDashboardAuth } from '../lib/auth.js';
import { createHandler, readJson, sendJson } from '../lib/http.js';
import { announcementId } from '../lib/ids.js';
import { publishAnnouncement } from '../lib/roblox.js';
import { appendItems, storageStatus } from '../lib/store.js';
import { validateAnnounce } from '../lib/text.js';

export default createHandler(['POST'], async (req, res) => {
  const auth = requireDashboardAuth(req);
  if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });

  const body = readJson(req);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return sendJson(res, 400, { error: 'Invalid JSON' });
  }
  const parsed = validateAnnounce(body);
  if (!parsed.ok) return sendJson(res, 400, { error: parsed.error });

  const sentAtDate = new Date();
  let published;
  try {
    published = await publishAnnouncement(parsed.value, sentAtDate);
  } catch (err) {
    const status = err && (err.status === 400 || err.status === 503 || err.status === 500) ? err.status : 502;
    return sendJson(res, status, { error: (err && err.message) || 'Could not reach Roblox' });
  }

  const item = {
    id: announcementId(published.sentAt),
    kind: 'announce',
    text: parsed.value.text,
    sender: parsed.value.sender,
    username: '',
    displayName: parsed.value.sender,
    userId: '',
    serverId: '',
    timestamp: sentAtDate.getTime(),
  };
  let stored = true;
  try {
    await appendItems([item], sentAtDate.getTime());
  } catch {
    stored = false;
    console.error('announce history failed');
  }
  return sendJson(res, 200, { ok: true, stored, item, status: storageStatus() });
});
