// Shared by the dashboard page and the API. No Node.js built-ins.

export const MAX_MESSAGE = 200;
export const MAX_SENDER = 40;
export const MAX_STORED = 200;
export const MAX_INGEST_BATCH = 50;
export const RETENTION_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_SENDER = 'Mega Cooked';

const CONTROL = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;

export function stripControls(value) {
  return String(value ?? '').replace(CONTROL, '');
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"'/]/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
    '/': '&#47;',
  }[ch]));
}

export function cleanServerId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

export function cleanUserId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\D/g, '').slice(0, 20);
}

export function cleanUsername(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[^A-Za-z0-9_]/g, '').slice(0, 20);
}

export function cleanDisplayName(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return stripControls(String(value)).replace(/[<>]/g, '').trim().slice(0, 40);
}

export function normalizeMessage(value) {
  if (typeof value !== 'string') return { ok: false, error: 'Message is required' };
  const text = stripControls(value).trim();
  if (!text) return { ok: false, error: 'Message is required' };
  if (text.length > MAX_MESSAGE) return { ok: false, error: 'Message must be 200 characters or fewer' };
  return { ok: true, text };
}

export function normalizeSender(value) {
  if (value == null || value === '') return { ok: true, sender: DEFAULT_SENDER };
  if (typeof value !== 'string') return { ok: false, error: 'Sender must be text' };
  const sender = stripControls(value).trim();
  if (!sender) return { ok: true, sender: DEFAULT_SENDER };
  if (sender.length > MAX_SENDER) return { ok: false, error: 'Sender must be 40 characters or fewer' };
  return { ok: true, sender };
}

export function validateAnnounce(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid JSON' };
  }
  const message = normalizeMessage(body.message);
  if (!message.ok) return message;
  const sender = normalizeSender(body.sender);
  if (!sender.ok) return sender;
  return { ok: true, value: { text: message.text, sender: sender.sender } };
}

export function coerceTimestamp(value, now) {
  let ms;
  if (value == null || value === '') ms = now;
  else if (typeof value === 'number' && Number.isFinite(value)) ms = value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  else if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    ms = n < 1e12 ? Math.round(n * 1000) : Math.round(n);
  } else if (typeof value === 'string') ms = Date.parse(value);
  else ms = now;
  if (!Number.isFinite(ms)) ms = now;
  if (ms > now + 2 * 60 * 1000) ms = now;
  if (ms < now - RETENTION_MS) return null;
  return ms;
}

export function sanitizeChatMessage(raw, serverId, now) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.text !== 'string') return null;
  const text = stripControls(raw.text).trim().slice(0, MAX_MESSAGE);
  if (!text) return null;
  const timestamp = coerceTimestamp(raw.timestamp, now);
  if (timestamp == null) return null;
  return {
    kind: 'chat',
    text,
    sender: '',
    username: cleanUsername(raw.username),
    displayName: cleanDisplayName(raw.displayName),
    userId: cleanUserId(raw.userId),
    serverId,
    timestamp,
  };
}

export function sanitizeIngest(body, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid JSON' };
  }
  if (!Array.isArray(body.messages)) return { ok: false, error: 'messages must be a list' };
  const serverId = cleanServerId(body.serverId);
  const extra = Math.max(0, body.messages.length - MAX_INGEST_BATCH);
  let dropped = extra;
  const items = [];
  for (const raw of body.messages.slice(0, MAX_INGEST_BATCH)) {
    const item = sanitizeChatMessage(raw, serverId, now);
    if (!item) dropped += 1;
    else items.push(item);
  }
  return { ok: true, items, dropped };
}

export function storedChatItem(fields, id) {
  return {
    id,
    kind: 'chat',
    text: fields.text,
    sender: '',
    username: fields.username,
    displayName: fields.displayName,
    userId: fields.userId,
    serverId: fields.serverId,
    timestamp: fields.timestamp,
  };
}

export function presentItem(item) {
  const kind = item && item.kind === 'announce' ? 'announce' : 'chat';
  return {
    id: typeof item?.id === 'string' ? item.id : '',
    kind,
    text: typeof item?.text === 'string' ? item.text : '',
    sender: typeof item?.sender === 'string' ? item.sender : '',
    username: typeof item?.username === 'string' ? item.username : '',
    displayName: typeof item?.displayName === 'string' ? item.displayName : '',
    userId: typeof item?.userId === 'string' ? item.userId : '',
    serverId: typeof item?.serverId === 'string' ? item.serverId : '',
    timestamp: Number.isFinite(Number(item?.timestamp)) ? Number(item.timestamp) : 0,
  };
}

export function compareItems(a, b) {
  return a.timestamp - b.timestamp || String(a.id).localeCompare(String(b.id));
}

export function parseSince(value) {
  if (value == null || value === '') return { ok: true, value: null };
  const raw = Array.isArray(value) ? value[0] : value;
  const text = String(raw).trim();
  if (!text) return { ok: true, value: null };
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    if (!Number.isFinite(n)) return { ok: false, error: 'Invalid since' };
    return { ok: true, value: n < 1e12 ? Math.round(n * 1000) : Math.round(n) };
  }
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) return { ok: false, error: 'Invalid since' };
  return { ok: true, value: ms };
}

export function parseLimit(value, fallback = 100) {
  if (value == null || value === '') return fallback;
  const raw = Array.isArray(value) ? value[0] : value;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return Math.min(MAX_STORED, n);
}

export function shortServerId(serverId) {
  const clean = String(serverId || '').replace(/[^A-Za-z0-9]/g, '');
  if (!clean) return '';
  return clean.slice(-6);
}

export function filterItems(items, mode) {
  const list = Array.isArray(items) ? items : [];
  if (mode === 'chat') return list.filter((item) => item.kind !== 'announce');
  if (mode === 'announce') return list.filter((item) => item.kind === 'announce');
  return list.slice();
}

export function formatChatTime(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function describeStorageStatus(status) {
  if (!status || typeof status !== 'object') return '';
  let storage;
  if (status.storageMisconfigured) {
    storage = 'Redis credentials are incomplete. History is temporary (persistent: false).';
  } else if (status.persistent) {
    storage = 'History is saved.';
  } else {
    storage = 'History is temporary on this server (persistent: false).';
  }
  const messaging = status.messagingConfigured
    ? 'Announcements are ready.'
    : 'Announcements are not configured.';
  return `${storage} ${messaging}`;
}

function renderItem(item, formatTime) {
  const kind = item.kind === 'announce' ? 'announce' : 'chat';
  const name = kind === 'announce'
    ? (item.sender || item.displayName || DEFAULT_SENDER)
    : (item.displayName || item.username || 'Player');
  const username = kind === 'chat' ? String(item.username || '') : '';
  const badge = kind === 'announce' ? 'ALL' : shortServerId(item.serverId);
  const title = kind === 'chat' ? String(item.serverId || '') : '';
  let when = '';
  try { when = formatTime(item.timestamp) || ''; } catch { when = ''; }
  const stamp = Number(item.timestamp);
  const iso = Number.isFinite(stamp) ? new Date(stamp).toISOString() : '';
  const userHtml = username ? `<span class="chat-user">@${escapeHtml(username)}</span>` : '';
  const badgeHtml = badge
    ? `<span class="chat-badge"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(badge)}</span>`
    : '';
  return `<article class="chat-msg ${kind}" data-kind="${kind}" data-id="${escapeHtml(item.id || '')}">` +
    `<div class="chat-meta"><span class="chat-name">${escapeHtml(name)}</span>${userHtml}${badgeHtml}` +
    `<time datetime="${escapeHtml(iso)}">${escapeHtml(when)}</time></div>` +
    `<p class="chat-text">${escapeHtml(item.text || '')}</p></article>`;
}

export function renderFeedHtml(items, options = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return '';
  const formatTime = options.formatTime || formatChatTime;
  return list.map((item) => renderItem(item || {}, formatTime)).join('');
}

export function normalizeOrigin(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  let url;
  try { url = new URL(trimmed); } catch { return ''; }
  if (url.username || url.password) return '';
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return '';
  return url.origin;
}

function sameOriginApi(pageOrigin) {
  try {
    const host = new URL(pageOrigin).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.vercel.app');
  } catch {
    return false;
  }
}

export function resolveApiBase(configured, stored, pageOrigin) {
  const constant = normalizeOrigin(configured);
  if (constant) return constant;
  const saved = normalizeOrigin(stored);
  if (saved) return saved;
  if (pageOrigin && sameOriginApi(pageOrigin)) return normalizeOrigin(pageOrigin);
  return '';
}
