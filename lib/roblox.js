export const ANNOUNCE_TOPIC = 'MegaCookedGlobalAnnounce';
export const DEFAULT_UNIVERSE_ID = '10787409390';

export function announceRequest(value, now = new Date()) {
  const sentAt = now.toISOString();
  const payload = { text: value.text, sender: value.sender, sentAt };
  const message = JSON.stringify(payload);
  if (message.length > 1024) {
    const error = new Error('Announcement is too large for Roblox');
    error.status = 400;
    throw error;
  }
  const universeId = (process.env.ROBLOX_UNIVERSE_ID || DEFAULT_UNIVERSE_ID).trim() || DEFAULT_UNIVERSE_ID;
  if (!/^\d+$/.test(universeId)) {
    const error = new Error('ROBLOX_UNIVERSE_ID is invalid');
    error.status = 500;
    throw error;
  }
  return {
    url: `https://apis.roblox.com/cloud/v2/universes/${universeId}:publishMessage`,
    body: { topic: ANNOUNCE_TOPIC, message },
    payload,
  };
}

export async function publishAnnouncement(value, now = new Date()) {
  const key = typeof process.env.ROBLOX_MESSAGING_API_KEY === 'string'
    ? process.env.ROBLOX_MESSAGING_API_KEY.trim()
    : '';
  if (!key) {
    const error = new Error('Roblox MessagingService is not configured');
    error.status = 503;
    throw error;
  }
  const request = announceRequest(value, now);
  let response;
  try {
    response = await fetch(request.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
      },
      body: JSON.stringify(request.body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    if (err && (err.status === 400 || err.status === 500)) throw err;
    const error = new Error('Could not reach Roblox');
    error.status = 502;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(`Roblox rejected the announcement (${response.status})`);
    error.status = 502;
    throw error;
  }
  return request.payload;
}
