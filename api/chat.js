import { requireDashboardAuth } from '../lib/auth.js';
import { createHandler, sendJson } from '../lib/http.js';
import { listItems, storageStatus } from '../lib/store.js';
import { parseLimit, parseSince, presentItem } from '../lib/text.js';

export default createHandler(['GET'], async (req, res) => {
  const auth = requireDashboardAuth(req);
  if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });

  const query = req.query || {};
  const since = parseSince(query.since);
  if (!since.ok) return sendJson(res, 400, { error: since.error });
  const limit = parseLimit(query.limit);
  try {
    const items = await listItems({ since: since.value, limit });
    return sendJson(res, 200, {
      ok: true,
      items: items.map(presentItem),
      status: storageStatus(),
    });
  } catch {
    return sendJson(res, 503, { error: 'Chat history is unavailable' });
  }
});
