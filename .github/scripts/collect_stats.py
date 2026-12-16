#!/usr/bin/env python3
"""Append public Roblox and YouTube snapshots for the growth dashboard.

Roblox place 122103790150905 is universe 10787409390 (Climb Mountain For Eggs).
The script refuses to write a row if the public payload's root place is different.
YouTube stats come from the public Shorts pages for the two channel videos.
A YouTube failure does not discard the Roblox row.
"""

import csv
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PLACE_ID = 122103790150905
UNIVERSE_ID = 10787409390
CHANNEL_ID = "UCK53fstypYS3nxujVQ9i6HQ"
VIDEOS = (
    ("rCAb7wUsU1Y", "not_kids"),
    ("7bLrqZJ1bqg", "kids"),
)
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def fetch(url, timeout=30):
    req = urllib.request.Request(
        url,
        headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.read()


def extract_json_after(html, marker):
    start = html.find(marker)
    if start < 0:
        raise ValueError("missing " + marker)
    start = html.find("{", start)
    if start < 0:
        raise ValueError("missing object for " + marker)
    depth = 0
    in_str = False
    esc = False
    for i in range(start, len(html)):
        ch = html[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return json.loads(html[start : i + 1])
    raise ValueError("unclosed object for " + marker)


def utc_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def append_csv(path, header, row):
    path.parent.mkdir(parents=True, exist_ok=True)
    new = not path.exists()
    with path.open("a", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        if new:
            writer.writerow(header)
        writer.writerow(row)


def trim_csv(path, keep):
    if not path.exists():
        return
    lines = path.read_text(encoding="utf-8").splitlines()
    if len(lines) <= keep + 1:
        if lines and not path.read_text(encoding="utf-8").endswith("\n"):
            path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return
    kept = [lines[0]] + lines[-keep:]
    path.write_text("\n".join(kept) + "\n", encoding="utf-8")


def collect_roblox(stamp):
    game = json.loads(fetch(f"https://games.roblox.com/v1/games?universeIds={UNIVERSE_ID}"))
    votes = json.loads(fetch(f"https://games.roblox.com/v1/games/votes?universeIds={UNIVERSE_ID}"))
    favs = json.loads(fetch(f"https://games.roblox.com/v1/games/{UNIVERSE_ID}/favorites/count"))
    row = (game.get("data") or [None])[0]
    if not row or row.get("rootPlaceId") != PLACE_ID or row.get("id") != UNIVERSE_ID:
        raise SystemExit("Roblox payload is not place 122103790150905")
    vote = (votes.get("data") or [{}])[0]
    playing = int(row.get("playing") or 0)
    visits = int(row.get("visits") or 0)
    favorites = int(favs.get("favoritesCount") or 0)
    up = int(vote.get("upVotes") or 0)
    down = int(vote.get("downVotes") or 0)
    like = str(100 * up // (up + down)) if up + down else ""
    path = ROOT / "data" / "players.csv"
    append_csv(
        path,
        ["utc", "playing", "visits", "favorites", "upVotes", "downVotes", "likePct"],
        [stamp, playing, visits, favorites, up, down, like],
    )
    trim_csv(path, 4320)
    print(f"roblox {stamp} playing={playing} visits={visits} favorites={favorites} up={up} down={down}")


def video_snapshot(video_id, audience):
    html = fetch(f"https://www.youtube.com/shorts/{video_id}").decode("utf-8", "replace")
    player = extract_json_after(html, "ytInitialPlayerResponse")
    micro = ((player.get("microformat") or {}).get("playerMicroformatRenderer")) or {}
    if micro.get("externalChannelId") != CHANNEL_ID:
        raise ValueError(f"{video_id} is not on channel {CHANNEL_ID}")
    if micro.get("externalVideoId") not in (None, video_id):
        raise ValueError(f"{video_id} payload id is {micro.get('externalVideoId')}")
    if "viewCount" not in micro:
        raise ValueError(f"{video_id} has no public view count")
    title = micro.get("title") or {}
    if isinstance(title, dict):
        title = title.get("simpleText") or ""
    published = micro.get("publishDate") or micro.get("uploadDate") or ""
    if published:
        published = datetime.fromisoformat(published).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    likes = "" if micro.get("likeCount") in (None, "") else int(micro["likeCount"])
    return {
        "video_id": video_id,
        "title": title,
        "audience": audience,
        "views": int(micro["viewCount"]),
        "likes": likes,
        "published_utc": published,
    }


def subscriber_count():
    """Return a public subscriber count, or blank when YouTube hides it.

    Counts are taken only from this channel's own page header. Other channels
    mentioned on watch pages are ignored.
    """
    html = fetch(f"https://www.youtube.com/channel/{CHANNEL_ID}/about").decode("utf-8", "replace")
    if "subscriber" not in html.lower():
        return ""
    try:
        data = extract_json_after(html, "ytInitialData")
    except (ValueError, json.JSONDecodeError):
        return ""
    found = []

    def walk(node, near_channel):
        if isinstance(node, dict):
            blob = json.dumps(node, ensure_ascii=False)
            here = near_channel or ("Mega Cooked Games" in blob and len(blob) < 800)
            text = node.get("simpleText") or node.get("content") or ""
            if isinstance(text, str) and "subscriber" in text.lower() and here:
                found.append(text)
            for value in node.values():
                walk(value, here)
        elif isinstance(node, list):
            for value in node:
                walk(value, near_channel)

    walk(data, False)
    for text in found:
        digits = "".join(ch for ch in text if ch.isdigit())
        if digits and "hidden" not in text.lower():
            return digits
    return ""


def collect_youtube(stamp):
    path = ROOT / "data" / "youtube.csv"
    subs = ""
    try:
        subs = subscriber_count()
    except Exception as exc:
        print(f"youtube subscribers unread: {exc}", file=sys.stderr)
    wrote = 0
    for video_id, audience in VIDEOS:
        try:
            snap = video_snapshot(video_id, audience)
        except Exception as exc:
            print(f"youtube {video_id} unread: {exc}", file=sys.stderr)
            continue
        append_csv(
            path,
            ["utc", "video_id", "title", "audience", "views", "likes", "subscribers", "published_utc"],
            [
                stamp,
                snap["video_id"],
                snap["title"],
                snap["audience"],
                snap["views"],
                snap["likes"],
                subs,
                snap["published_utc"],
            ],
        )
        wrote += 1
        print(
            f"youtube {stamp} {video_id} {snap['audience']} views={snap['views']} "
            f"likes={snap['likes'] if snap['likes'] != '' else 'hidden'} subs={subs or 'hidden'}"
        )
    trim_csv(path, 4320)
    if wrote == 0:
        print("youtube: no public video counts", file=sys.stderr)


def main():
    stamp = utc_now()
    collect_roblox(stamp)
    collect_youtube(stamp)


if __name__ == "__main__":
    main()
