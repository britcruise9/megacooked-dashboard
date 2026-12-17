import { requireIngestAuth } from '../lib/auth.js';
import { createHandler, readJson, sendJson } from '../lib/http.js';
import { chatMessageId } from '../lib/ids.js';
import { appendItems } from '../lib/store.js';
import { sanitizeIngest, storedChatItem } from '../lib/text.js';

export default createHandler(['POST'], async (req, res) => {
  const auth = requireIngestAuth(req);
  if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });

  const body = readJson(req);
  if (body === null) return sendJson(res, 400, { error: 'Invalid JSON' });
  const now = Date.now();
  const result = sanitizeIngest(body, now);
  if (!result.ok) return sendJson(res, 400, { error: result.error });

  const unique = [];
  const seen = new Set();
  for (const item of result.items) {
    const id = chatMessageId(item);
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(storedChatItem(item, id));
  }
  const dropped = result.dropped + (result.items.length - unique.length);
  try {
    await appendItems(unique, now);
  } catch {
    return sendJson(res, 503, { error: 'Chat history is unavailable' });
  }
  return sendJson(res, 200, { ok: true, accepted: unique.length, dropped });
});
