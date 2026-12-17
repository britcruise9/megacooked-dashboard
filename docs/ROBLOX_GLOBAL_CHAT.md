# Global Chat

Climb Mountain For Eggs is a kids game, and the dashboard on GitHub Pages is public. Reading player chat and sending announcements both go through this Vercel API. The browser never holds the Roblox key or the ingest secret. A wrong password gets nothing back.

- Universe ID: `10787409390`
- Place ID: `122103790150905`
- Announcement topic: `MegaCookedGlobalAnnounce`

The dashboard tab is Global Chat in `index.html`. The API is the `api/` directory.

## Environment variables

Set these on the Vercel project (Production and Preview). Do not commit them, and do not put them in the Roblox client.

| Name | Required | Purpose |
| --- | --- | --- |
| `DASHBOARD_CHAT_PASSWORD` | Yes, for the dashboard | Password for `GET /api/chat` and `POST /api/announce`. |
| `ROBLOX_MESSAGING_API_KEY` | Yes, to send announcements | Open Cloud key sent as `x-api-key`. |
| `ROBLOX_CHAT_INGEST_SECRET` | Yes, to store player chat | Shared secret the game sends as `x-ingest-secret`. |
| `ROBLOX_UNIVERSE_ID` | No | Universe to publish to. Defaults to `10787409390`. |
| `KV_REST_API_URL` and `KV_REST_API_TOKEN` | One store | Vercel KV / Marketplace Redis REST. |
| `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` | One store | Upstash Redis REST, used when the KV pair is not set. |

Generate the password and the ingest secret yourself (`openssl rand -hex 32` is fine). They must be different. Leading and trailing whitespace is ignored.

If both KV vars are set, those are used. If only one var of a pair is set, history stays in memory and the status flag `storageMisconfigured` is true. If no store is configured, the API still runs and `persistent` is `false`: a serverless instance can forget the history at any time. The Global Chat tab says so.

Redis key: `megacooked:chat` (a sorted set). The newest 200 messages are kept, and anything older than 24 hours is removed.

### Open Cloud key

Create the key in the [Creator Dashboard](https://create.roblox.com/dashboard/credentials). Give it access to **messaging-service**, restrict it to universe `10787409390`, and add the operation **universe-messaging-service:publish**. Put that key in `ROBLOX_MESSAGING_API_KEY`.

### Vercel

Import this repo as a Vercel project (no build command). Add the env vars, attach KV or Upstash so the REST URL and token are injected, and deploy. Copy the deployment origin, for example `https://megacooked-dashboard.vercel.app`.

## Dashboard

`CHAT_API_BASE` at the top of `chat-ui.js` is the Vercel origin, with no path and no trailing slash. Until that constant is set, the unlock form asks for the origin and saves it in `localStorage` under `megacooked.chatApiBase`. On `localhost`, `127.0.0.1`, and `*.vercel.app`, an empty constant uses the page's own origin.

The password is kept in `sessionStorage` (`megacooked.chatToken`) for this tab only. Lock clears it. The page does not request chat while it is locked.

Browser calls are allowed from:

- `https://britcruise9.github.io`
- `http://localhost` and `https://localhost` (any port)
- `http://127.0.0.1` and `https://127.0.0.1` (any port)

Other websites cannot read the responses.

## `POST /api/announce`

Sends one announcement to every live server that is subscribed to the topic, then stores it so the dashboard feed shows it.

Headers:

- `Authorization: Bearer <DASHBOARD_CHAT_PASSWORD>`
- or `x-dashboard-password: <DASHBOARD_CHAT_PASSWORD>`
- `Content-Type: application/json`

Body:

```json
{ "message": "Double coins for 10 minutes", "sender": "Mega Cooked" }
```

`message` is required, trimmed, and at most 200 characters. `sender` is optional, at most 40 characters, and defaults to `Mega Cooked`.

The API calls:

```http
POST https://apis.roblox.com/cloud/v2/universes/10787409390:publishMessage
x-api-key: <ROBLOX_MESSAGING_API_KEY>
Content-Type: application/json
```

```json
{
  "topic": "MegaCookedGlobalAnnounce",
  "message": "{\"text\":\"Double coins for 10 minutes\",\"sender\":\"Mega Cooked\",\"sentAt\":\"2026-12-17T03:00:00.000Z\"}"
}
```

`message` is a string of JSON, not an object. Roblox allows 1,024 characters. `sentAt` is the server clock in UTC.

Success:

```json
{ "ok": true, "stored": true, "item": { "kind": "announce", "text": "Double coins for 10 minutes", "sender": "Mega Cooked", "timestamp": 1765933200000 }, "status": { "persistent": true, "storageConfigured": true, "storageMisconfigured": false, "messagingConfigured": true } }
```

If Roblox accepts the message and the history store fails, the response is still `ok: true` with `stored: false`, so the dashboard does not send it again.

| Status | Meaning |
| --- | --- |
| 400 | Message or sender is missing or too long, or the JSON is invalid. |
| 401 | Password missing or wrong. |
| 405 | Not POST. |
| 502 | Roblox refused the publish, or it could not be reached. |
| 503 | `DASHBOARD_CHAT_PASSWORD` or `ROBLOX_MESSAGING_API_KEY` is not set. |

## `GET /api/chat`

Headers: same password as announce.

Query:

- `limit` — default 100, maximum 200. The newest matching rows are returned, oldest first.
- `since` — optional inclusive lower bound, as milliseconds, unix seconds, or an ISO time.

```json
{
  "ok": true,
  "items": [
    {
      "id": "…",
      "kind": "chat",
      "text": "hi",
      "sender": "",
      "username": "PlayerName",
      "displayName": "Player",
      "userId": "123",
      "serverId": "abc",
      "timestamp": 1765933200000
    }
  ],
  "status": {
    "persistent": false,
    "storageConfigured": false,
    "storageMisconfigured": false,
    "messagingConfigured": true
  }
}
```

`kind` is `chat` or `announce`. `persistent: false` means the history is only in that instance's memory.

| Status | Meaning |
| --- | --- |
| 400 | `since` is not a time. |
| 401 | Password missing or wrong. |
| 503 | Password is not configured, or the Redis store failed. |

## `POST /api/chat-ingest`

Game servers post player chat here. This route does not accept the dashboard password.

Header: `x-ingest-secret: <ROBLOX_CHAT_INGEST_SECRET>`

Body:

```json
{
  "serverId": "game.JobId",
  "messages": [
    {
      "userId": 123,
      "username": "PlayerName",
      "displayName": "Player",
      "text": "hello",
      "timestamp": 1765933200000
    }
  ]
}
```

Up to 50 messages per request. Text is trimmed and cut at 200 characters. Usernames keep letters, numbers, and `_` (20 characters). Display names are cut at 40 characters. Control characters are removed. Timestamps more than 24 hours old are dropped. Timestamps more than two minutes in the future are clamped to the server clock. A missing timestamp uses the server clock. The same player message posted twice is stored once.

```json
{ "ok": true, "accepted": 1, "dropped": 0 }
```

| Status | Meaning |
| --- | --- |
| 400 | `messages` is missing or is not a list, or the JSON is invalid. |
| 401 | Secret missing or wrong. |
| 503 | `ROBLOX_CHAT_INGEST_SECRET` is not set, or the Redis store failed. |

## Roblox: show announcements

Subscribe once, when the server starts, not once per player. `message.Data` is the JSON string from `message` above.

`MessagingService` does not need HTTP. Servers that are not running, or that have not subscribed, do not see the message. Roblox does not keep it for later.

```lua
local HttpService = game:GetService("HttpService")
local MessagingService = game:GetService("MessagingService")

local TOPIC = "MegaCookedGlobalAnnounce"

local function onAnnouncement(message)
	local ok, payload = pcall(function()
		return HttpService:JSONDecode(message.Data)
	end)
	if not ok or type(payload) ~= "table" or type(payload.text) ~= "string" then
		return
	end
	local sender = type(payload.sender) == "string" and payload.sender or "Mega Cooked"
	local text = sender .. ": " .. payload.text
	-- Show `text` to every player on this server.
	-- Climb Mountain For Eggs already does that inside one server from
	-- announce() in server/init.server.luau, which fires the Announce remote.
	-- Call that function here, or fire the same remote:
	-- Announce:FireAllClients(text)
end

task.spawn(function()
	local connected = false
	while not connected do
		connected = pcall(function()
			MessagingService:SubscribeAsync(TOPIC, onAnnouncement)
		end)
		if not connected then
			task.wait(5)
		end
	end
end)
```

Show the line as a system announcement. Do not send it back to `POST /api/chat-ingest`. The dashboard already stores the announcement. A system message has no `TextSource`, so the ingest script below ignores it.

## Roblox: send player chat

This script stays on the server. Never put `ROBLOX_CHAT_INGEST_SECRET` in a LocalScript or a replicated module.

In Game Settings → Security, turn on **Allow HTTP Requests**. Roblox can only call the public `https` URL, not localhost.

```lua
local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local TextChatService = game:GetService("TextChatService")

local INGEST_URL = "https://YOUR-DEPLOYMENT.vercel.app/api/chat-ingest"
local INGEST_SECRET = "YOUR_ROBLOX_CHAT_INGEST_SECRET"

local pending = {}

local function queueMessage(textChatMessage)
	local source = textChatMessage.TextSource
	if source == nil then
		return
	end
	local player = Players:GetPlayerByUserId(source.UserId)
	table.insert(pending, {
		userId = source.UserId,
		username = player and player.Name or source.Name,
		displayName = player and player.DisplayName or source.Name,
		text = textChatMessage.Text,
		timestamp = DateTime.now().UnixTimestampMillis,
	})
end

TextChatService.MessageReceived:Connect(queueMessage)

task.spawn(function()
	while true do
		task.wait(3)
		if #pending == 0 then
			continue
		end
		local batch = pending
		pending = {}
		local body = HttpService:JSONEncode({
			serverId = game.JobId,
			messages = batch,
		})
		local ok, response = pcall(function()
			return HttpService:RequestAsync({
				Url = INGEST_URL,
				Method = "POST",
				Headers = {
					["Content-Type"] = "application/json",
					["x-ingest-secret"] = INGEST_SECRET,
				},
				Body = body,
			})
		end)
		if not ok or response.Success ~= true then
			for _, message in ipairs(batch) do
				table.insert(pending, message)
			end
			while #pending > 50 do
				table.remove(pending, 1)
			end
		end
	end
end)
```

`game.JobId` is empty in Studio. Publish the place to test ingest. Studio also cannot reach a localhost API.

## Local checks

```bash
npm test
```

The tests use the in-memory store (`persistent: false`). They do not call Roblox or Redis.

To run the API on your machine, use `vercel dev` with the env vars in a local `.env` file that is not committed. `.env` is gitignored.
