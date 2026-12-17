// Set this to the Vercel origin once the API is deployed, for example
// https://megacooked-dashboard.vercel.app
// Leave it empty to type the origin on the unlock form (saved in localStorage
// as megacooked.chatApiBase). Localhost and *.vercel.app can use the page's own origin.
export const CHAT_API_BASE = '';

export const API_BASE_STORAGE_KEY = 'megacooked.chatApiBase';
export const TOKEN_STORAGE_KEY = 'megacooked.chatToken';

import {
  describeStorageStatus,
  filterItems,
  MAX_MESSAGE,
  MAX_SENDER,
  normalizeOrigin,
  renderFeedHtml,
  resolveApiBase,
} from './lib/text.js';

const POLL_MS = 5000;

function init() {
  const pane = document.getElementById('chat');
  const unlockForm = document.getElementById('chat-unlock');
  const passwordInput = document.getElementById('chat-password');
  const apiConfig = document.getElementById('chat-api-config');
  const apiBaseInput = document.getElementById('chat-api-base');
  const unlockBtn = document.getElementById('chat-unlock-btn');
  const unlockStatus = document.getElementById('chat-unlock-status');
  const app = document.getElementById('chat-open');
  const compose = document.getElementById('chat-compose');
  const messageInput = document.getElementById('chat-message');
  const senderInput = document.getElementById('chat-sender');
  const count = document.getElementById('chat-count');
  const sendBtn = document.getElementById('chat-send');
  const sendStatus = document.getElementById('chat-send-status');
  const lockBtn = document.getElementById('chat-lock-btn');
  const pauseBtn = document.getElementById('chat-pause');
  const refreshBtn = document.getElementById('chat-refresh');
  const feed = document.getElementById('chat-feed');
  const empty = document.getElementById('chat-empty');
  const liveStatus = document.getElementById('chat-live-status');
  const filterButtons = [...document.querySelectorAll('[data-filter]')];
  if (!pane || !unlockForm || !app || !feed || !messageInput) return;

  let items = [];
  let filterMode = 'all';
  let paused = false;
  let timer = null;
  let refreshing = false;
  let storageLine = '';

  messageInput.maxLength = MAX_MESSAGE;
  if (senderInput) senderInput.maxLength = MAX_SENDER;
  if (apiConfig) apiConfig.hidden = Boolean(currentBase());

  function getToken() {
    try { return sessionStorage.getItem(TOKEN_STORAGE_KEY) || ''; } catch { return ''; }
  }

  function currentBase() {
    let stored = '';
    try { stored = localStorage.getItem(API_BASE_STORAGE_KEY) || ''; } catch { stored = ''; }
    return resolveApiBase(CHAT_API_BASE, stored, location.origin);
  }

  function chatTabActive() {
    const tab = document.querySelector('[data-tab="chat"]');
    return Boolean(tab && tab.getAttribute('aria-selected') === 'true');
  }

  function shouldPoll() {
    return Boolean(getToken()) && chatTabActive() && !paused && document.visibilityState !== 'hidden';
  }

  function setStatus(el, text, ok) {
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('good', Boolean(ok) && Boolean(text));
    el.classList.toggle('bad', !ok && Boolean(text));
  }

  function showGate() {
    const open = Boolean(getToken());
    unlockForm.hidden = open;
    app.hidden = !open;
  }

  function paintStatus() {
    const parts = [paused ? 'Paused.' : 'Live. Checking every 5 seconds.'];
    if (storageLine) parts.push(storageLine);
    setStatus(liveStatus, parts.join(' '), true);
  }

  function paint() {
    const visible = filterItems(items, filterMode);
    const stick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
    feed.innerHTML = renderFeedHtml(visible);
    if (empty) {
      empty.hidden = visible.length > 0;
      empty.textContent = items.length ? 'No messages in this view.' : 'No messages yet.';
    }
    if (visible.length && stick) feed.scrollTop = feed.scrollHeight;
  }

  function takeItems(incoming, mode) {
    const next = mode === 'replace' ? [] : items.slice();
    const index = new Map(next.map((item, i) => [item.id, i]));
    for (const item of incoming || []) {
      if (!item || !item.id) continue;
      if (index.has(item.id)) next[index.get(item.id)] = item;
      else {
        index.set(item.id, next.length);
        next.push(item);
      }
    }
    next.sort((a, b) => a.timestamp - b.timestamp || String(a.id).localeCompare(String(b.id)));
    items = next.length > 200 ? next.slice(-200) : next;
    paint();
  }

  function updateCount() {
    const n = messageInput.value.length;
    count.textContent = `${n} / ${MAX_MESSAGE}`;
    count.classList.toggle('bad', n > MAX_MESSAGE);
  }

  function syncPoll() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (!shouldPoll()) return;
    timer = setInterval(() => {
      if (shouldPoll()) refreshChat('merge');
    }, POLL_MS);
  }

  function endSession(message) {
    try { sessionStorage.removeItem(TOKEN_STORAGE_KEY); } catch { /* private mode */ }
    items = [];
    paused = false;
    if (pauseBtn) {
      pauseBtn.textContent = 'Pause';
      pauseBtn.setAttribute('aria-pressed', 'false');
    }
    showGate();
    paint();
    syncPoll();
    setStatus(unlockStatus, message, false);
  }

  async function request(base, path, { method = 'GET', token, body } = {}) {
    const headers = { authorization: `Bearer ${token}` };
    if (body) headers['content-type'] = 'application/json';
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    let data = {};
    const text = await response.text();
    if (text) {
      try { data = JSON.parse(text); } catch { data = { error: 'Unexpected server response' }; }
    }
    return { ok: response.ok, status: response.status, data: data && typeof data === 'object' ? data : {} };
  }

  async function refreshChat(mode) {
    if (!getToken()) return;
    const base = currentBase();
    if (!base || refreshing) return;
    refreshing = true;
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (mode === 'merge' && items.length) params.set('since', String(items[items.length - 1].timestamp));
      const { ok, status, data } = await request(base, `/api/chat?${params}`, { token: getToken() });
      if (!getToken()) return;
      if (status === 401 || data.error === 'Chat password is not configured') {
        endSession(status === 401 ? 'Session ended. Unlock again.' : data.error);
        return;
      }
      if (!ok) {
        setStatus(liveStatus, typeof data.error === 'string' ? data.error : 'Could not refresh.', false);
        return;
      }
      storageLine = describeStorageStatus(data.status);
      takeItems(Array.isArray(data.items) ? data.items : [], mode);
      paintStatus();
    } catch {
      if (getToken()) setStatus(liveStatus, 'Could not refresh.', false);
    } finally {
      refreshing = false;
    }
  }

  unlockForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const password = passwordInput.value;
    if (!password) {
      setStatus(unlockStatus, 'Enter the password.', false);
      return;
    }
    if (apiConfig && !apiConfig.hidden) {
      const typed = apiBaseInput ? normalizeOrigin(apiBaseInput.value) : '';
      if (!typed) {
        setStatus(unlockStatus, 'Enter a valid API base URL.', false);
        return;
      }
      try { localStorage.setItem(API_BASE_STORAGE_KEY, typed); } catch { /* private mode */ }
    }
    const base = currentBase();
    if (!base) {
      setStatus(unlockStatus, 'Enter a valid API base URL.', false);
      return;
    }
    if (unlockBtn) unlockBtn.disabled = true;
    try {
      const { ok, status, data } = await request(base, '/api/chat?limit=100', { token: password });
      if (status === 401) {
        setStatus(unlockStatus, 'Wrong password.', false);
        return;
      }
      if (!ok) {
        setStatus(unlockStatus, typeof data.error === 'string' ? data.error : 'Could not unlock chat.', false);
        return;
      }
      try { sessionStorage.setItem(TOKEN_STORAGE_KEY, password); } catch { /* private mode */ }
      passwordInput.value = '';
      setStatus(unlockStatus, '', true);
      showGate();
      storageLine = describeStorageStatus(data.status);
      takeItems(Array.isArray(data.items) ? data.items : [], 'replace');
      paintStatus();
      syncPoll();
    } catch {
      setStatus(unlockStatus, 'Could not reach the chat API. Check the API base URL.', false);
    } finally {
      if (unlockBtn) unlockBtn.disabled = false;
    }
  });

  if (lockBtn) {
    lockBtn.addEventListener('click', () => {
      endSession('');
      if (passwordInput) passwordInput.value = '';
    });
  }

  if (compose) {
    compose.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!getToken()) return;
      const raw = messageInput.value;
      if (!raw.trim()) {
        setStatus(sendStatus, 'Enter a message.', false);
        return;
      }
      if (raw.trim().length > MAX_MESSAGE) {
        setStatus(sendStatus, 'Message must be 200 characters or fewer.', false);
        return;
      }
      const base = currentBase();
      if (!base) {
        setStatus(sendStatus, 'Enter a valid API base URL.', false);
        return;
      }
      const payload = { message: raw };
      const sender = senderInput ? senderInput.value.trim() : '';
      if (sender) payload.sender = sender;
      if (sendBtn) sendBtn.disabled = true;
      try {
        const { ok, status, data } = await request(base, '/api/announce', { method: 'POST', token: getToken(), body: payload });
        if (status === 401 || data.error === 'Chat password is not configured') {
          endSession(status === 401 ? 'Session ended. Unlock again.' : data.error);
          return;
        }
        if (!ok) {
          setStatus(sendStatus, typeof data.error === 'string' ? data.error : 'Could not send.', false);
          return;
        }
        messageInput.value = '';
        updateCount();
        if (data.item) takeItems([data.item], 'merge');
        const extra = data.stored === false ? ' Roblox accepted it, but history did not save.' : '';
        setStatus(sendStatus, `Sent to every live server.${extra}`, true);
      } catch {
        setStatus(sendStatus, 'Could not reach the chat API.', false);
      } finally {
        if (sendBtn) sendBtn.disabled = false;
      }
    });
  }

  messageInput.addEventListener('input', () => {
    updateCount();
    if (sendStatus && sendStatus.classList.contains('bad')) setStatus(sendStatus, '', true);
  });

  for (const button of filterButtons) {
    button.addEventListener('click', () => {
      filterMode = button.dataset.filter || 'all';
      for (const other of filterButtons) other.setAttribute('aria-pressed', other === button ? 'true' : 'false');
      paint();
    });
  }

  if (pauseBtn) {
    pauseBtn.addEventListener('click', () => {
      paused = !paused;
      pauseBtn.textContent = paused ? 'Resume' : 'Pause';
      pauseBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
      if (!paused && getToken() && chatTabActive()) refreshChat(items.length ? 'merge' : 'replace');
      syncPoll();
      paintStatus();
    });
  }

  if (refreshBtn) refreshBtn.addEventListener('click', () => { if (getToken()) refreshChat('replace'); });

  for (const tab of document.querySelectorAll('[data-tab]')) {
    tab.addEventListener('click', () => {
      if (shouldPoll()) refreshChat(items.length ? 'merge' : 'replace');
      syncPoll();
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (shouldPoll()) refreshChat(items.length ? 'merge' : 'replace');
    syncPoll();
  });

  showGate();
  updateCount();
  if (getToken() && chatTabActive()) refreshChat('replace');
  syncPoll();
}

if (typeof document !== 'undefined') init();
