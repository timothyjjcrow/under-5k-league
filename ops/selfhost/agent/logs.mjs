// Release evidence from the box's own logs, replacing `vercel logs`:
//
//   logs <lg> <sinceMs>           rows for scheduledPasses (release-both.mjs)
//   cron-requests <lg> <sinceMs>  the quiet-window proof (design §2.5)
//
// Caddy writes one JSON object per request to /var/log/caddy/<lg>.access.json
// and rolls it into <lg>.access-<time>.json[.gz]. A row's id is the sha256 of
// its line, so the same request read twice counts once.
import { createHash } from "node:crypto";
import { accessSync, constants, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { AgentError, BIN, PUBLIC_HOST } from "./layout.mjs";

export const CRON_PATH = "/api/cron/automation";
const AUTOMATION_HEALTH_PATH = "/api/health/automation";
// Cover the heartbeat's two 5 s retries and a release's 30 s recheck.
// Anchor to the first failure so a persistent problem keeps showing up.
const PROBE_GROUP_MS = 60_000;
// What a crashed render or route looks like in `next start` output.
const NEXT_ERROR_MARKERS = [/⨯/, /\bError:/, /unhandledRejection/, /uncaughtException/, /\bFATAL\b/];

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function unavailable(required) {
  if (required) throw new AgentError("access_log_unavailable");
}

function logFilesFor(dir, name, sinceMs, required) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    unavailable(required);
    return [];
  }
  const base = new RegExp(`^${name}\\.access(-[0-9A-Za-z.:_-]+)?\\.json(\\.gz)?$`);
  const active = `${name}.access.json`;
  if (!entries.includes(active)) unavailable(required);
  const files = [];
  for (const entry of entries) {
    if (!base.test(entry)) continue;
    const file = path.join(dir, entry);
    try {
      // A rolled file was last written when it rolled; nothing newer is in it.
      const stat = statSync(file);
      if (required && entry === active) {
        if (!stat.isFile()) throw new AgentError("access_log_unavailable");
        accessSync(file, constants.R_OK);
      }
      if (stat.mtimeMs < sinceMs) continue;
    } catch {
      unavailable(required);
      continue;
    }
    files.push(file);
  }
  return files.sort();
}

function readLines(file, required) {
  try {
    const raw = readFileSync(file);
    const text = file.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
    return text.split("\n").filter(Boolean);
  } catch {
    unavailable(required);
    return [];
  }
}

/** One Caddy access-log line as { row, entry } (the row and the parsed JSON), or null. */
function parseCaddyEntry(line, host, required = false, statusOnly = false) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    unavailable(required);
    return null;
  }
  const request = entry?.request;
  if (!request || typeof request.uri !== "string" || !Number.isFinite(entry.ts)) {
    unavailable(required);
    return null;
  }
  if (host && request.host && request.host.toLowerCase() !== host) return null;
  const status = Number(entry.status);
  // Status also needs successful probes to end a retry group. Discard the
  // rest of the day's healthy traffic before hashing or retaining anything.
  const probe = statusOnly && host && request.method === "GET" &&
    (request.uri === AUTOMATION_HEALTH_PATH || request.uri.startsWith(AUTOMATION_HEALTH_PATH + "?"));
  if (statusOnly && !(status >= 500 || (probe && status >= 200 && status < 300))) return null;
  const requestPath = request.uri.split("?")[0];
  const row = {
    id: sha256(line),
    timestamp: Math.round(entry.ts * 1000),
    responseStatusCode: Number.isFinite(status) ? status : 0,
    requestPath,
    level: status >= 500 ? "error" : "info",
  };
  return { row, entry, probe };
}

/** Parse one Caddy access-log line into a request row, or null. */
export function parseCaddyLine(line, host) {
  return parseCaddyEntry(line, host)?.row ?? null;
}

// Retain hashes for deduplication, never an entire day's parsed requests.
// Scan one rotation at a time and let the caller consume each entry immediately.
function* scanCaddy({ layout, lg, sinceMs, name = lg, required = false, statusOnly = false }) {
  const host = PUBLIC_HOST[lg] ?? null;
  const seen = new Set();
  for (const file of logFilesFor(layout.caddyLogs, name, sinceMs, required)) {
    for (const line of readLines(file, required)) {
      const parsed = parseCaddyEntry(line, host, required, statusOnly);
      if (!parsed || parsed.row.timestamp < sinceMs || seen.has(parsed.row.id)) continue;
      seen.add(parsed.row.id);
      yield parsed;
    }
  }
}

/** Every request row for the league's host since sinceMs, oldest first. */
export function caddyRows({ layout, lg, sinceMs, name = lg }) {
  return Array.from(scanCaddy({ layout, lg, sinceMs, name }), ({ row }) => row)
    .sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
}

/**
 * Whether a Caddy access-log entry is the maintenance page's own 503 (the
 * `maintenance` mode, and the `allowlist` mode for everyone not on the list).
 * The mode's block (`maintenanceBlock` in caddy-modes.mjs) sends
 * `Retry-After: 600` and `X-Robots-Tag: noindex, nofollow` with every answer,
 * and Caddy logs response headers in `resp_headers`. The app never sends that
 * pair on a 5xx, and a slot Caddy cannot reach is a 502 without it.
 */
export function isMaintenanceResponse(entry) {
  if (Number(entry?.status) !== 503) return false;
  const headers = entry.resp_headers;
  if (!headers || typeof headers !== "object") return false;
  const header = (name) => {
    for (const [key, value] of Object.entries(headers))
      if (key.toLowerCase() === name) return Array.isArray(value) ? value.join(", ") : String(value);
    return null;
  };
  return header("retry-after") === "600" && header("x-robots-tag") === "noindex, nofollow";
}

/** Journal lines from the league's slots that look like a Next error. */
export async function journalWarnings({ runner, lg, sinceMs }) {
  const result = await runner.run(BIN.journalctl, [
    "--no-pager",
    "--output=json",
    `--since=@${Math.floor(sinceMs / 1000)}`,
    "-u",
    `ggd2l-${lg}@a.service`,
    "-u",
    `ggd2l-${lg}@b.service`,
  ]);
  if (result.code !== 0) return [];
  const rows = [];
  for (const line of result.stdout.split("\n")) {
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const message = typeof entry.MESSAGE === "string" ? entry.MESSAGE : "";
    if (!NEXT_ERROR_MARKERS.some((marker) => marker.test(message))) continue;
    const timestamp = Math.floor(Number(entry.__REALTIME_TIMESTAMP) / 1000);
    if (!Number.isFinite(timestamp) || timestamp < sinceMs) continue;
    // The message itself stays on the box: it is application output.
    rows.push({ id: sha256(line), timestamp, responseStatusCode: null, requestPath: null, level: "warn" });
  }
  return rows;
}

/**
 * `logs`: the rows a release gate reads. Server errors (level "error"), every
 * scheduler request, and journal warnings (reported, not gating). Ordinary
 * page traffic is left out; the gate never reads it and an hour of polls is
 * thousands of rows.
 */
export async function leagueLogs({ layout, runner, lg, sinceMs }) {
  const requests = caddyRows({ layout, lg, sinceMs }).filter(
    (row) => row.level === "error" || row.requestPath === CRON_PATH,
  );
  const warnings = await journalWarnings({ runner, lg, sinceMs });
  return [...requests, ...warnings].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
}

export function cronRequestCount({ layout, lg, sinceMs }) {
  let count = 0;
  for (const { row } of scanCaddy({ layout, lg, sinceMs, required: true })) {
    if (row.requestPath === CRON_PATH) count++;
  }
  return count;
}

function countProbeGroups(probes) {
  // Rotations can overlap. Sort only the small probe timeline, never whole requests.
  probes.sort((a, b) => a.timestamp - b.timestamp || a.status - b.status);
  let groups = 0;
  let through = -Infinity;
  for (const { timestamp, status } of probes) {
    if (status !== 503) {
      through = -Infinity;
    } else if (timestamp > through) {
      groups++;
      through = timestamp + PROBE_GROUP_MS;
    }
  }
  return groups;
}

function emptyCounts() {
  return { other5xx: 0, automationProbe503s: 0, automationProbeGroups: 0 };
}

// The breakdown is diagnostic only. Keep the original raw 5xx total, except
// for the maintenance page as before. Release checks still see every row.
export function serverErrorCounts({ layout, sinceMs }) {
  const breakdown = { ...emptyCounts(), byHost: {} };
  let maintenance503s = 0;
  for (const lg of ["us", "eu", "apex"]) {
    const counts = emptyCounts();
    const probes = [];
    for (const { row, entry, probe } of scanCaddy({ layout, lg, sinceMs, statusOnly: true })) {
      const status = row.responseStatusCode;
      if (isMaintenanceResponse(entry)) {
        maintenance503s++;
      } else if (probe && (status === 503 || row.level === "info")) {
        probes.push({ timestamp: row.timestamp, status });
        if (status === 503) counts.automationProbe503s++;
      } else {
        counts.other5xx++;
      }
    }
    counts.automationProbeGroups = countProbeGroups(probes);
    breakdown.byHost[lg] = counts;
    for (const key of Object.keys(counts)) breakdown[key] += counts[key];
  }
  return { serverErrors: breakdown.other5xx + breakdown.automationProbe503s, maintenance503s, breakdown };
}
