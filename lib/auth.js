import { timingSafeEqual } from 'node:crypto';
import { firstHeader } from './http.js';

export function secret(name) {
  const value = process.env[name];
  if (typeof value !== 'string') return '';
  return value.trim();
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

export function presentedPassword(req) {
  const authorization = firstHeader(req, 'authorization').trim();
  if (/^Bearer\b/i.test(authorization)) {
    const match = /^Bearer\s+(\S.*?)\s*$/i.exec(authorization);
    return match ? match[1].trim() : '';
  }
  return firstHeader(req, 'x-dashboard-password').trim();
}

export function requireDashboardAuth(req) {
  const expected = secret('DASHBOARD_CHAT_PASSWORD');
  if (!expected) return { ok: false, status: 503, error: 'Chat password is not configured' };
  const presented = presentedPassword(req);
  if (!presented || !safeEqual(presented, expected)) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
  return { ok: true };
}

export function requireIngestAuth(req) {
  const expected = secret('ROBLOX_CHAT_INGEST_SECRET');
  if (!expected) return { ok: false, status: 503, error: 'Chat ingest is not configured' };
  const presented = firstHeader(req, 'x-ingest-secret').trim();
  if (!presented || !safeEqual(presented, expected)) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
  return { ok: true };
}
