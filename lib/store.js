import { compareItems, MAX_STORED, RETENTION_MS } from './text.js';

export const CHAT_KEY = 'megacooked:chat';

let memory = [];

function envValue(name) {
  const value = process.env[name];
  if (typeof value !== 'string') return '';
  return value.trim();
}

export function resolveStorageConfig() {
  const kvUrl = envValue('KV_REST_API_URL');
  const kvToken = envValue('KV_REST_API_TOKEN');
  const upUrl = envValue('UPSTASH_REDIS_REST_URL');
  const upToken = envValue('UPSTASH_REDIS_REST_TOKEN');
  if (kvUrl || kvToken) {
    if (kvUrl && kvToken) {
      return { url: kvUrl, token: kvToken, persistent: true, storageConfigured: true, storageMisconfigured: false, kind: 'kv' };
    }
    return { persistent: false, storageConfigured: false, storageMisconfigured: true, kind: 'memory' };
  }
  if (upUrl || upToken) {
    if (upUrl && upToken) {
      return { url: upUrl, token: upToken, persistent: true, storageConfigured: true, storageMisconfigured: false, kind: 'upstash' };
    }
    return { persistent: false, storageConfigured: false, storageMisconfigured: true, kind: 'memory' };
  }
  return { persistent: false, storageConfigured: false, storageMisconfigured: false, kind: 'memory' };
}

export function storageStatus() {
  const cfg = resolveStorageConfig();
  return {
    persistent: cfg.persistent,
    storageConfigured: cfg.storageConfigured,
    storageMisconfigured: cfg.storageMisconfigured,
    messagingConfigured: Boolean(envValue('ROBLOX_MESSAGING_API_KEY')),
  };
}

export function buildTrimCommands(now = Date.now()) {
  const cutoff = now - RETENTION_MS;
  return [
    ['ZREMRANGEBYSCORE', CHAT_KEY, '-inf', String(cutoff - 1)],
    ['ZREMRANGEBYRANK', CHAT_KEY, '0', String(-(MAX_STORED + 1))],
  ];
}

export function buildAppendCommands(items, now = Date.now()) {
  const cutoff = now - RETENTION_MS;
  const fresh = (items || []).filter((item) => item && Number.isFinite(item.timestamp) && item.timestamp >= cutoff);
  const commands = [];
  if (fresh.length) {
    const args = ['ZADD', CHAT_KEY];
    for (const item of fresh) args.push(String(item.timestamp), JSON.stringify(item));
    commands.push(args);
  }
  commands.push(...buildTrimCommands(now));
  return commands;
}

export function buildReadCommands(now = Date.now()) {
  return [['ZRANGE', CHAT_KEY, '0', '-1'], ...buildTrimCommands(now)];
}

function prune(list, now) {
  const cutoff = now - RETENTION_MS;
  const map = new Map();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.id !== 'string' || !item.id) continue;
    if (item.kind !== 'chat' && item.kind !== 'announce') continue;
    if (!Number.isFinite(item.timestamp) || item.timestamp < cutoff) continue;
    map.set(item.id, item);
  }
  return [...map.values()].sort(compareItems).slice(-MAX_STORED);
}

async function redisPipeline(cfg, commands) {
  const response = await fetch(`${cfg.url.replace(/\/+$/, '')}/pipeline`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${cfg.token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(commands),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Store request failed (${response.status})`);
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error('Store returned an unexpected response');
  return data.map((row) => {
    if (row && typeof row === 'object' && row.error) throw new Error('Store command failed');
    return row ? row.result : null;
  });
}

export async function appendItems(items, now = Date.now()) {
  const cfg = resolveStorageConfig();
  if (!cfg.persistent) {
    memory = prune([...memory, ...(items || [])], now);
    return;
  }
  await redisPipeline(cfg, buildAppendCommands(items, now));
}

export async function listItems({ since = null, limit = 100, now = Date.now() } = {}) {
  const cfg = resolveStorageConfig();
  let rows;
  if (!cfg.persistent) {
    memory = prune(memory, now);
    rows = memory.slice();
  } else {
    const results = await redisPipeline(cfg, buildReadCommands(now));
    const members = Array.isArray(results[0]) ? results[0] : [];
    const parsed = [];
    for (const member of members) {
      if (typeof member !== 'string') continue;
      try { parsed.push(JSON.parse(member)); } catch { /* skip corrupt rows */ }
    }
    rows = prune(parsed, now);
  }
  if (since != null) rows = rows.filter((item) => item.timestamp >= since);
  if (rows.length > limit) rows = rows.slice(-limit);
  return rows.map((item) => ({ ...item }));
}

export function resetStoreForTests() {
  memory = [];
}
