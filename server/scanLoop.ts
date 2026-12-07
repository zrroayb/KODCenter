// In-server scan loop (2026-11-29). GitHub Actions' "*/5" cron actually ran ~4 times a day, so a
// 4H setup's Candle 3 window (4 hours) usually opened and closed between two scans and no READY
// alert ever went out. The live server now runs the same scanner (scripts/cloud-scan.ts) every
// 5 minutes as a child process. It posts to the server's PUBLIC url (RENDER_EXTERNAL_URL), which
// also counts as traffic and keeps the free instance awake. Same SCAN_TOKEN-guarded endpoint,
// same dedupe; GitHub Actions stays as a backup. Off with SERVER_SCAN=off or without SCAN_TOKEN.
import { spawn } from "node:child_process";
import process from "node:process";

const INTERVAL_MS = 5 * 60 * 1000;
let started = false;
let running = false;
// Shown by /api/health so the owner can see the loop is alive without Render logs.
export const scanLoopStatus: { lastRunAt?: string; lastExit?: number | null; lastResult?: string; intervalMin: number; enabled: boolean; disabledReason?: string } = { intervalMin: 5, enabled: false, disabledReason: "loop not started (preview server hook not reached)" };

export function startServerScanLoop(env: { SCAN_TOKEN?: string }, port?: number) {
  if (started) return;
  if (!env.SCAN_TOKEN) { scanLoopStatus.disabledReason = "SCAN_TOKEN missing on the server"; return; }
  if (process.env.SERVER_SCAN === "off") { scanLoopStatus.disabledReason = "SERVER_SCAN=off"; return; }
  scanLoopStatus.disabledReason = undefined;
  started = true;
  scanLoopStatus.enabled = true;
  const baseUrl = process.env.RENDER_EXTERNAL_URL ?? `http://127.0.0.1:${port ?? process.env.PORT ?? 4173}`;
  const tick = () => {
    if (running) return;
    running = true;
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/cloud-scan.ts"], {
      env: {
        ...process.env,
        CLOUD_SCAN_URL: baseUrl,
        SCAN_TOKEN: env.SCAN_TOKEN,
        ALERT_STATE_PATH: ".data/sent-alerts.json",
        // After a restart the sent-alert memory is gone. Normally it is re-seeded from the public
        // ledger below; only if the ledger cannot be read are READYs limited to fills of the last 90
        // minutes, so an old still-READY setup is not sent twice.
        ALERT_MAX_AGE_MIN: "90",
        // Public ledger of sent alerts (alert-ledger branch): dedupe memory that survives restarts.
        ALERT_LEDGER_URL: process.env.ALERT_LEDGER_URL ?? "https://raw.githubusercontent.com/zrroayb/KODCenter/alert-ledger/alerts.json"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { out += chunk; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 4 * 60 * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      running = false;
      const lines = out.trim().split("\n");
      scanLoopStatus.lastRunAt = new Date().toISOString();
      scanLoopStatus.lastExit = code;
      scanLoopStatus.lastResult = ((code === 0 ? lines.at(-1) : lines[0]) ?? "").slice(0, 300);
      console.log(`[scan-loop] exit ${code} ${(code === 0 ? out.trim().split("\n").at(-1) : out.trim().split("\n")[0])?.slice(0, 400) ?? ""}`);
    });
  };
  setTimeout(tick, 30 * 1000);
  setInterval(tick, INTERVAL_MS);
  console.log(`[scan-loop] every 5 min → ${baseUrl}`);
}
