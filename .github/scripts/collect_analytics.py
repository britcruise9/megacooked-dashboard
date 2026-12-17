#!/usr/bin/env python3
"""Write live Roblox Analytics data for the Mega Cooked dashboard.

Outputs (into the dashboard repo's data/ folder):
  onboarding.csv         step,name,players                      (same format the page already reads)
  onboarding_device.csv  device,step,name,players              (funnel split by device/OS)
  engagement.csv         date,dau,qualified,avg_session_min    (daily, latest reported days)
  analytics_meta.csv     key,value                             (as_of_utc, qualified_total, qualified_target, ...)

Needs env ROBLOX_ANALYTICS_KEY (read access to universe analytics). The key is never printed.
Usage: python3 collect_analytics.py <dashboard repo dir>
"""
import csv, json, os, sys, time, urllib.request, urllib.error
from datetime import datetime, timezone

KEY = os.environ.get("ROBLOX_ANALYTICS_KEY", "")
U = "10787409390"
BASE = f"https://apis.roblox.com/analytics-query-api/v1/universes/{U}"
START = "2026-12-14T00:00:00Z"
TARGET = 100
FN = [{"dimension": "FunnelName", "values": ["FUNNEL_TYPE_ONBOARDING"], "operation": "In"}]
DEVICES = [
    ("All devices", []),
    ("Computer", [("Platform", "Computer")]),
    ("Phone (Android)", [("Platform", "Phone"), ("OperatingSystem", "Android")]),
    ("Phone (iPhone)", [("Platform", "Phone"), ("OperatingSystem", "iOS")]),
    ("Tablet (Android)", [("Platform", "Tablet"), ("OperatingSystem", "Android")]),
    ("Tablet (iPad)", [("Platform", "Tablet"), ("OperatingSystem", "iOS")]),
    ("Console", [("Platform", "Console")]),
]

def req(method, url, body=None):
    r = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None, method=method,
                               headers={"x-api-key": KEY, "Content-Type": "application/json"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(r, timeout=60) as resp:
                return resp.status, json.loads(resp.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 3:
                time.sleep(20); continue
            return e.code, {}
    return 429, {}

def query(body):
    s, j = req("POST", BASE + "/metrics", body)
    n = 0
    while isinstance(j, dict) and j.get("done") is False and n < 40:
        n += 1; time.sleep(3)
        s, j = req("GET", "https://apis.roblox.com/" + j.get("path", "").lstrip("/"))
    if s != 200 or not isinstance(j, dict):
        raise RuntimeError(f"analytics query failed HTTP {s} for {body.get('metric')}")
    r = j.get("response", j)
    return r.get("values", [])

def steps(values):
    out = []
    for v in values:
        b = [x for x in v.get("breakdowns", []) if x["dimension"] == "FunnelStep"]
        if not b or not v.get("dataPoints"):
            continue
        name = b[0].get("displayValue") or b[0]["value"]
        if name == b[0]["value"]:
            name = {"6": "First shop open"}.get(name, name)
        out.append((int(b[0]["value"]), name, int(v["dataPoints"][-1].get("value") or 0)))
    return sorted(out)

def series(metric, gran, end):
    vals = query({"metric": metric, "granularity": gran, "startTime": START, "endTime": end})
    pts = {}
    for v in vals:
        for p in v.get("dataPoints", []):
            pts[p["time"][:10]] = p.get("value")
    return pts

def write(path, header, rows):
    tmp = path + ".tmp"
    with open(tmp, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n"); w.writerow(header); w.writerows(rows)
    os.replace(tmp, path)

def main():
    if not str(KEY).strip():
        print("ROBLOX_ANALYTICS_KEY is not set; skipping analytics collection.")
        return
    repo = sys.argv[1] if len(sys.argv) > 1 else "."
    data = os.path.join(repo, "data"); os.makedirs(data, exist_ok=True)
    now = datetime.now(timezone.utc).replace(microsecond=0)
    end = now.strftime("%Y-%m-%dT%H:%M:%SZ")

    dev_rows, all_steps = [], None
    for label, fl in DEVICES:
        flt = FN + [{"dimension": d, "values": [v], "operation": "In"} for d, v in fl]
        st = steps(query({"metric": "FunnelUserTotalCount", "granularity": "None", "startTime": START,
                          "endTime": end, "breakdown": ["FunnelStep"], "filter": flt}))
        time.sleep(2)
        if label == "All devices":
            all_steps = st
        for s, name, n in st:
            dev_rows.append((label, s, name, n))
    if not all_steps or all_steps[0][2] <= 0:
        raise SystemExit("onboarding funnel came back empty; leaving existing files untouched")
    write(os.path.join(data, "onboarding.csv"), ["step", "name", "players"], all_steps)
    write(os.path.join(data, "onboarding_device.csv"), ["device", "step", "name", "players"], dev_rows)

    dau = series("DailyActiveUsers", "OneDay", end); time.sleep(2)
    qual = series("QualifiedUniqueUsersWithPlaySessions", "OneDay", end); time.sleep(2)
    sess = series("AverageSessionLengthMinutes", "OneDay", end); time.sleep(2)
    qtot = series("QualifiedUniqueUsersWithPlaySessions", "None", end)
    days = sorted(set(dau) | set(qual) | set(sess))
    def fmt(x, nd=None):
        if x is None: return ""
        return f"{x:.{nd}f}" if nd is not None else str(int(x))
    write(os.path.join(data, "engagement.csv"), ["date", "dau", "qualified", "avg_session_min"],
          [(d, fmt(dau.get(d)), fmt(qual.get(d)), fmt(sess.get(d), 1)) for d in days])
    q_total = list(qtot.values())[-1] if qtot else None
    meta = [
        ("as_of_utc", end),
        ("onboarding_joins", all_steps[0][2]),
        ("qualified_total", fmt(q_total)),
        ("qualified_target", TARGET),
        ("engagement_latest_day", days[-1] if days else ""),
        ("qualified_note", "Roblox reports qualified players by full day; the current day is not counted until it is reported. The official 100-player count is in Creator Hub > Manage Audience."),
    ]
    write(os.path.join(data, "analytics_meta.csv"), ["key", "value"], meta)
    print(f"analytics {end} joins={all_steps[0][2]} qualified_total={fmt(q_total)} days={days}")

if __name__ == "__main__":
    main()
