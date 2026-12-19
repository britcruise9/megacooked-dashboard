import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import handler, { resetDashboardForTests } from '../api/dashboard.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY = 'roblox-analytics-test-key';
const ADS = [
  ['762e1592-c948-4082-b727-ed52ee848465', 70572, 749, 45.86],
  ['18b013c8-60d5-4fa6-bf7d-98cd67c9d177', 26321, 169, 13.64],
  ['e3692a97-20b8-4b89-afe7-e1b427ad9d9c', 24318, 316, 26.69],
  ['50743a68-22fd-46e1-96ac-132dae183561', 8191, 108, 6.56],
  ['9ab7ad3c-2247-4824-b42f-cb987243a29e', 5087, 59, 4.61],
  ['47fbcab0-3447-4544-a320-7638ec48227f', 4753, 57, 4.48],
];

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
}

function http(status, body, headers = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => lower[String(name).toLowerCase()] ?? null },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

function installFetch(mode, seen) {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (u.includes('analytics-query-api')) {
      seen.push(body || { method: opts.method, url: u });
      const metric = body && body.metric;
      if (mode === 'rate-limit' || (mode === 'creative-limit' && /^(SponsoredAds|Thumbnail)/.test(metric || ''))) {
        return http(429, { error: { message: 'Too many requests' } }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '30' });
      }
      const liveish = mode === 'live' || mode === 'ads-api' || mode === 'thumb-fail';
      if (liveish && metric === 'SponsoredAdsImpressions') return http(200, metricBody('AdId', ADS.map(([id, n]) => [id, n])));
      if (liveish && metric === 'SponsoredAdsClicks') return http(200, metricBody('AdId', ADS.map(([id, , n]) => [id, n])));
      if (liveish && metric === 'SponsoredAdsSpendUsd') return http(200, metricBody('AdId', ADS.map(([id, , , n]) => [id, n])));
      if (liveish && metric === 'ThumbnailImpressions') return http(200, metricBody('ThumbnailAsset', [['140267586994809', 7]]));
      if (liveish && metric === 'ThumbnailQualifiedPlays') return http(200, metricBody('ThumbnailAsset', [['140267586994809', 3]]));
      if (liveish && metric === 'ThumbnailWinningSegments') return http(200, segmentBody('ThumbnailAsset', [['140267586994809', ['TopEngagement', 'HighCTR']]]));
      return http(200, { response: { values: [] } });
    }
    if (u.includes('/v1/games?universeIds=')) {
      return http(200, { data: [{ id: 10787409390, rootPlaceId: 122103790150905, name: 'Climb Mountain For Eggs', playing: 12, visits: 3400, updated: '2026-12-18T10:00:00Z' }] });
    }
    if (u.includes('/votes')) return http(200, { data: [{ upVotes: 10, downVotes: 1 }] });
    if (u.includes('/favorites/count')) return http(200, { favoritesCount: 4 });
    if (u.includes('youtube.com/feeds')) return http(200, '<feed></feed>');
    if (u.includes('raw.githubusercontent.com')) return http(200, '');
    if (mode === 'thumb-fail' && (u.includes('thumbnails.roblox.com') || u.includes('/media'))) {
      throw new Error('thumbnail timeout');
    }
    if (u.includes('/v1/games/icons')) {
      return http(200, { data: [{ targetId: 10787409390, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/icon/512/512/Image/Png/noFilter' }] });
    }
    if (u.includes('/v2/games/10787409390/media')) {
      return http(200, { data: [
        { assetTypeId: 86, assetType: 'GamePreviewVideo', imageId: 78298092428953 },
        { assetTypeId: 1, assetType: 'Image', imageId: 78298092428953 },
        { assetTypeId: 1, assetType: 'Image', imageId: 74462888289177 },
        { assetTypeId: 1, assetType: 'Image', imageId: 125877254766290 },
        { assetTypeId: 1, assetType: 'Image', imageId: 92672214061521 },
        { assetTypeId: 1, assetType: 'Image', imageId: 105493150742020 },
      ] });
    }
    if (u.includes('/v1/games/multiget/thumbnails')) {
      return http(200, { data: [{ universeId: 10787409390, thumbnails: [
        { targetId: 78298092428953, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/store1/768/432/Image/Png/noFilter' },
        { targetId: 74462888289177, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/store2/768/432/Image/Png/noFilter' },
        { targetId: 125877254766290, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/store3/768/432/Image/Png/noFilter' },
        { targetId: 92672214061521, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/store4/768/432/Image/Png/noFilter' },
        { targetId: 105493150742020, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/store5/768/432/Image/Png/noFilter' },
      ] }] });
    }
    if (u.includes('/v1/assets')) {
      return http(200, { data: [{ targetId: 140267586994809, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/ab/768/432/Image/Png/noFilter' }] });
    }
    if (u.includes('/ads-management/v1/')) {
      if (mode === 'ads-api') {
        if (u.includes('/campaigns?') || u.endsWith('/campaigns')) return http(200, { campaigns: [{ id: 'camp-1', name: 'CMFE Kids Select unlock Dec 15' }] });
        if (u.includes('/campaigns/camp-1/ads')) return http(200, { ads: [{ id: ADS[0][0], creativeAssetId: '111' }] });
        if (u.includes('/creatives')) return http(200, { creatives: [{ assetId: '111', assetName: 'Winner still' }] });
      }
      return http(403, { error: { message: 'missing ad.campaign:read' } });
    }
    return http(404, {});
  };
}

function metricBody(dimension, rows) {
  return {
    response: {
      values: rows.map(([value, n]) => ({
        breakdowns: [{ dimension, value: String(value), displayValue: String(value) }],
        dataPoints: [{ time: '2026-12-18T10:00:00Z', value: n }],
      })),
    },
  };
}

function segmentBody(dimension, rows) {
  return {
    response: {
      values: rows.map(([value, segs]) => ({
        breakdowns: [{ dimension, value: String(value), displayValue: String(value) }],
        dataPoints: [{ time: '2026-12-18T10:00:00Z', value: 0, stringValues: segs }],
      })),
    },
  };
}

async function getDashboard(query = {}) {
  const req = { method: 'GET', headers: {}, query };
  const res = mockRes();
  await handler(req, res);
  return res;
}

test('sponsored ads breakdown is live, cached, and rate-limit safe', async () => {
  const prevKey = process.env.ROBLOX_ANALYTICS_KEY;
  const prevFetch = globalThis.fetch;
  try {
    process.env.ROBLOX_ANALYTICS_KEY = KEY;
    resetDashboardForTests();
    const liveSeen = [];
    installFetch('live', liveSeen);
    const live = await getDashboard({ since: '2026-12-18T01:19:00Z' });
    assert.equal(live.statusCode, 200);
    assert.equal(JSON.stringify(live.body).includes(KEY), false);
    assert.equal(live.body.roblox_live.playing, 12);
    assert.equal(live.body.analytics.status, 'live');
    const creative = live.body.analytics.creative;
    assert.equal(creative.status, 'live');
    assert.equal(creative.ads.length, 6);
    assert.deepEqual(creative.ads.map((row) => row.impressions), [70572, 26321, 24318, 8191, 5087, 4753]);
    assert.equal(creative.ads[0].ad_id, ADS[0][0]);
    assert.equal(creative.ads[0].clicks, 749);
    assert.equal(creative.ads[0].spend_usd, 45.86);
    assert.equal(creative.ads[2].clicks, 316);
    assert.equal(creative.thumbnails.length, 1);
    assert.equal(creative.thumbnails[0].asset_id, '140267586994809');
    assert.equal(creative.thumbnails[0].impressions, 7);
    assert.equal(creative.thumbnails[0].qualified_plays, 3);
    assert.deepEqual(creative.thumbnails[0].winning_segments, ['TopEngagement', 'HighCTR']);
    assert.equal(creative.thumbnails[0].label, 'Personalized Thumbnail');
    assert.match(creative.thumbnails[0].image_url, /tr\.rbxcdn\.com\/ab/);
    assert.equal(live.body.visuals.icon.image_url.includes('tr.rbxcdn.com/icon'), true);
    assert.equal(live.body.visuals.store_thumbnails.length, 5);
    assert.deepEqual(live.body.visuals.store_thumbnails.map((row) => row.image_id), [
      '78298092428953', '74462888289177', '125877254766290', '92672214061521', '105493150742020',
    ]);
    assert.equal(live.body.visuals.store_thumbnails[0].order, 1);
    assert.equal(creative.ads[0].mapped, false);
    assert.match(creative.ads[0].note, /ad\.campaign:read/);
    const creativePosts = liveSeen.filter((body) => body && /^(SponsoredAds|Thumbnail)/.test(body.metric || ''));
    assert.deepEqual(creativePosts.map((body) => body.metric), [
      'SponsoredAdsImpressions', 'SponsoredAdsClicks', 'SponsoredAdsSpendUsd', 'ThumbnailImpressions',
      'ThumbnailQualifiedPlays', 'ThumbnailWinningSegments',
    ]);
    for (const body of creativePosts) {
      assert.equal(body.granularity, 'None');
      assert.deepEqual(body.breakdown, [/^Thumbnail/.test(body.metric) ? 'ThumbnailAsset' : 'AdId']);
    }
    assert.equal(live.body.analytics.onboarding.length, 0);

    resetDashboardForTests();
    const limited = [];
    installFetch('creative-limit', limited);
    const cold = await getDashboard({ since: '2026-12-17T18:38:00Z', refresh: '1' });
    assert.equal(cold.statusCode, 200);
    assert.equal(cold.body.roblox_live.playing, 12);
    assert.equal(cold.body.analytics.creative.status, 'fallback');
    assert.equal(cold.body.analytics.creative.as_of_label, 'Dec 18, 2:00 AM PT');
    assert.equal(cold.body.analytics.creative.ads.length, 6);
    assert.equal(cold.body.analytics.creative.ads.reduce((sum, row) => sum + row.impressions, 0), 139242);
    assert.equal(cold.body.analytics.creative.ads.reduce((sum, row) => sum + row.clicks, 0), 1458);
    assert.equal(Math.round(cold.body.analytics.creative.ads.reduce((sum, row) => sum + row.spend_usd, 0) * 100), 10184);
    assert.match(cold.body.analytics.creative.message, /Dec 18, 2:00 AM PT/);
    assert.equal(JSON.stringify(cold.body).includes(KEY), false);
    const limitedPosts = limited.filter((body) => body && /^(SponsoredAds|Thumbnail)/.test(body.metric || ''));
    assert.equal(limitedPosts.length, 6);

    resetDashboardForTests();
    const allLimited = [];
    installFetch('rate-limit', allLimited);
    const broken = await getDashboard({ refresh: '1' });
    assert.equal(broken.statusCode, 200);
    assert.equal(broken.body.ok, true);
    assert.equal(broken.body.roblox_live.visits, 3400);
    assert.equal(broken.body.analytics.creative.status, 'fallback');
    assert.equal(broken.body.analytics.creative.ads[5].ad_id, ADS[5][0]);
    assert.equal(broken.body.analytics.creative.ads[5].spend_usd, 4.48);
    assert.ok(broken.body.csv);
    assert.equal(JSON.stringify(broken.body).includes(KEY), false);

    delete process.env.ROBLOX_ANALYTICS_KEY;
    resetDashboardForTests();
    installFetch('live', []);
    const missing = await getDashboard();
    assert.equal(missing.statusCode, 200);
    assert.equal(missing.body.analytics.status, 'missing_key');
    assert.equal(missing.body.analytics.creative.status, 'missing_key');
    assert.deepEqual(missing.body.analytics.creative.ads, []);
    assert.equal(missing.body.roblox_live.playing, 12);
  } finally {
    if (prevKey == null) delete process.env.ROBLOX_ANALYTICS_KEY;
    else process.env.ROBLOX_ANALYTICS_KEY = prevKey;
    globalThis.fetch = prevFetch;
    resetDashboardForTests();
  }
});

test('creative source keeps the ad label map and the static snapshot', () => {
  const src = fs.readFileSync(path.join(root, 'api/dashboard.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(src, /const AD_CREATIVES = \{/);
  assert.match(src, /const AD_LABEL_MAP = /);
  for (const [id, impressions, clicks, spend] of ADS) {
    assert.match(src, new RegExp(id));
    assert.match(src, new RegExp(String(impressions)));
    assert.match(src, new RegExp(String(clicks)));
    assert.match(src, new RegExp(spend.toFixed(2)));
  }
  assert.match(src, /SponsoredAdsImpressions/);
  assert.match(src, /SponsoredAdsClicks/);
  assert.match(src, /SponsoredAdsSpendUsd/);
  assert.match(src, /ThumbnailImpressions/);
  assert.match(src, /ThumbnailQualifiedPlays/);
  assert.match(src, /ThumbnailWinningSegments/);
  assert.match(src, /thumbnails\.roblox\.com\/v1\/games\/icons/);
  assert.match(src, /games\.roblox\.com\/v2\/games\/.*\/media/);
  assert.match(src, /multiget\/thumbnails/);
  assert.match(src, /ad\.campaign:read/);
  assert.match(src, /CREATIVE_TTL_MS = 8 \* 60 \* 1000/);
  assert.doesNotMatch(html, /id="funnel"/);
  assert.match(html, /<section id="money"/);
  assert.match(html, /id="win-slider"/);
  assert.match(html, /Since tutorial/);
  assert.match(html, /Store &amp; Icon Visuals/);
  assert.match(html, /6 Active Ads/);
  assert.match(html, /CMFE Kids Select unlock Dec 15/);
  assert.match(html, /WINNER/);
  assert.match(html, /Map via Ads Manager or add ad\.campaign:read/);
  assert.match(html, /id="store-visuals"/);
  assert.match(html, /id="ab-preview"/);
});

test('thumbnail fetch failures do not break /api/dashboard', async () => {
  const prevKey = process.env.ROBLOX_ANALYTICS_KEY;
  const prevFetch = globalThis.fetch;
  try {
    process.env.ROBLOX_ANALYTICS_KEY = KEY;
    resetDashboardForTests();
    installFetch('thumb-fail', []);
    const res = await getDashboard({ refresh: '1' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.roblox_live.playing, 12);
    assert.equal(res.body.analytics.creative.status, 'live');
    assert.equal(res.body.visuals.status, 'unavailable');
    assert.equal(res.body.visuals.store_thumbnails.length, 0);
    assert.equal(JSON.stringify(res.body).includes(KEY), false);
  } finally {
    if (prevKey == null) delete process.env.ROBLOX_ANALYTICS_KEY;
    else process.env.ROBLOX_ANALYTICS_KEY = prevKey;
    globalThis.fetch = prevFetch;
    resetDashboardForTests();
  }
});

test('ads API mapping fills creative thumbnails when ad.campaign:read is granted', async () => {
  const prevKey = process.env.ROBLOX_ANALYTICS_KEY;
  const prevFetch = globalThis.fetch;
  try {
    process.env.ROBLOX_ANALYTICS_KEY = KEY;
    resetDashboardForTests();
    const seen = [];
    const prev = globalThis.fetch;
    installFetch('ads-api', seen);
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('/v1/assets') && u.includes('111')) {
        return http(200, { data: [{ targetId: 111, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/ad-winner/768/432/Image/Png/noFilter' }] });
      }
      return inner(url, opts);
    };
    const res = await getDashboard({ refresh: '1' });
    assert.equal(res.statusCode, 200);
    const ad = res.body.analytics.creative.ads.find((row) => row.ad_id === ADS[0][0]);
    assert.equal(ad.mapped, true);
    assert.equal(ad.assetId, '111');
    assert.equal(ad.name, 'Winner still');
    assert.match(ad.imageUrl, /ad-winner/);
    assert.equal(res.body.analytics.creative.ads_api, 'live');
    globalThis.fetch = prev;
  } finally {
    if (prevKey == null) delete process.env.ROBLOX_ANALYTICS_KEY;
    else process.env.ROBLOX_ANALYTICS_KEY = prevKey;
    globalThis.fetch = prevFetch;
    resetDashboardForTests();
  }
});
