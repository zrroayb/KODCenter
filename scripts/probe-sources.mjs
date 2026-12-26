const j = async (name, url, init) => { const t=Date.now(); try { const r = await fetch(url, { ...init, headers: { origin: "https://kodcenter.onrender.com", ...(init?.headers ?? {}) } }); const b = await r.text(); console.log(name, r.status, `cors=${r.headers.get("access-control-allow-origin")}`, `${Date.now()-t}ms`, b.slice(0, 160)); return r.ok ? JSON.parse(b) : null; } catch (e) { console.log(name, "ERR", String(e)); return null; } };
const now = Date.now();
for (const c of ["ZEC", "LTC", "HYPE", "VVV"]) {
  const spot = {};
  for (const i of ["15m", "1h", "1d"]) { const d = await j(`${c} binance-spot ${i}`, `https://data-api.binance.vision/api/v3/klines?symbol=${c}USDT&interval=${i}&limit=1000`); if (d) { spot[i] = d; console.log("   n=", d.length, new Date(d[0][0]).toISOString(), new Date(d.at(-1)[0]).toISOString()); } }
  await j(`${c} binance-futures`, `https://fapi.binance.com/fapi/v1/klines?symbol=${c}USDT&interval=1d&limit=5`);
  await j(`${c} bybit`, `https://api.bybit.com/v5/market/kline?category=linear&symbol=${c}USDT&interval=D&limit=5`);
  await j(`${c} okx`, `https://www.okx.com/api/v5/market/candles?instId=${c}-USDT-SWAP&bar=1Dutc&limit=5`);
  const hl = {};
  for (const [i, ms] of [["5m", 3e5], ["15m", 9e5], ["1h", 36e5], ["1d", 864e5]]) { const d = await j(`${c} hyperliquid ${i}`, "https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "candleSnapshot", req: { coin: c, interval: i, startTime: now - 1000 * ms, endTime: now } }) }); if (d) { hl[i] = d; if (d.length) console.log("   n=", d.length, new Date(d[0].t).toISOString(), new Date(d.at(-1).t).toISOString()); } }
  // daily high/low against the Binance futures archive (what the test used)
  const day = new Date(now - 3 * 864e5).toISOString().slice(0, 10);
  const { execSync } = await import("node:child_process");
  for (const k of [3, 4, 5, 6, 7]) { const d = new Date(now - k * 864e5).toISOString().slice(0, 10); try { const csv = execSync(`curl -sf https://data.binance.vision/data/futures/um/daily/klines/${c}USDT/1d/${c}USDT-1d-${d}.zip -o p.zip && unzip -p p.zip`, { encoding: "utf8" }); const row = csv.trim().split("\n").at(-1).split(","); const h = hl["1d"]?.find((x) => x.t === Number(row[0])); console.log("   ", c, d, "futures H/L", row[2], row[3], "| HL H/L", h?.h, h?.l, "vol", h?.v); } catch { console.log("   ", c, d, "arsiv yok"); } }
}
