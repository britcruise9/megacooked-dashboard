import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import announce from '../api/announce.js';
import chat from '../api/chat.js';
import ingest from '../api/chat-ingest.js';
import { announcementId, chatMessageId } from '../lib/ids.js';
import { announceRequest } from '../lib/roblox.js';
import {
  appendItems,
  buildAppendCommands,
  buildTrimCommands,
  CHAT_KEY,
  listItems,
  resetStoreForTests,
  storageStatus,
} from '../lib/store.js';
import {
  describeStorageStatus,
  escapeHtml,
  filterItems,
  MAX_STORED,
  normalizeOrigin,
  renderFeedHtml,
  resolveApiBase,
  RETENTION_MS,
  sanitizeIngest,
  shortServerId,
} from '../lib/text.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'dash-test-password';
const INGEST_SECRET = 'ingest-test-secret';
const ROBLOX_KEY = 'roblox-test-key';
const ENV_KEYS = [
  'DASHBOARD_CHAT_PASSWORD',
  'ROBLOX_MESSAGING_API_KEY',
  'ROBLOX_CHAT_INGEST_SECRET',
  'ROBLOX_UNIVERSE_ID',
  'KV_REST_API_URL',
  'KV_REST_API_TOKEN',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
];

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    ended: false,
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      this.ended = true;
      return this;
    },
    end() {
      this.ended = true;
      return this;
    },
  };
}

async function call(handler, { method = 'GET', headers = {}, body, query = {} } = {}) {
  const req = { method, headers, body, query };
  const res = mockRes();
  await handler(req, res);
  return res;
}

async function sandbox(env, fn) {
  const prevEnv = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  const prevFetch = globalThis.fetch;
  for (const key of ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(env || {})) {
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
  resetStoreForTests();
  try {
    await fn();
  } finally {
    globalThis.fetch = prevFetch;
    resetStoreForTests();
    for (const [key, value] of prevEnv) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function forbidFetch() {
  globalThis.fetch = async () => {
    throw new Error('unexpected fetch');
  };
}

function dashHeaders(password = PASSWORD) {
  return { authorization: `Bearer ${password}` };
}

function htmlTags(html) {
  const tags = [];
  let i = 0;
  while (i < html.length) {
    if (html[i] !== '<') {
      i += 1;
      continue;
    }
    const start = i;
    i += 1;
    let quote = '';
    while (i < html.length) {
      const ch = html[i];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') {
        i += 1;
        break;
      }
      i += 1;
    }
    tags.push(html.slice(start, i));
  }
  return tags;
}

function assertSafeHtml(html) {
  const tags = htmlTags(html);
  assert.ok(tags.length > 0);
  for (const tag of tags) {
    assert.match(tag, /^<\/?(article|div|span|time|p)(\s|>)/);
    const names = [...tag.matchAll(/\s([a-zA-Z:-]+)\s*=/g)].map((match) => match[1].toLowerCase());
    for (const name of names) {
      assert.ok(['class', 'data-kind', 'data-id', 'datetime', 'title'].includes(name), `${name} in ${tag}`);
    }
    assert.equal(/\son[a-z]+\s*=/i.test(tag), false, tag);
    assert.equal(/javascript:/i.test(tag), false, tag);
  }
  assert.equal(/<script/i.test(html), false, html);
}

function gitShow(spec) {
  return execFileSync('git', ['show', spec], { cwd: root, encoding: 'utf8' });
}

function baseFile(spec) {
  for (const ref of ['origin/main', 'main']) {
    try { return gitShow(`${ref}:${spec}`); } catch { /* try the next ref */ }
  }
  throw new Error(`missing base file ${spec}`);
}

test('announce rejects missing, wrong, and oversized input before calling Roblox', async () => {
  await sandbox({ DASHBOARD_CHAT_PASSWORD: PASSWORD, ROBLOX_MESSAGING_API_KEY: ROBLOX_KEY }, async () => {
    forbidFetch();
    const missing = await call(announce, { method: 'POST', body: { message: 'hi' } });
    assert.equal(missing.statusCode, 401);
    assert.equal(missing.body.error, 'Unauthorized');

    const wrong = await call(announce, {
      method: 'POST',
      headers: dashHeaders('nope'),
      body: { message: 'hi' },
    });
    assert.equal(wrong.statusCode, 401);

    const short = await call(announce, {
      method: 'POST',
      headers: dashHeaders('x'),
      body: { message: 'hi' },
    });
    assert.equal(short.statusCode, 401);

    const empty = await call(announce, {
      method: 'POST',
      headers: dashHeaders(),
      body: { message: '   \u0000  ' },
    });
    assert.equal(empty.statusCode, 400);

    const huge = await call(announce, {
      method: 'POST',
      headers: dashHeaders(),
      body: { message: 'a'.repeat(201) },
    });
    assert.equal(huge.statusCode, 400);
    assert.match(huge.body.error, /200/);

    const badSender = await call(announce, {
      method: 'POST',
      headers: dashHeaders(),
      body: { message: 'hi', sender: 's'.repeat(41) },
    });
    assert.equal(badSender.statusCode, 400);

    const notJson = await call(announce, {
      method: 'POST',
      headers: dashHeaders(),
      body: 'not-json',
    });
    assert.equal(notJson.statusCode, 400);

    const leaked = JSON.stringify([missing.body, wrong.body, empty.body, huge.body]);
    assert.equal(leaked.includes(PASSWORD), false);
    assert.equal(leaked.includes(ROBLOX_KEY), false);
  });
});

test('announce formats the Roblox publish body and stores the announcement', async () => {
  await sandbox({ DASHBOARD_CHAT_PASSWORD: PASSWORD, ROBLOX_MESSAGING_API_KEY: ROBLOX_KEY }, async () => {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response('', { status: 200 });
    };
    const sent = await call(announce, {
      method: 'POST',
      headers: { 'x-dashboard-password': PASSWORD },
      body: JSON.stringify({ message: '  Hello\u0000 miners  ', sender: '  ' }),
    });
    assert.equal(sent.statusCode, 200);
    assert.equal(sent.body.ok, true);
    assert.equal(sent.body.stored, true);
    assert.equal(sent.body.item.kind, 'announce');
    assert.equal(sent.body.item.text, 'Hello miners');
    assert.equal(sent.body.item.sender, 'Mega Cooked');
    assert.equal(sent.body.status.persistent, false);
    assert.equal(sent.body.status.messagingConfigured, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://apis.roblox.com/cloud/v2/universes/10787409390:publishMessage');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.redirect, 'error');
    assert.equal(calls[0].init.headers['x-api-key'], ROBLOX_KEY);
    const robloxBody = JSON.parse(calls[0].init.body);
    assert.equal(robloxBody.topic, 'MegaCookedGlobalAnnounce');
    const payload = JSON.parse(robloxBody.message);
    assert.deepEqual(Object.keys(payload).sort(), ['sender', 'sentAt', 'text']);
    assert.equal(payload.text, 'Hello miners');
    assert.equal(payload.sender, 'Mega Cooked');
    assert.match(payload.sentAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(robloxBody.message.length <= 1024);
    assert.equal(JSON.stringify(sent.body).includes(ROBLOX_KEY), false);

    const listed = await call(chat, { headers: { authorization: `bearer ${PASSWORD}` } });
    assert.equal(listed.statusCode, 200);
    assert.equal(listed.body.items.length, 1);
    assert.equal(listed.body.items[0].text, 'Hello miners');
    assert.equal(listed.body.items[0].kind, 'announce');
    assert.equal(listed.headers['x-content-type-options'], 'nosniff');
    assert.match(listed.headers['content-type'], /application\/json/);
  });
});

test('announce uses a custom sender and universe, and does not store a Roblox failure', async () => {
  await sandbox({
    DASHBOARD_CHAT_PASSWORD: PASSWORD,
    ROBLOX_MESSAGING_API_KEY: ROBLOX_KEY,
    ROBLOX_UNIVERSE_ID: '42',
  }, async () => {
    globalThis.fetch = async () => new Response('no', { status: 403 });
    const failed = await call(announce, {
      method: 'POST',
      headers: dashHeaders(),
      body: { message: 'hi', sender: 'Booker' },
    });
    assert.equal(failed.statusCode, 502);
    assert.match(failed.body.error, /403/);
    assert.equal(JSON.stringify(failed.body).includes(ROBLOX_KEY), false);
    const listed = await call(chat, { headers: dashHeaders() });
    assert.deepEqual(listed.body.items, []);

    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response('', { status: 200 });
    };
    const sent = await call(announce, {
      method: 'POST',
      headers: dashHeaders(),
      body: { message: 'a'.repeat(200), sender: 'Booker' },
    });
    assert.equal(sent.statusCode, 200);
    assert.equal(sent.body.item.sender, 'Booker');
    assert.equal(sent.body.item.text.length, 200);
    assert.equal(calls[0].url, 'https://apis.roblox.com/cloud/v2/universes/42:publishMessage');
    const payload = JSON.parse(JSON.parse(calls[0].init.body).message);
    assert.equal(payload.sender, 'Booker');
    assert.equal(payload.text, 'a'.repeat(200));
  });
});

test('announce reports a down Roblox and a down history store without leaking secrets', async () => {
  await sandbox({
    DASHBOARD_CHAT_PASSWORD: PASSWORD,
    ROBLOX_MESSAGING_API_KEY: ROBLOX_KEY,
    KV_REST_API_URL: 'https://kv.example',
    KV_REST_API_TOKEN: 'kv-test-token',
  }, async () => {
    globalThis.fetch = async () => { throw new Error(`network ${ROBLOX_KEY}`); };
    const down = await call(announce, {
      method: 'POST',
      headers: dashHeaders(),
      body: { message: 'hi' },
    });
    assert.equal(down.statusCode, 502);
    assert.equal(down.body.error, 'Could not reach Roblox');
    assert.equal(JSON.stringify(down.body).includes(ROBLOX_KEY), false);

    globalThis.fetch = async (url) => {
      if (String(url).includes('apis.roblox.com')) return new Response('', { status: 200 });
      assert.equal(String(url), 'https://kv.example/pipeline');
      return new Response('nope', { status: 500 });
    };
    const saved = await call(announce, {
      method: 'POST',
      headers: dashHeaders(),
      body: { message: 'still sent' },
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.body.ok, true);
    assert.equal(saved.body.stored, false);
    assert.equal(saved.body.item.text, 'still sent');
    assert.equal(JSON.stringify(saved.body).includes('kv-test-token'), false);
  });
});

test('announce stays closed when the password or Roblox key is not configured', async () => {
  await sandbox({}, async () => {
    forbidFetch();
    const closed = await call(announce, { method: 'POST', headers: dashHeaders(), body: { message: 'hi' } });
    assert.equal(closed.statusCode, 503);
    assert.match(closed.body.error, /password/i);
  });
  await sandbox({ DASHBOARD_CHAT_PASSWORD: PASSWORD }, async () => {
    forbidFetch();
    const noKey = await call(announce, { method: 'POST', headers: dashHeaders(), body: { message: 'hi' } });
    assert.equal(noKey.statusCode, 503);
    assert.match(noKey.body.error, /MessagingService/);
  });
  await sandbox({
    DASHBOARD_CHAT_PASSWORD: PASSWORD,
    ROBLOX_MESSAGING_API_KEY: ROBLOX_KEY,
    ROBLOX_UNIVERSE_ID: 'nope',
  }, async () => {
    forbidFetch();
    const badUniverse = await call(announce, { method: 'POST', headers: dashHeaders(), body: { message: 'hi' } });
    assert.equal(badUniverse.statusCode, 500);
  });
});

test('announce request builder refuses an oversized Roblox payload', () => {
  const request = announceRequest({ text: 'hi', sender: 'Mega Cooked' }, new Date('2026-12-17T03:00:00.000Z'));
  assert.equal(request.body.topic, 'MegaCookedGlobalAnnounce');
  assert.equal(JSON.parse(request.body.message).sentAt, '2026-12-17T03:00:00.000Z');
  assert.throws(() => announceRequest({ text: 'x'.repeat(900), sender: 'y'.repeat(80) }), /too large/);
  assert.notEqual(
    announcementId('2026-12-17T03:00:00.000Z'),
    announcementId('2026-12-17T03:00:00.000Z'),
  );
});

test('chat ingest requires its own secret and sanitizes the batch', async () => {
  await sandbox({
    DASHBOARD_CHAT_PASSWORD: PASSWORD,
    ROBLOX_CHAT_INGEST_SECRET: INGEST_SECRET,
  }, async () => {
    const noHeader = await call(ingest, { method: 'POST', body: { messages: [] } });
    assert.equal(noHeader.statusCode, 401);
    const dashboardPassword = await call(ingest, {
      method: 'POST',
      headers: dashHeaders(),
      body: { messages: [{ text: 'nope' }] },
    });
    assert.equal(dashboardPassword.statusCode, 401);

    const now = Date.now();
    const accepted = await call(ingest, {
      method: 'POST',
      headers: { 'X-Ingest-Secret': INGEST_SECRET },
      body: {
        serverId: 'job/../abc-1',
        messages: [
          {
            userId: 'user-99',
            username: 'Bad<script>',
            displayName: 'Hi <there>',
            text: '<script>alert(1)</script>',
            timestamp: now - 1000,
          },
          {
            userId: 99,
            username: 'Bad<script>',
            displayName: 'Hi <there>',
            text: '<script>alert(1)</script>',
            timestamp: now - 1000,
          },
          { text: '   ', timestamp: now },
          { text: 'x'.repeat(250), username: 'Ok_Name', timestamp: now + 60 * 60 * 1000 },
          { text: 'too old', timestamp: now - RETENTION_MS - 5000 },
        ],
      },
    });
    assert.equal(accepted.statusCode, 200);
    assert.equal(accepted.body.accepted, 2);
    assert.equal(accepted.body.dropped, 3);
    assert.equal(JSON.stringify(accepted.body).includes(INGEST_SECRET), false);

    const listed = await call(chat, { headers: dashHeaders() });
    assert.equal(listed.body.items.length, 2);
    const scripted = listed.body.items.find((item) => item.text.includes('script'));
    assert.equal(scripted.text, '<script>alert(1)</script>');
    assert.equal(scripted.username, 'Badscript');
    assert.equal(scripted.displayName, 'Hi there');
    assert.equal(scripted.userId, '99');
    assert.equal(scripted.serverId, 'jobabc-1');
    assert.equal(scripted.kind, 'chat');
    const long = listed.body.items.find((item) => item.username === 'Ok_Name');
    assert.equal(long.text.length, 200);
    assert.ok(long.timestamp <= now + 2000);

    const html = renderFeedHtml([scripted], { formatTime: () => 'TIME' });
    assertSafeHtml(html);
    assert.equal(/<script/i.test(html), false);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;&#47;script&gt;/);
    assert.match(html, /@Badscript/);
    assert.match(html, />obabc1</);
    assert.match(html, /title="jobabc-1"/);
  });
});

test('chat ingest is closed without its secret and rejects a bad batch', async () => {
  await sandbox({ DASHBOARD_CHAT_PASSWORD: PASSWORD }, async () => {
    const closed = await call(ingest, {
      method: 'POST',
      headers: { 'x-ingest-secret': INGEST_SECRET },
      body: { messages: [{ text: 'hi' }] },
    });
    assert.equal(closed.statusCode, 503);
  });
  await sandbox({ ROBLOX_CHAT_INGEST_SECRET: INGEST_SECRET }, async () => {
    const bad = await call(ingest, {
      method: 'POST',
      headers: { 'x-ingest-secret': INGEST_SECRET },
      body: { messages: 'hi' },
    });
    assert.equal(bad.statusCode, 400);
    const extra = await call(ingest, {
      method: 'POST',
      headers: { 'x-ingest-secret': INGEST_SECRET },
      body: { serverId: 's', messages: Array.from({ length: 51 }, (_, i) => ({ text: `m${i}`, timestamp: Date.now() })) },
    });
    assert.equal(extra.statusCode, 200);
    assert.equal(extra.body.accepted, 50);
    assert.equal(extra.body.dropped, 1);
  });
});

test('chat list honors since and limit and keeps the newest rows', async () => {
  await sandbox({ DASHBOARD_CHAT_PASSWORD: PASSWORD, ROBLOX_CHAT_INGEST_SECRET: INGEST_SECRET }, async () => {
    const now = Date.now();
    await call(ingest, {
      method: 'POST',
      headers: { 'x-ingest-secret': INGEST_SECRET },
      body: {
        serverId: 'server-abcdef',
        messages: [
          { text: 'older', username: 'A', timestamp: now - 5000 },
          { text: 'newer', username: 'B', timestamp: now - 1000 },
        ],
      },
    });
    const all = await call(chat, { headers: dashHeaders(), query: { limit: '10' } });
    assert.deepEqual(all.body.items.map((item) => item.text), ['older', 'newer']);
    const newest = await call(chat, { headers: dashHeaders(), query: { limit: '1' } });
    assert.deepEqual(newest.body.items.map((item) => item.text), ['newer']);
    const since = await call(chat, {
      headers: dashHeaders(),
      query: { since: String(all.body.items[1].timestamp) },
    });
    assert.deepEqual(since.body.items.map((item) => item.text), ['newer']);
    const iso = await call(chat, {
      headers: dashHeaders(),
      query: { since: new Date(all.body.items[0].timestamp).toISOString() },
    });
    assert.equal(iso.body.items.length, 2);
    const after = await call(chat, {
      headers: dashHeaders(),
      query: { since: String(all.body.items[1].timestamp + 1) },
    });
    assert.deepEqual(after.body.items, []);
    const badSince = await call(chat, { headers: dashHeaders(), query: { since: 'yesterday' } });
    assert.equal(badSince.statusCode, 400);
    assert.equal(all.body.status.persistent, false);
    assert.equal(all.body.status.storageConfigured, false);
    assert.match(describeStorageStatus(all.body.status), /persistent: false/);
  });
});

test('memory store drops expired rows and keeps the newest 200', async () => {
  await sandbox({}, async () => {
    const now = 1_700_000_000_000;
    const items = Array.from({ length: 205 }, (_, index) => ({
      id: `id-${index}`,
      kind: 'chat',
      text: `m${index}`,
      sender: '',
      username: 'A',
      displayName: 'A',
      userId: '1',
      serverId: 's',
      timestamp: now - 204 + index,
    }));
    items.push({ ...items[0], id: 'old', text: 'old', timestamp: now - RETENTION_MS - 10 });
    await appendItems(items, now);
    const listed = await listItems({ limit: MAX_STORED, now });
    assert.equal(listed.length, 200);
    assert.equal(listed[0].text, 'm5');
    assert.equal(listed.at(-1).text, 'm204');
    assert.equal(listed.some((item) => item.text === 'old'), false);
    const aged = await listItems({ now: now + RETENTION_MS + 1 });
    assert.deepEqual(aged, []);
  });
});

test('redis commands trim to 200 and 24h, and KV wins over Upstash', async () => {
  const now = 1_700_000_000_000;
  const trim = buildTrimCommands(now);
  assert.deepEqual(trim[1], [CHAT_KEY === 'megacooked:chat' ? 'ZREMRANGEBYRANK' : '', CHAT_KEY, '0', '-201']);
  assert.equal(trim[0][0], 'ZREMRANGEBYSCORE');
  assert.equal(trim[0][3], String(now - RETENTION_MS - 1));
  const item = {
    id: 'abc',
    kind: 'chat',
    text: 'hi',
    sender: '',
    username: 'A',
    displayName: 'A',
    userId: '1',
    serverId: 'server',
    timestamp: now,
  };
  const append = buildAppendCommands([item], now);
  assert.equal(append[0][0], 'ZADD');
  assert.equal(append[0][2], String(now));
  assert.equal(JSON.parse(append[0][3]).text, 'hi');

  await sandbox({
    KV_REST_API_URL: 'https://kv.example/',
    KV_REST_API_TOKEN: 'kv-test-token',
    UPSTASH_REDIS_REST_URL: 'https://upstash.example',
    UPSTASH_REDIS_REST_TOKEN: 'up-token',
    ROBLOX_MESSAGING_API_KEY: ROBLOX_KEY,
  }, async () => {
    assert.equal(storageStatus().persistent, true);
    assert.equal(storageStatus().storageConfigured, true);
    const seen = [];
    const db = new Map();
    globalThis.fetch = async (url, init) => {
      seen.push({ url: String(url), authorization: init.headers.authorization });
      const commands = JSON.parse(init.body);
      const results = commands.map((command) => {
        const [op, , ...rest] = command;
        if (op === 'ZADD') {
          for (let i = 0; i < rest.length; i += 2) db.set(rest[i + 1], Number(rest[i]));
          return db.size;
        }
        if (op === 'ZRANGE') {
          return [...db.entries()].sort((a, b) => a[1] - b[1]).map(([member]) => member);
        }
        if (op === 'ZREMRANGEBYSCORE' || op === 'ZREMRANGEBYRANK') return 0;
        throw new Error(`unexpected ${op}`);
      });
      return new Response(JSON.stringify(results.map((result) => ({ result }))), { status: 200 });
    };
    await appendItems([item], now);
    const listed = await listItems({ now });
    assert.equal(listed[0].text, 'hi');
    assert.ok(seen.every((callInfo) => callInfo.url === 'https://kv.example/pipeline'));
    assert.ok(seen.every((callInfo) => callInfo.authorization === 'Bearer kv-test-token'));
    assert.equal(JSON.stringify(listed).includes('kv-test-token'), false);
  });
});

test('partial redis config stays in memory and flags itself', async () => {
  await sandbox({ KV_REST_API_URL: 'https://kv.example' }, async () => {
    forbidFetch();
    assert.equal(storageStatus().persistent, false);
    assert.equal(storageStatus().storageMisconfigured, true);
    await appendItems([{
      id: '1', kind: 'chat', text: 'local', sender: '', username: '', displayName: '', userId: '', serverId: '', timestamp: Date.now(),
    }]);
    const listed = await listItems();
    assert.equal(listed[0].text, 'local');
    assert.match(describeStorageStatus(storageStatus()), /incomplete/);
    assert.match(describeStorageStatus(storageStatus()), /persistent: false/);
  });
});

test('a configured store that is down does not pretend the history is empty', async () => {
  await sandbox({
    DASHBOARD_CHAT_PASSWORD: PASSWORD,
    UPSTASH_REDIS_REST_URL: 'https://upstash.example',
    UPSTASH_REDIS_REST_TOKEN: 'up-token',
  }, async () => {
    globalThis.fetch = async () => new Response('down', { status: 503 });
    const listed = await call(chat, { headers: dashHeaders() });
    assert.equal(listed.statusCode, 503);
    assert.equal(listed.body.error, 'Chat history is unavailable');
    assert.equal(JSON.stringify(listed.body).includes('up-token'), false);
    assert.equal(storageStatus().persistent, true);
  });
});

test('cors allows the dashboard and localhost, and preflight does not require a password', async () => {
  await sandbox({ DASHBOARD_CHAT_PASSWORD: PASSWORD }, async () => {
    const allowed = await call(chat, {
      headers: { origin: 'https://britcruise9.github.io', authorization: 'Bearer wrong' },
    });
    assert.equal(allowed.statusCode, 401);
    assert.equal(allowed.headers['access-control-allow-origin'], 'https://britcruise9.github.io');
    assert.equal(allowed.headers.vary, 'Origin');

    const local = await call(announce, {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:5173' },
    });
    assert.equal(local.statusCode, 204);
    assert.equal(local.headers['access-control-allow-origin'], 'http://localhost:5173');
    assert.match(local.headers['access-control-allow-headers'], /authorization/i);
    assert.match(local.headers['access-control-allow-headers'], /x-ingest-secret/);

    const loopback = await call(chat, {
      method: 'OPTIONS',
      headers: { origin: 'http://127.0.0.1:8080' },
    });
    assert.equal(loopback.statusCode, 204);
    assert.equal(loopback.headers['access-control-allow-origin'], 'http://127.0.0.1:8080');

    const denied = await call(chat, {
      headers: { origin: 'https://britcruise9.github.io.evil.example', authorization: `Bearer ${PASSWORD}` },
    });
    assert.equal(denied.statusCode, 200);
    assert.equal(denied.headers['access-control-allow-origin'], undefined);

    const method = await call(announce, { method: 'GET', headers: dashHeaders() });
    assert.equal(method.statusCode, 405);
    assert.match(method.headers.allow, /POST/);
    const postChat = await call(chat, { method: 'POST', headers: dashHeaders() });
    assert.equal(postChat.statusCode, 405);
  });
});

test('rendering escapes every user field and filters the feed', () => {
  assert.equal(escapeHtml(`&<>"'/`), '&amp;&lt;&gt;&quot;&#39;&#47;');
  const malicious = {
    id: '"><script>',
    kind: 'chat',
    text: '</p><img src=x onerror=alert(1)><script>alert(1)</script>',
    username: '"><script>',
    displayName: '</span><script>',
    serverId: '"><script>alert(1)',
    timestamp: Date.parse('2026-12-17T03:00:00.000Z'),
  };
  const html = renderFeedHtml([malicious, {
    id: 'ann',
    kind: 'announce',
    text: 'hello',
    sender: '<b>Mega</b>',
    timestamp: malicious.timestamp,
  }], { formatTime: () => '<script>nope</script>' });
  assertSafeHtml(html);
  assert.equal(/<script/i.test(html), false);
  assert.equal(/<img/i.test(html), false);
  assert.match(html, /&lt;script&gt;nope&lt;&#47;script&gt;/);
  assert.match(html, /data-kind="announce"/);
  assert.match(html, /&lt;b&gt;Mega&lt;&#47;b&gt;/);
  assert.equal(shortServerId('550e8400-e29b-41d4-a716-446655440000'), '440000');
  assert.equal(shortServerId('"><script>'), 'script');
  assert.deepEqual(filterItems([malicious, { kind: 'announce' }], 'chat').map((item) => item.kind), ['chat']);
  assert.deepEqual(filterItems([malicious, { kind: 'announce' }], 'announce').map((item) => item.kind), ['announce']);
  assert.equal(renderFeedHtml([]), '');
  const cleaned = sanitizeIngest({
    serverId: 'ok',
    messages: [{ text: 'a'.repeat(10) + '\u0007', username: 'Player_1', displayName: 'Eggs' }],
  }, 1_700_000_000_000);
  assert.equal(cleaned.items[0].text, 'a'.repeat(10));
  assert.equal(chatMessageId(cleaned.items[0]), chatMessageId(cleaned.items[0]));
});

test('api base resolution prefers the constant and rejects unsafe origins', () => {
  assert.equal(resolveApiBase('https://api.example', 'https://other.example', 'http://localhost:3000'), 'https://api.example');
  assert.equal(resolveApiBase('', 'https://other.example/chat', 'https://britcruise9.github.io'), 'https://other.example');
  assert.equal(resolveApiBase('', '', 'https://britcruise9.github.io'), '');
  assert.equal(resolveApiBase('', '', 'http://localhost:8787'), 'http://localhost:8787');
  assert.equal(resolveApiBase('', '', 'https://megacooked.vercel.app'), 'https://megacooked.vercel.app');
  assert.equal(normalizeOrigin('javascript:alert(1)'), '');
  assert.equal(normalizeOrigin('https://user:pass@evil.example'), '');
  assert.equal(normalizeOrigin('http://evil.example'), '');
  assert.equal(normalizeOrigin('http://127.0.0.1:4010/api/chat'), 'http://127.0.0.1:4010');
  assert.equal(describeStorageStatus({ persistent: true, messagingConfigured: false }), 'History is saved. Announcements are not configured.');
});

test('the money chart and existing tabs stay in place', () => {
  const current = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const original = baseFile('index.html');
  const sliceBetween = (html, startMark, endMark) => {
    const start = html.indexOf(startMark);
    const end = html.indexOf(endMark, start + startMark.length);
    assert.ok(start >= 0 && end > start, startMark);
    return html.slice(start, end);
  };
  assert.equal(
    sliceBetween(current, '<section id="money"', '<section id="ads"'),
    sliceBetween(original, '<section id="money"', '<section id="ads"'),
  );
  assert.equal(
    sliceBetween(current, '<div class="grid2">', '<section id="players"'),
    sliceBetween(original, '<div class="grid2">', '<section id="players"'),
  );
  const script = sliceBetween(current, '<script>\nconst RATE', '</script>');
  assert.match(script, /chart\('ch-net'/);
  assert.match(script, /chart\('ch-earn'/);
  assert.match(script, /chart\('ch-pay'/);
  assert.match(script, /flowChart\('ch-flow'/);
  assert.match(script, /d3\.csv\('data\/' \+ name \+ '\.csv\?t=' \+ t/);
  assert.match(script, /analytics_meta/);
  assert.match(script, /onboarding_device/);
  assert.doesNotMatch(script, /7:24 AM PT, Dec 16/);
  const style = (html) => html.slice(html.indexOf('<style>') + '<style>'.length, html.indexOf('</style>'));
  const added = style(current).slice(style(original).length);
  assert.ok(style(current).startsWith(style(original)));
  assert.doesNotMatch(added, /#ch-earn|#ch-flow|#ch-pay|#money|#ch-net/);
  assert.match(current, /data-tab="overview"[\s\S]*data-tab="players"[\s\S]*data-tab="money"[\s\S]*data-tab="ads"[\s\S]*data-tab="journey"[\s\S]*data-tab="youtube"[\s\S]*data-tab="chat"/);
  assert.match(current, /id="chat-feed"/);
  assert.match(current, /chat-ui\.js/);
  assert.match(current, /id="k-dau-live"/);
  assert.match(current, /id="k-session"/);
  assert.doesNotMatch(current, /id="k-qualified"|Qualified players|engage-note|Cumulative qualified players/);
  assert.match(current, /id="device-rows"/);
  assert.match(current, /Pulls fresh numbers from Roblox, Roblox Analytics and YouTube right now/);
  assert.match(current, /id="win-slider"/);
  assert.match(current, /\/api\/dashboard/);
  assert.doesNotMatch(current, /id="funnel"|getElementById\('funnel'\)|data-empty="funnel"/);
  assert.match(current, /id="onboarding"/);
  assert.match(current, /id="ad-funnel"/);
  assert.match(current, /<section id="creative"/);
  assert.match(current, /data-tab="creative"/);
  assert.match(current, /Roblox median ~14\.6 min \(~9\.6 min obbies, ~16\.8 min simulators\)\./);
  assert.match(current, /total game sessions/);
  assert.match(current, /unique players/);
  assert.match(current, /No active thumbnail A\/B test data yet/);
  assert.match(current, /ad\.campaign:read/);
  assert.match(current, /id="tb-creative"/);
  assert.match(current, /id="cr-spend"/);
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/stats.yml'), 'utf8');
  const originalWorkflow = baseFile('.github/workflows/stats.yml');
  assert.match(originalWorkflow, /collect_stats\.py/);
  assert.match(workflow, /python3 \.github\/scripts\/collect_stats\.py/);
  assert.match(workflow, /cron: "7,17,27,37,47,57 \* \* \* \*"/);
  assert.match(workflow, /ROBLOX_ANALYTICS_KEY/);
  assert.match(workflow, /if \[ -z "\$ROBLOX_ANALYTICS_KEY" \]/);
  assert.match(workflow, /exit 0/);
  assert.match(workflow, /python3 \.github\/scripts\/collect_analytics\.py \./);
  assert.match(workflow, /data\/players\.csv data\/youtube\.csv data\/onboarding\.csv data\/onboarding_device\.csv data\/engagement\.csv data\/analytics_meta\.csv/);
});

test('the chat page escapes through one renderer and the contract is documented', () => {
  const ui = fs.readFileSync(path.join(root, 'chat-ui.js'), 'utf8');
  const sinks = ui.split('\n').filter((line) => /innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(|new Function/.test(line));
  assert.deepEqual(sinks, ['    feed.innerHTML = renderFeedHtml(visible);']);
  assert.match(ui, /export const CHAT_API_BASE = '';/);
  assert.match(ui, /sessionStorage\.setItem\(TOKEN_STORAGE_KEY/);
  assert.match(ui, /sessionStorage\.removeItem\(TOKEN_STORAGE_KEY/);
  assert.doesNotMatch(ui, /localStorage\.setItem\(TOKEN_STORAGE_KEY/);
  assert.match(ui, /5000/);
  const doc = fs.readFileSync(path.join(root, 'docs/ROBLOX_GLOBAL_CHAT.md'), 'utf8');
  for (const name of [
    'DASHBOARD_CHAT_PASSWORD',
    'ROBLOX_MESSAGING_API_KEY',
    'ROBLOX_CHAT_INGEST_SECRET',
    'ROBLOX_UNIVERSE_ID',
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
  ]) {
    assert.match(doc, new RegExp(name));
  }
  assert.match(doc, /MegaCookedGlobalAnnounce/);
  assert.match(doc, /x-ingest-secret/);
  assert.match(doc, /x-api-key/);
  assert.match(doc, /10787409390/);
  assert.match(doc, /122103790150905/);
  assert.match(doc, /text/);
  assert.match(doc, /sender/);
  assert.match(doc, /sentAt/);
});
