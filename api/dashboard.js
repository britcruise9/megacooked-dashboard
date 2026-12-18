// Live data for the Mega Cooked dashboard.
// GET /api/dashboard?since=<ISO>&until=<ISO>&refresh=1
// The Roblox Analytics key is read from process.env.ROBLOX_ANALYTICS_KEY on the server only.
// It is never sent to the browser and never included in a response or an error message.

const UNIVERSE_ID = 10787409390;
const PLACE_ID = 122103790150905;
const CHANNEL_ID = 'UCK53fstypYS3nxujVQ9i6HQ';
const REPO_RAW = 'https://raw.githubusercontent.com/britcruise9/megacooked-dashboard/main/data/';
const CSV_FILES = ['players', 'daily', 'ads', 'funnel', 'youtube', 'ads_manager', 'onboarding', 'cash_economy', 'cash_summary', 'custom_events', 'cash_hourly', 'onboarding_device', 'engagement', 'analytics_meta'];
const LAUNCH = '2026-12-14T00:00:00Z';
const QUALIFIED_TARGET = 100;
const JOURNEY_NAME = 'FirstSession';
const AQ = 'https://apis.roblox.com/analytics-query-api/v1/universes/' + UNIVERSE_ID;
const TTL_MS = 5 * 60 * 1000;
const FN = [{ dimension: 'FunnelName', values: ['FUNNEL_TYPE_ONBOARDING'], operation: 'In' }];
const STEP_NAMES = { 1: 'Join', 2: 'First egg picked up', 3: 'First egg placed', 4: 'First hatch', 5: 'Level 2 unlocked', 6: 'First shop open', 7: 'First purchase prompt' };
const DEVICES = [
  ['All devices', []],
  ['Computer', [['Platform', 'Computer']]],
  ['Phone (Android)', [['Platform', 'Phone'], ['OperatingSystem', 'Android']]],
  ['Phone (iPhone)', [['Platform', 'Phone'], ['OperatingSystem', 'iOS']]],
  ['Tablet (Android)', [['Platform', 'Tablet'], ['OperatingSystem', 'Android']]],
  ['Tablet (iPad)', [['Platform', 'Tablet'], ['OperatingSystem', 'iOS']]],
];
// Image filenames from Ads Manager, keyed by AdId. The analytics key does not
// return filenames; fill these in when the mapping is known.
const AD_LABEL_MAP = {
  '762e1592-c948-4082-b727-ed52ee848465': '',
  '18b013c8-60d5-4fa6-bf7d-98cd67c9d177': '',
  'e3692a97-20b8-4b89-afe7-e1b427ad9d9c': '',
  '50743a68-22fd-46e1-96ac-132dae183561': '',
  '9ab7ad3c-2247-4824-b42f-cb987243a29e': '',
  '47fbcab0-3447-4544-a320-7638ec48227f': '',
};
// Cumulative Sponsored Ads totals through Dec 18, 2:00 AM PT (10:00 UTC).
const CREATIVE_SNAPSHOT_UTC = '2026-12-18T10:00:00Z';
const CREATIVE_SNAPSHOT = [
  ['762e1592-c948-4082-b727-ed52ee848465', 70572, 749, 45.86],
  ['18b013c8-60d5-4fa6-bf7d-98cd67c9d177', 26321, 169, 13.64],
  ['e3692a97-20b8-4b89-afe7-e1b427ad9d9c', 24318, 316, 26.69],
  ['50743a68-22fd-46e1-96ac-132dae183561', 8191, 108, 6.56],
  ['9ab7ad3c-2247-4824-b42f-cb987243a29e', 5087, 59, 4.61],
  ['47fbcab0-3447-4544-a320-7638ec48227f', 4753, 57, 4.48],
];
const CREATIVE_TTL_MS = 8 * 60 * 1000;
const YT_AUDIENCE = { rCAb7wUsU1Y: 'not_kids', '7bLrqZJ1bqg': 'kids' };
const UA = 'Mozilla/5.0 (compatible; MegaCookedDashboard/1.0)';

const cache = new Map();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const iso = d => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z');

function parseTime(v) {
  if (v == null || v === '') return null;
  const d = new Date(String(v));
  return isNaN(+d) ? undefined : d;
}

async function fetchWithTimeout(url, opts = {}, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}

// ---------- Roblox Analytics ----------
// Roblox allows about 30 analytics requests per minute per key (x-ratelimit-limit: 30;w=60),
// and the GitHub collector shares the key. So window-dependent queries (funnel, device split)
// run on every refresh, and slower-moving pieces are cached per component.
function analyticsKey() { return String(process.env.ROBLOX_ANALYTICS_KEY || '').trim(); }
const RL = { remaining: 30, resetAt: 0 };
const comp = new Map();

class RateLimited extends Error { constructor() { super('Roblox analytics rate limit (30 requests per minute); showing the last good numbers'); this.rateLimited = true; } }

async function aqRequest(method, url, body, reserve) {
  if (Date.now() < RL.resetAt && RL.remaining <= reserve) throw new RateLimited();
  const res = await fetchWithTimeout(url, {
    method,
    headers: { 'x-api-key': analyticsKey(), 'content-type': 'application/json' },
    body: body == null ? undefined : JSON.stringify(body),
  }, 10000);
  const rem = Number(res.headers.get('x-ratelimit-remaining')), reset = Number(res.headers.get('x-ratelimit-reset'));
  if (!isNaN(rem)) RL.remaining = rem;
  if (!isNaN(reset)) RL.resetAt = Date.now() + reset * 1000;
  if (res.status === 429) { RL.remaining = 0; if (isNaN(reset)) RL.resetAt = Date.now() + 30000; throw new RateLimited(); }
  let json = {};
  try { json = await res.json(); } catch { json = {}; }
  return { status: res.status, json };
}

async function aq(body, kind = 'metrics', reserve = 0) {
  let { status, json } = await aqRequest('POST', AQ + '/' + kind, body, reserve);
  let n = 0;
  while (json && json.done === false && json.path && n < 12) {
    n++; await sleep(700);
    ({ status, json } = await aqRequest('GET', 'https://apis.roblox.com/' + String(json.path).replace(/^\//, ''), null, 0));
  }
  if (status !== 200 || !json || json.error) {
    const msg = (json && json.error && json.error.message) ? String(json.error.message).slice(0, 200) : 'HTTP ' + status;
    const e = new Error(msg); e.status = status; throw e;
  }
  return (json.response || json);
}

// Component cache: returns { value, age_s, stale }. On failure it serves the last good value.
async function cached(key, ttlMs, force, fn) {
  const hit = comp.get(key);
  if (hit && !force && Date.now() - hit.at < ttlMs) return { value: hit.value, age_s: Math.round((Date.now() - hit.at) / 1000), stale: false };
  try {
    const value = await fn();
    comp.set(key, { at: Date.now(), value });
    if (comp.size > 300) comp.delete(comp.keys().next().value);
    return { value, age_s: 0, stale: false };
  } catch (e) {
    if (hit) return { value: hit.value, age_s: Math.round((Date.now() - hit.at) / 1000), stale: true, error: e.message };
    throw e;
  }
}

async function pool(tasks, size) {
  const out = new Array(tasks.length);
  let i = 0;
  async function worker() { while (i < tasks.length) { const k = i++; try { out[k] = { ok: true, value: await tasks[k]() }; } catch (e) { out[k] = { ok: false, error: e.message || String(e) }; } } }
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, worker));
  return out;
}

function funnelSteps(values) {
  const rows = [];
  for (const v of values || []) {
    const b = (v.breakdowns || []).find(x => x.dimension === 'FunnelStep');
    if (!b || !(v.dataPoints || []).length) continue;
    const step = parseInt(b.value, 10);
    const name = b.displayValue && b.displayValue !== b.value ? b.displayValue : (STEP_NAMES[step] || 'Step ' + b.value);
    rows.push({ step, name, players: Math.round(Number(v.dataPoints[v.dataPoints.length - 1].value) || 0) });
  }
  return rows.sort((a, b) => a.step - b.step);
}
function seriesByDay(resp) {
  const out = {};
  for (const v of resp.values || []) for (const p of v.dataPoints || []) out[String(p.time).slice(0, 10)] = p.value;
  return out;
}
const total = resp => { const pts = (resp.values || []).flatMap(v => v.dataPoints || []); return pts.length ? Number(pts[pts.length - 1].value) : null; };
const dimValues = (resp, dim) => ((resp.values || []).find(v => v.dimension === dim)?.values || []).map(v => v.value);

function metricRows(resp, dimension) {
  const rows = [];
  for (const v of (resp && resp.values) || []) {
    const parts = v.breakdowns || v.breakdownValue || [];
    const b = parts.find(x => x && x.dimension === dimension) || (parts.length === 1 ? parts[0] : null);
    if (!b || b.value == null) continue;
    const pts = v.dataPoints || v.datapoints || [];
    const raw = pts.length ? Number(pts[pts.length - 1].value) : 0;
    rows.push({
      key: String(b.value),
      label: b.displayValue && String(b.displayValue) !== String(b.value) ? String(b.displayValue) : '',
      value: Number.isFinite(raw) ? raw : 0,
    });
  }
  return rows;
}

function adLabel(id, apiLabel) {
  if (AD_LABEL_MAP[id]) return AD_LABEL_MAP[id];
  if (apiLabel && apiLabel !== id) return apiLabel;
  return '';
}

function snapshotCreative(message) {
  return {
    status: 'fallback',
    source: 'snapshot',
    as_of_utc: CREATIVE_SNAPSHOT_UTC,
    as_of_label: 'Dec 18, 2:00 AM PT',
    ads: CREATIVE_SNAPSHOT.map(([ad_id, impressions, clicks, spend_usd]) => ({
      ad_id, label: AD_LABEL_MAP[ad_id] || '', impressions, clicks, spend_usd,
    })),
    thumbnails: [],
    message,
    age_s: null,
    stale: false,
  };
}

// Four Sponsored Ads queries, cached for 8 minutes. A 429 or any other failure
// returns the Dec 18 snapshot instead of failing the rest of /api/dashboard.
async function collectCreative(end, force) {
  const fallback = (message) => snapshotCreative(message);
  try {
    const r = await cached('creative', CREATIVE_TTL_MS, force, async () => {
      if (Date.now() < RL.resetAt && RL.remaining <= 8) throw new RateLimited();
      const specs = [
        ['SponsoredAdsImpressions', 'AdId'],
        ['SponsoredAdsClicks', 'AdId'],
        ['SponsoredAdsSpendUsd', 'AdId'],
        ['ThumbnailImpressions', 'ThumbnailAsset'],
      ];
      const got = await Promise.all(specs.map(([metric, dimension]) => aq({
        metric, granularity: 'None', breakdown: [dimension], startTime: LAUNCH, endTime: end,
      }, 'metrics', 8).then(value => ({ ok: true, value }), error => ({ ok: false, error }))));
      const [impr, clicks, spend, thumbs] = got;
      const failed = [impr, clicks, spend].find(x => !x.ok);
      if (failed) throw failed.error;
      const byId = new Map();
      const take = (rows, field, round) => {
        for (const row of rows) {
          const cur = byId.get(row.key) || { ad_id: row.key, label: adLabel(row.key, row.label), impressions: 0, clicks: 0, spend_usd: 0 };
          cur.label = cur.label || adLabel(row.key, row.label);
          cur[field] = round ? Math.round(row.value) : Math.round(row.value * 100) / 100;
          byId.set(row.key, cur);
        }
      };
      take(metricRows(impr.value, 'AdId'), 'impressions', true);
      take(metricRows(clicks.value, 'AdId'), 'clicks', true);
      take(metricRows(spend.value, 'AdId'), 'spend_usd', false);
      const ads = [...byId.values()].sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks);
      const thumbnails = (thumbs.ok ? metricRows(thumbs.value, 'ThumbnailAsset') : [])
        .map(t => ({ asset_id: t.key, label: t.label, impressions: Math.round(t.value || 0) }))
        .sort((a, b) => b.impressions - a.impressions);
      return { status: 'live', source: 'live', as_of_utc: end, ads, thumbnails, message: '' };
    });
    return { ...r.value, age_s: r.age_s, stale: !!r.stale, status: r.stale && r.value.status === 'live' ? 'stale' : r.value.status, message: r.stale ? (r.error || r.value.message || 'Showing the last live reading.') : r.value.message };
  } catch (e) {
    const limited = !!(e && e.rateLimited) || /rate limit/i.test((e && e.message) || '');
    return fallback(limited
      ? 'Live Sponsored Ads metrics were rate-limited, so this is the Dec 18, 2:00 AM PT snapshot.'
      : 'Live Sponsored Ads metrics did not answer, so this is the Dec 18, 2:00 AM PT snapshot.');
  }
}

async function collectAnalytics(since, until, force, isNow) {
  if (!analyticsKey()) {
    return {
      status: 'missing_key',
      message: 'ROBLOX_ANALYTICS_KEY is not set on the Vercel project yet.',
      creative: { status: 'missing_key', ads: [], thumbnails: [], message: 'ROBLOX_ANALYTICS_KEY is not set, so live Sponsored Ads metrics are unavailable.' },
    };
  }
  const start = iso(since || LAUNCH), end = iso(until);
  const wkey = start + '|' + (isNow ? 'now' : end);
  const errors = [], freshness = {};
  const note = (name, r) => { freshness[name] = { age_s: r.age_s, stale: r.stale }; if (r.error) errors.push(name + ': ' + r.error); };

  // 1) Funnel and device split for the window (6 requests). Forced on refresh.
  let funnel = null;
  try {
    const r = await cached('funnel|' + wkey, 4 * 60000, force, async () => {
      const res = await pool(DEVICES.map(([label, fl]) => () => aq({
        metric: 'FunnelUserTotalCount', granularity: 'None', startTime: start, endTime: end, breakdown: ['FunnelStep'],
        filter: FN.concat(fl.map(([d, v]) => ({ dimension: d, values: [v], operation: 'In' }))),
      }, 'metrics', 0).then(x => ({ label, steps: funnelSteps(x.values) }))), 3);
      const bad = res.filter(x => !x.ok);
      if (bad.length) throw new Error(bad[0].error);
      return res.map(x => x.value);
    });
    note('funnel', r); funnel = r.value;
  } catch (e) { errors.push('funnel: ' + e.message); }
  const onboarding = [], onboardingDevice = [];
  (funnel || []).forEach(d => { if (d.label === 'All devices') onboarding.push(...d.steps); d.steps.forEach(s => onboardingDevice.push({ device: d.label, ...s })); });
  const names = Object.fromEntries(onboarding.map(s => [s.step, s.name]));
  onboardingDevice.forEach(s => { if (/^Step /.test(s.name) && names[s.step]) s.name = names[s.step]; });

  // 2) Journeys: is FirstSession there yet? (1 request, every 5 minutes)
  let journeys;
  try {
    const dv = await cached('journey-names', 5 * 60000, false, async () => dimValues(await aq({ metric: 'JourneyStageUserCount', dimensions: ['JourneyName'], startTime: LAUNCH, endTime: end }, 'dimension-values', 4), 'JourneyName'));
    note('journey_names', dv);
    if (!dv.value.includes(JOURNEY_NAME)) journeys = { status: 'waiting', name: JOURNEY_NAME, message: 'Ready — waiting for FirstSession in Creator Hub', journeys_found: dv.value };
    else {
      const jf = [{ dimension: 'JourneyName', values: [JOURNEY_NAME], operation: 'In' }];
      const jr = await cached('journey|' + wkey, 4 * 60000, force, async () => {
        const st = await aq({ metric: 'JourneyStageUserCount', granularity: 'None', startTime: start, endTime: end, breakdown: ['FromStage'], filter: jf }, 'metrics', 4);
        const [tot, done] = await pool([
          () => aq({ metric: 'JourneyTotalUsers', granularity: 'None', startTime: start, endTime: end, filter: jf }, 'metrics', 6),
          () => aq({ metric: 'JourneyCompletionUsers', granularity: 'None', startTime: start, endTime: end, filter: jf }, 'metrics', 6),
        ], 2);
        const stages = (st.values || []).map(v => {
          const b = (v.breakdowns || []).find(x => x.dimension === 'FromStage') || {};
          const pts = v.dataPoints || [];
          return { stage: b.displayValue || b.value || '?', key: b.value, users: pts.length ? Math.round(Number(pts[pts.length - 1].value) || 0) : 0 };
        }).sort((a, b) => String(a.key).localeCompare(String(b.key), undefined, { numeric: true }));
        return { stages, total_users: tot.ok ? total(tot.value) : null, completion_users: done.ok ? total(done.value) : null };
      });
      note('journey', jr);
      journeys = { status: jr.value.stages.length ? 'live' : 'no_data', name: JOURNEY_NAME, message: jr.value.stages.length ? '' : 'FirstSession exists but has no players in this window yet.', ...jr.value, journeys_found: dv.value };
    }
  } catch (e) { journeys = { status: 'error', name: JOURNEY_NAME, message: 'Journeys check failed: ' + e.message }; }

  // 3) Daily engagement (4 requests, every 30 minutes; Roblox only reports full days).
  let engagement = [], qualifiedTotal = null;
  try {
    const r = await cached('engagement', 30 * 60000, false, async () => {
      const [dau, qual, sess, qAll] = await Promise.all([
        aq({ metric: 'DailyActiveUsers', granularity: 'OneDay', startTime: LAUNCH, endTime: end }, 'metrics', 6),
        aq({ metric: 'QualifiedUniqueUsersWithPlaySessions', granularity: 'OneDay', startTime: LAUNCH, endTime: end }, 'metrics', 6),
        aq({ metric: 'AverageSessionLengthMinutes', granularity: 'OneDay', startTime: LAUNCH, endTime: end }, 'metrics', 6),
        aq({ metric: 'QualifiedUniqueUsersWithPlaySessions', granularity: 'None', startTime: LAUNCH, endTime: end }, 'metrics', 6),
      ]);
      const D = seriesByDay(dau), Q = seriesByDay(qual), S = seriesByDay(sess);
      const days = [...new Set([...Object.keys(D), ...Object.keys(Q), ...Object.keys(S)])].sort();
      return { rows: days.map(d => ({ date: d, dau: D[d] ?? null, qualified: Q[d] ?? null, avg_session_min: S[d] == null ? null : Math.round(S[d] * 10) / 10 })), qualified_total: total(qAll) };
    });
    note('engagement', r); engagement = r.value.rows; qualifiedTotal = r.value.qualified_total;
  } catch (e) { errors.push('engagement: ' + e.message); }

  // 3b) Players tab daily rows + gross Robux spent (Roblox only reports full days; cached 30 min).
  // daily.csv is no longer filled in, so these come straight from the Analytics Query API.
  // New players = DailyActiveUsers broken down by IsNewUser ("New").
  // Retention uses the forward cohort metrics (cohort day = the day shown).
  // Robux spent = ItemMonetizationRevenue, which Roblox labels "Robux Spent (Realtime)": gross Robux players spent.
  let playersDaily = null, robuxSpent = null;
  const byBreakdownDay = (resp, dim, want) => {
    const out = {};
    for (const v of (resp && resp.values) || []) {
      const b = (v.breakdowns || []).find(x => x && x.dimension === dim);
      if (!b || String(b.value) !== want) continue;
      for (const p of v.dataPoints || []) out[String(p.time).slice(0, 10)] = p.value;
    }
    return out;
  };
  try {
    const r = await cached('players-daily', 30 * 60000, false, async () => {
      const [dau, nu, d1, d7, pt] = await Promise.all([
        aq({ metric: 'DailyActiveUsers', granularity: 'OneDay', startTime: LAUNCH, endTime: end }, 'metrics', 8),
        aq({ metric: 'DailyActiveUsers', granularity: 'OneDay', startTime: LAUNCH, endTime: end, breakdown: ['IsNewUser'] }, 'metrics', 8),
        aq({ metric: 'ForwardD1Retention', granularity: 'OneDay', startTime: LAUNCH, endTime: end }, 'metrics', 8),
        aq({ metric: 'ForwardD7Retention', granularity: 'OneDay', startTime: LAUNCH, endTime: end }, 'metrics', 8),
        aq({ metric: 'AveragePlayTimeMinutesPerDAU', granularity: 'OneDay', startTime: LAUNCH, endTime: end }, 'metrics', 8),
      ]);
      const D = seriesByDay(dau), N = byBreakdownDay(nu, 'IsNewUser', 'New'), R1 = seriesByDay(d1), R7 = seriesByDay(d7), P = seriesByDay(pt);
      const days = [...new Set([...Object.keys(D), ...Object.keys(N), ...Object.keys(R1), ...Object.keys(R7), ...Object.keys(P)])].sort();
      const r3 = v => v == null ? null : Math.round(v * 1000) / 1000;
      return days.map(d => ({ date: d, dau: D[d] ?? null, new_users: N[d] ?? null, d1_retention: r3(R1[d]), d7_retention: r3(R7[d]), avg_playtime_min: P[d] == null ? null : Math.round(P[d] * 10) / 10 }));
    });
    note('players_daily', r); playersDaily = r.value;
  } catch (e) { errors.push('players daily: ' + e.message); }
  try {
    const r = await cached('robux-spent', 30 * 60000, false, async () => {
      const [tot, day, pay] = await Promise.all([
        aq({ metric: 'ItemMonetizationRevenue', granularity: 'None', startTime: LAUNCH, endTime: end }, 'metrics', 8),
        aq({ metric: 'ItemMonetizationRevenue', granularity: 'OneDay', startTime: LAUNCH, endTime: end }, 'metrics', 8),
        aq({ metric: 'PayingUsers', granularity: 'None', startTime: LAUNCH, endTime: end }, 'metrics', 8),
      ]);
      const byDay = seriesByDay(day);
      return { total: total(tot) ?? 0, by_day: byDay, paying_users: total(pay), source: 'Roblox Analytics ItemMonetizationRevenue (Robux Spent, realtime)' };
    });
    note('robux_spent', r); robuxSpent = { ...r.value, stale: r.stale };
  } catch (e) { errors.push('robux spent: ' + e.message); }

  // 4) Custom events in the window (names every 30 min; counts per event every 3 min, low priority).
  let customEvents = [];
  try {
    const nm = await cached('event-names', 30 * 60000, false, async () => dimValues(await aq({ metric: 'CustomEventCount', dimensions: ['CustomEventName'], startTime: LAUNCH, endTime: end }, 'dimension-values', 8), 'CustomEventName'));
    note('event_names', nm);
    const ev = await cached('events|' + wkey, 3 * 60000, false, async () => {
      const filt = name => [{ dimension: 'CustomEventName', values: [name], operation: 'In' }];
      const counts = await pool(nm.value.map(name => () => aq({ metric: 'CustomEventCount', granularity: 'None', startTime: start, endTime: end, filter: filt(name) }, 'metrics', 8)), 3);
      const failed = counts.find(x => !x.ok);
      if (failed) throw new Error(failed.error);
      // Unique players per event only when the rate-limit budget has room.
      const roomy = Date.now() >= RL.resetAt || RL.remaining > 16;
      const users = roomy ? await pool(nm.value.map(name => () => aq({ metric: 'CustomEventCountUser', granularity: 'None', startTime: start, endTime: end, filter: filt(name) }, 'metrics', 12)), 3) : [];
      return nm.value.map((name, i) => ({
        event: name,
        count: counts[i].ok ? (total(counts[i].value) ?? 0) : null,
        players: users[i] && users[i].ok ? (total(users[i].value) ?? 0) : null,
        detail: '',
      })).filter(r => r.count == null || r.count > 0).sort((a, b) => (b.count || 0) - (a.count || 0));
    });
    note('custom_events', ev); customEvents = ev.value;
  } catch (e) { errors.push('custom events: ' + e.message); }

  // Sponsored ads run last and only when the 30/min budget still has room.
  // A miss serves the Dec 18 snapshot and does not add an error for the rest of the page.
  let creative;
  try {
    const creativeForce = !!force && (Date.now() >= RL.resetAt || RL.remaining > 12);
    creative = await collectCreative(end, creativeForce);
    freshness.creative = { age_s: creative.age_s || 0, stale: !!creative.stale, source: creative.source };
  } catch (e) {
    creative = snapshotCreative('Live Sponsored Ads metrics did not answer, so this is the Dec 18, 2:00 AM PT snapshot.');
  }

  return {
    status: funnel ? 'live' : 'error',
    message: funnel ? '' : 'Roblox Analytics did not answer: ' + (errors[0] || 'unknown error'),
    as_of_utc: end,
    window_start_utc: start,
    onboarding, onboarding_device: onboardingDevice, engagement,
    players_daily: playersDaily,
    robux_spent: robuxSpent,
    creative,
    qualified_total: qualifiedTotal,
    qualified_target: QUALIFIED_TARGET,
    custom_events: customEvents,
    journeys,
    freshness,
    rate_limit: { remaining: RL.remaining, resets_in_s: Math.max(0, Math.round((RL.resetAt - Date.now()) / 1000)) },
    errors,
  };
}

// ---------- Public Roblox ----------
async function getJson(url) { const r = await fetchWithTimeout(url, { headers: { 'user-agent': UA, accept: 'application/json' } }); if (!r.ok) throw new Error(url.split('/')[2] + ' HTTP ' + r.status); return r.json(); }
async function robloxLive() {
  const [g, v, f] = await Promise.all([
    getJson('https://games.roblox.com/v1/games?universeIds=' + UNIVERSE_ID),
    getJson('https://games.roblox.com/v1/games/votes?universeIds=' + UNIVERSE_ID),
    getJson('https://games.roblox.com/v1/games/' + UNIVERSE_ID + '/favorites/count'),
  ]);
  const row = (g.data || [])[0];
  if (!row || row.rootPlaceId !== PLACE_ID || row.id !== UNIVERSE_ID) throw new Error('Roblox payload is not place ' + PLACE_ID);
  const vote = (v.data || [])[0] || {};
  const up = Number(vote.upVotes || 0), down = Number(vote.downVotes || 0);
  return { utc: iso(Date.now()), name: row.name, playing: Number(row.playing || 0), visits: Number(row.visits || 0), favorites: Number(f.favoritesCount || 0), upVotes: up, downVotes: down, likePct: up + down ? Math.floor(100 * up / (up + down)) : null, updated: row.updated };
}

// ---------- YouTube (public channel RSS) ----------
async function youtube() {
  const r = await fetchWithTimeout('https://www.youtube.com/feeds/videos.xml?channel_id=' + CHANNEL_ID, { headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error('YouTube RSS HTTP ' + r.status);
  const xml = await r.text();
  const read = iso(Date.now());
  const unesc = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const videos = xml.split('<entry>').slice(1).map(e => {
    const m = re => (e.match(re) || [])[1];
    const id = m(/<yt:videoId>([^<]+)</);
    return {
      utc: read, video_id: id, title: unesc(m(/<title>([^<]*)</) || ''), audience: YT_AUDIENCE[id] || '',
      views: Number(m(/<media:statistics views="(\d+)"/) || 0), likes: m(/<media:starRating count="(\d+)"/) == null ? null : Number(m(/<media:starRating count="(\d+)"/)),
      published_utc: m(/<published>([^<]+)</) ? iso(m(/<published>([^<]+)</)) : '',
    };
  }).filter(v => v.video_id);
  return { status: 'live', source: 'channel RSS', read_utc: read, channel: '@MegaCookedGames', channel_id: CHANNEL_ID, total_views: videos.reduce((s, v) => s + v.views, 0), total_likes: videos.reduce((s, v) => s + (v.likes || 0), 0), videos };
}

// ---------- Repo CSV history (ads, cash, money, snapshots) ----------
async function repoCsv() {
  const out = {};
  await Promise.all(CSV_FILES.map(async name => {
    try { const r = await fetchWithTimeout(REPO_RAW + name + '.csv', { headers: { 'user-agent': UA } }); out[name] = r.ok ? await r.text() : ''; } catch { out[name] = ''; }
  }));
  return out;
}

async function build(since, until, force, isNow) {
  const settle = p => p.then(v => ({ ok: true, v }), e => ({ ok: false, e: e.message || String(e) }));
  const [an, rl, yt, csv] = await Promise.all([settle(collectAnalytics(since, until, force, isNow)), settle(robloxLive()), settle(youtube()), settle(repoCsv())]);
  return {
    ok: true,
    generated_utc: iso(Date.now()),
    universe_id: UNIVERSE_ID, place_id: PLACE_ID,
    window: { since: since ? iso(since) : null, until: iso(until) },
    granularity: {
      onboarding_funnel: 'any start time (minute precision), cumulative over the window',
      device_split: 'any start time (minute precision), cumulative over the window',
      custom_events: 'any start time (minute precision); OneHour buckets also available',
      journeys: 'any start time (minute precision), cumulative over the window',
      dau_qualified_session: 'daily only (Roblox reports full days; the current day appears after Roblox closes it)',
      rate_limit: 'Roblox analytics allows about 30 requests per minute per key; funnel and device split re-query on every refresh, Journeys every 5 min, custom events every 3 min, daily metrics every 30 min, sponsored ad creatives about every 8 min',
      sponsored_ads: 'all-time totals by ad; a rate limit serves the Dec 18, 2:00 AM PT snapshot and does not fail the rest of this response',
      roblox_live: 'live at request time',
      youtube: 'public channel RSS counts at request time',
    },
    roblox_live: rl.ok ? rl.v : { error: rl.e },
    analytics: an.ok ? an.v : { status: 'error', message: an.e },
    youtube: yt.ok ? yt.v : { status: 'error', message: yt.e },
    csv: csv.ok ? csv.v : {},
  };
}

export default async function handler(req, res) {
  const origin = String(req.headers.origin || '');
  if (/^https:\/\/britcruise9\.github\.io$/.test(origin) || /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin)) {
    res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'Origin');
  }
  if (req.method === 'OPTIONS') { res.setHeader('access-control-allow-methods', 'GET, OPTIONS'); res.status(204).end(); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.status(405).json({ error: 'GET only' }); return; }
  const q = req.query || {};
  const since = parseTime(q.since), untilIn = parseTime(q.until);
  if (since === undefined || untilIn === undefined) { res.status(400).json({ error: 'since and until must be ISO timestamps' }); return; }
  const now = new Date();
  // Round to the minute so nearby requests share a cache entry.
  const floorMin = d => new Date(Math.floor(+d / 60000) * 60000);
  const s = since ? floorMin(since) : null;
  const u = untilIn && +untilIn < +now ? floorMin(untilIn) : null;
  if (s && +s < Date.parse(LAUNCH)) { /* earlier than launch behaves like all time */ }
  const key = (s ? iso(s) : 'all') + '|' + (u ? iso(u) : 'now');
  const refresh = q.refresh === '1' || q.refresh === 'true';
  const hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < TTL_MS) {
    res.setHeader('cache-control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=60');
    res.status(200).json({ ...hit.body, cache: { hit: true, age_s: Math.round((Date.now() - hit.at) / 1000), ttl_s: 300 } });
    return;
  }
  const body = await build(s && +s >= Date.parse(LAUNCH) ? s : null, u || now, refresh, !u);
  const degraded = !!(body.analytics && body.analytics.errors && body.analytics.errors.length) || !!(body.roblox_live && body.roblox_live.error);
  if (!degraded) { cache.set(key, { at: Date.now(), body }); if (cache.size > 50) cache.delete(cache.keys().next().value); }
  res.setHeader('cache-control', refresh || degraded ? 'no-store' : 'public, max-age=0, s-maxage=300, stale-while-revalidate=60');
  res.status(200).json({ ...body, cache: { hit: false, age_s: 0, ttl_s: 300, refreshed: refresh } });
}

export function resetDashboardForTests() {
  cache.clear();
  comp.clear();
  RL.remaining = 30;
  RL.resetAt = 0;
}
