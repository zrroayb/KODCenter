# Hourly mid (bid/ask middle) FX candles from Dukascopy's open archive, for scripts/price-sources.ts (measurement only).
# Usage: python3 -I scripts/dukascopy_h1.py <out.json> <months back> PAIR...
import json, lzma, struct, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

out, months, pairs = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
now = datetime.now(timezone.utc)
stamps = [((now.year * 12 + now.month - 1 - k) // 12, (now.year * 12 + now.month - 1 - k) % 12) for k in range(months)][::-1]

def load(job):
    pair, year, month, side = job
    url = f"https://datafeed.dukascopy.com/datafeed/{pair}/{year}/{month:02d}/{side}_candles_hour_1.bi5"
    for attempt in range(1, 16):
        try:
            raw = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=40).read()
            break
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return job, {}
            problem = error
        except Exception as error:
            problem = error
        time.sleep(min(30, 4 * attempt))  # the archive answers 503 when asked too fast
    else:
        raise SystemExit(f"{url}: {problem}")
    start = int(datetime(year, month + 1, 1, tzinfo=timezone.utc).timestamp())
    point = 1e3 if pair.endswith("JPY") else 1e5
    rows = {}
    for offset, o, c, l, h, volume in struct.iter_unpack(">IIIIIf", lzma.decompress(raw) if raw else b""):
        if volume > 0:  # closed hours are filled with flat rows
            rows[(start + offset) * 1000] = [o / point, h / point, l / point, c / point]
    return job, rows

jobs = [(pair, year, month, side) for pair in pairs for year, month in stamps for side in ("BID", "ASK")]
with ThreadPoolExecutor(2) as pool:
    done = dict(pool.map(load, jobs))
result = {}
for pair in pairs:
    rows = []
    for year, month in stamps:
        bid, ask = done[(pair, year, month, "BID")], done[(pair, year, month, "ASK")]
        rows += [[t] + [(b + a) / 2 for b, a in zip(bid[t], ask[t])] for t in sorted(bid) if t in ask]
    result[pair] = rows
    last = datetime.fromtimestamp(rows[-1][0] / 1000, timezone.utc).isoformat() if rows else "-"
    print(f"{pair}: {len(rows)} hours, last {last}", file=sys.stderr)
json.dump(result, open(out, "w"))
