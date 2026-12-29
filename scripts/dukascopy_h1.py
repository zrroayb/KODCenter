# Hourly BID FX candles from Dukascopy's open archive, for scripts/price-sources.ts (measurement only).
# One request at a time, with a pause; finished months stay in <cache dir>, so a stopped download goes on where it was.
# Usage: python3 -I scripts/dukascopy_h1.py <out.json> <cache dir> <months back> PAIR...
import json, lzma, os, struct, sys, time, urllib.error, urllib.request
from datetime import datetime, timezone

out, cache, months, pairs = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4:]
os.makedirs(cache, exist_ok=True)
now = datetime.now(timezone.utc)
stamps = [((now.year * 12 + now.month - 1 - k) // 12, (now.year * 12 + now.month - 1 - k) % 12) for k in range(months)][::-1]
started, asked, refused = time.time(), 0, 0

def raw_month(pair, year, month):
    global asked, refused
    path = os.path.join(cache, f"{pair}-{year}-{month:02d}.bi5")
    current = (year, month) == (now.year, now.month - 1)
    if os.path.exists(path) and not current:
        return open(path, "rb").read()
    url = f"https://datafeed.dukascopy.com/datafeed/{pair}/{year}/{month:02d}/BID_candles_hour_1.bi5"
    for attempt in range(1, 16):
        asked += 1
        try:
            raw = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=40).read()
            break
        except Exception as error:
            problem = error
            refused += 1
        time.sleep(min(30, 4 * attempt))  # the archive answers 503 when asked too fast
    else:
        raise SystemExit(f"{url}: {problem}")
    open(path, "wb").write(raw)
    time.sleep(1)
    return raw

result = {}
for pair in pairs:
    point = 1e3 if pair.endswith("JPY") else 1e5
    rows = []
    for year, month in stamps:
        raw = raw_month(pair, year, month)
        start = int(datetime(year, month + 1, 1, tzinfo=timezone.utc).timestamp())
        for offset, o, c, l, h, volume in struct.iter_unpack(">IIIIIf", lzma.decompress(raw) if raw else b""):
            if volume > 0:  # closed hours are filled with flat rows
                rows.append([(start + offset) * 1000, o / point, h / point, l / point, c / point])
    result[pair] = rows
    last = datetime.fromtimestamp(rows[-1][0] / 1000, timezone.utc).isoformat() if rows else "-"
    print(f"{pair}: {len(rows)} hours, last {last}, {time.time() - started:.0f} s, {asked} requests, {refused} refused", file=sys.stderr, flush=True)
json.dump(result, open(out, "w"))
