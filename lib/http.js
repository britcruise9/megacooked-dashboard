const sent = new WeakSet();

export function firstHeader(req, name) {
  const headers = req?.headers || {};
  const want = name.toLowerCase();
  let value;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === want) {
      value = headers[key];
      break;
    }
  }
  if (Array.isArray(value)) value = value[0];
  if (value == null) return '';
  return String(value);
}

export function isAllowedOrigin(origin) {
  return /^https:\/\/britcruise9\.github\.io$/.test(origin)
    || /^https?:\/\/localhost(?::\d+)?$/.test(origin)
    || /^https?:\/\/127\.0\.0\.1(?::\d+)?$/.test(origin);
}

export function applyCors(req, res) {
  const origin = firstHeader(req, 'origin');
  if (origin) res.setHeader('vary', 'Origin');
  if (!isAllowedOrigin(origin)) return;
  res.setHeader('access-control-allow-origin', origin);
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', 'Authorization, Content-Type, x-dashboard-password, x-ingest-secret');
  res.setHeader('access-control-max-age', '86400');
}

export function sendJson(res, status, body) {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.status(status).json(body);
  sent.add(res);
}

export function readJson(req) {
  const body = req?.body;
  if (body == null || body === '') return {};
  if (typeof body === 'string') {
    try { return JSON.parse(body); } catch { return null; }
  }
  if (typeof body === 'object') return body;
  return null;
}

function alreadySent(res) {
  return sent.has(res) || res.ended === true || res.writableEnded === true;
}

export function createHandler(methods, run) {
  const allow = [...methods, 'OPTIONS'].join(', ');
  return async function handler(req, res) {
    applyCors(req, res);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('referrer-policy', 'no-referrer');
    try {
      const method = String(req?.method || 'GET').toUpperCase();
      if (method === 'OPTIONS') {
        res.status(204).end();
        sent.add(res);
        return;
      }
      if (!methods.includes(method)) {
        res.setHeader('allow', allow);
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      await run(req, res);
    } catch (err) {
      console.error('api error', err && err.message);
      if (!alreadySent(res)) sendJson(res, 500, { error: 'Something went wrong' });
    }
  };
}
