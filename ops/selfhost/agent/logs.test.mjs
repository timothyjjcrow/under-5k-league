import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { unlinkSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { scheduledPasses } from "../../../scripts/release-both.mjs";
import { renderMode } from "./caddy-modes.mjs";
import { T0, makeBox } from "./harness.test.mjs";
import { caddyRows, cronRequestCount, isMaintenanceResponse, leagueLogs, parseCaddyLine, serverErrorCounts } from "./logs.mjs";

// The shape Caddy v2 writes with `format json` (http.log.access).
function caddyLine(atMs, uri, status, host = "us.ggd2l.com", method = "GET") {
  return JSON.stringify({
    level: status >= 500 ? "error" : "info",
    ts: atMs / 1000,
    logger: "http.log.access.log0",
    msg: "handled request",
    request: {
      remote_ip: "127.0.0.1",
      remote_port: "51234",
      client_ip: "198.51.100.23",
      proto: "HTTP/1.1",
      method,
      host,
      uri,
      headers: { "User-Agent": ["ggd2l-automation-scheduler"], Authorization: ["REDACTED"] },
    },
    bytes_read: 0,
    user_id: "",
    duration: 0.0123,
    size: 42,
    status,
    resp_headers: { "Content-Type": ["application/json"] },
  });
}

function fixture() {
  const box = makeBox();
  const dir = box.layout.caddyLogs;
  const rolled = [
    caddyLine(T0 - 3_600_000, "/api/cron/automation", 200),
    caddyLine(T0 - 120_000, "/api/cron/automation", 200),
  ];
  writeFileSync(path.join(dir, "us.access-2026-10-16T14-59-00.000.json.gz"), gzipSync(`${rolled.join("\n")}\n`));
  utimesSync(path.join(dir, "us.access-2026-10-16T14-59-00.000.json.gz"), (T0 - 60_000) / 1000, (T0 - 60_000) / 1000);
  const current = [
    caddyLine(T0 + 1_000, "/api/cron/automation", 200),
    caddyLine(T0 + 2_000, "/inhouse?imin=1", 200),
    caddyLine(T0 + 3_000, "/api/sync", 304),
    caddyLine(T0 + 61_000, "/api/cron/automation?attempt=2", 200),
    caddyLine(T0 + 70_000, "/schedule", 502),
    caddyLine(T0 + 80_000, "/api/cron/automation", 200, "eu.ggd2l.com"),
  ];
  writeFileSync(path.join(dir, "us.access.json"), `${current.join("\n")}\n`);
  writeFileSync(path.join(dir, "eu.access.json"), `${caddyLine(T0 + 5_000, "/api/cron/automation", 503, "eu.ggd2l.com")}\n`);
  writeFileSync(path.join(dir, "apex.access.json"), `${caddyLine(T0 + 6_000, "/", 302, "ggd2l.com")}\n`);
  // A live log was last written after its newest line.
  for (const name of ["us.access.json", "eu.access.json", "apex.access.json"])
    utimesSync(path.join(dir, name), (T0 + 200_000) / 1000, (T0 + 200_000) / 1000);
  return { box, current };
}

test("a Caddy access line becomes a release-gate row", () => {
  const line = caddyLine(T0, "/api/cron/automation?x=1", 200);
  assert.deepEqual(parseCaddyLine(line, "us.ggd2l.com"), {
    id: createHash("sha256").update(line).digest("hex"),
    timestamp: T0,
    responseStatusCode: 200,
    requestPath: "/api/cron/automation",
    level: "info",
  });
  assert.equal(parseCaddyLine(caddyLine(T0, "/", 500), "us.ggd2l.com").level, "error");
  assert.equal(parseCaddyLine(line, "eu.ggd2l.com"), null);
  assert.equal(parseCaddyLine("{", "us.ggd2l.com"), null);
});

test("rows come from the current and rolled (gzipped) logs, since the given time", () => {
  const { box } = fixture();
  const all = caddyRows({ layout: box.layout, lg: "us", sinceMs: T0 - 600_000 });
  assert.deepEqual(all.map((row) => row.requestPath), [
    "/api/cron/automation",
    "/api/cron/automation",
    "/inhouse",
    "/api/sync",
    "/api/cron/automation",
    "/schedule",
  ]);
  // A rolled file last written before `since` is not opened at all.
  assert.equal(caddyRows({ layout: box.layout, lg: "us", sinceMs: T0 }).length, 5);
});

test("cron-requests counts scheduler requests for the league's host only", () => {
  const { box } = fixture();
  assert.equal(cronRequestCount({ layout: box.layout, lg: "us", sinceMs: T0 }), 2);
  assert.equal(cronRequestCount({ layout: box.layout, lg: "us", sinceMs: T0 - 600_000 }), 3);
  assert.equal(cronRequestCount({ layout: box.layout, lg: "us", sinceMs: T0 + 100_000 }), 0);
  assert.equal(cronRequestCount({ layout: box.layout, lg: "eu", sinceMs: T0 }), 1);
});

test("a quiet window needs readable access logs for the league", () => {
  const { box } = fixture();
  const args = { layout: box.layout, lg: "us", sinceMs: T0 - 600_000 };
  const current = path.join(box.layout.caddyLogs, "us.access.json");
  const rolled = path.join(box.layout.caddyLogs, "us.access-2026-10-16T14-59-00.000.json.gz");
  const unavailable = { code: "access_log_unavailable" };
  writeFileSync(rolled, "incomplete archive");
  assert.throws(() => cronRequestCount(args), unavailable);
  unlinkSync(rolled);
  writeFileSync(current, "unreadable record\n");
  assert.throws(() => cronRequestCount(args), unavailable);
  writeFileSync(current, "");
  assert.equal(cronRequestCount(args), 0);
  unlinkSync(current);
  assert.throws(() => cronRequestCount(args), unavailable);
  assert.throws(() => cronRequestCount({ ...args, layout: { caddyLogs: current } }), unavailable);
});

test("logs returns scheduler rows, 5xx rows as errors and journal warnings; release-both reads them", async () => {
  const { box } = fixture();
  const journal = [
    JSON.stringify({ __REALTIME_TIMESTAMP: String((T0 + 65_000) * 1000), MESSAGE: " ⨯ Error: boom at render" }),
    JSON.stringify({ __REALTIME_TIMESTAMP: String((T0 + 66_000) * 1000), MESSAGE: "GET /schedule 200" }),
  ].join("\n");
  box.on((command) => (command.endsWith("/journalctl") ? { stdout: `${journal}\n` } : undefined));
  const rows = await leagueLogs({ layout: box.layout, runner: box.ctx.runner, lg: "us", sinceMs: T0 });
  assert.deepEqual(rows.map((row) => [row.requestPath, row.responseStatusCode, row.level]), [
    ["/api/cron/automation", 200, "info"],
    ["/api/cron/automation", 200, "info"],
    [null, null, "warn"],
    ["/schedule", 502, "error"],
  ]);
  for (const row of rows) assert.deepEqual(Object.keys(row).sort(), ["id", "level", "requestPath", "responseStatusCode", "timestamp"]);
  const journalCall = box.calls.find((call) => call.command.endsWith("/journalctl"));
  assert.ok(journalCall.args.includes(`--since=@${T0 / 1000}`));
  // The 502 fails the release gate; without it the two passes 60 s apart pass.
  assert.throws(() => scheduledPasses(rows, T0), /Fresh runtime errors/);
  const clean = rows.filter((row) => row.level !== "error");
  assert.deepEqual(scheduledPasses(clean, T0), [new Date(T0 + 1_000).toISOString(), new Date(T0 + 61_000).toISOString()]);
});

test("only a league GET returning 503 on the exact automation probe path is a probe failure", () => {
  const { layout } = makeBox();
  const probe = "/api/health/automation";
  writeFileSync(path.join(layout.caddyLogs, "us.access.json"), [
    caddyLine(T0, probe, 503),
    caddyLine(T0 + 1, probe, 500),
    caddyLine(T0 + 2, probe, 503, "us.ggd2l.com", "POST"),
    caddyLine(T0 + 3, probe + "/extra", 503),
    caddyLine(T0 + 4, "/api/cron/automation", 503),
    maintenanceLine(T0 + 5, probe),
  ].join("\n"));
  writeFileSync(path.join(layout.caddyLogs, "eu.access.json"), caddyLine(T0, probe + "?check=1", 503, "eu.ggd2l.com"));
  writeFileSync(path.join(layout.caddyLogs, "apex.access.json"), caddyLine(T0, probe, 503, "ggd2l.com"));
  assert.deepEqual(serverErrorCounts({ layout, sinceMs: T0 }), {
    serverErrors: 7, maintenance503s: 1,
    breakdown: {
      other5xx: 5, automationProbe503s: 2, automationProbeGroups: 2,
      byHost: {
        us: { other5xx: 4, automationProbe503s: 1, automationProbeGroups: 1 },
        eu: { other5xx: 0, automationProbe503s: 1, automationProbeGroups: 1 },
        apex: { other5xx: 1, automationProbe503s: 0, automationProbeGroups: 0 },
      },
    },
  });
});

test("status groups retries within 60 seconds of the first 503 across rotations, leaving release evidence intact", async () => {
  const box = makeBox();
  const { layout } = box;
  const probe = "/api/health/automation";
  const failure = (offset) => caddyLine(T0 + offset, probe, 503);
  // Overlapping, out-of-order logs. Each group includes its 60-second boundary.
  const rolled = [failure(60_001), failure(120_001)];
  const active = [failure(0), failure(5_000), failure(60_000), failure(60_001)];
  writeFileSync(path.join(layout.caddyLogs, "us.access-2026-10-16.json.gz"), gzipSync(rolled.join("\n")));
  writeFileSync(path.join(layout.caddyLogs, "us.access.json"), active.join("\n"));
  const { serverErrors, breakdown } = serverErrorCounts({ layout, sinceMs: T0 });
  assert.equal(serverErrors, 5);
  assert.deepEqual(breakdown.byHost.us, { other5xx: 0, automationProbe503s: 5, automationProbeGroups: 2 });
  const rows = await leagueLogs({ layout, runner: box.ctx.runner, lg: "us", sinceMs: T0 });
  assert.deepEqual(rows.map((row) => row.timestamp - T0), [0, 5_000, 60_000, 60_001, 120_001]);
  assert.throws(() => scheduledPasses(rows, T0), /Fresh runtime errors/);
});

test("a successful probe ends a retry group for that league only", () => {
  const { layout } = makeBox();
  const probe = "/api/health/automation";
  for (const lg of ["us", "eu"]) {
    const host = `${lg}.ggd2l.com`;
    writeFileSync(path.join(layout.caddyLogs, `${lg}.access.json`), [
      caddyLine(T0, probe, 503, host),
      caddyLine(T0 + 1_000, "/api/health/ready", 200, host),
      caddyLine(T0 + 2_000, probe + "?retry=1", lg === "us" ? 204 : 302, host),
      caddyLine(T0 + 5_000, probe, 503, host),
    ].join("\n"));
  }
  const { breakdown } = serverErrorCounts({ layout, sinceMs: T0 });
  assert.equal(breakdown.automationProbeGroups, 3);
  assert.equal(breakdown.byHost.us.automationProbeGroups, 2);
  assert.equal(breakdown.byHost.eu.automationProbeGroups, 1);
});

// What Caddy logs for the maintenance page: the mode's headers ride every
// answer, the GET page (file_server, 503) and the plain-text 503 for a write.
function maintenanceLine(atMs, uri, { method = "GET", host = "us.ggd2l.com" } = {}) {
  const entry = JSON.parse(caddyLine(atMs, uri, 503, host));
  entry.request.method = method;
  entry.resp_headers = {
    "Retry-After": ["600"],
    "Cache-Control": ["no-store"],
    "X-Robots-Tag": ["noindex, nofollow"],
    "Content-Type": [method === "GET" ? "text/html; charset=utf-8" : "text/plain; charset=utf-8"],
    Server: ["Caddy"],
  };
  return JSON.stringify(entry);
}

test("the maintenance page's 503s are counted apart from real server errors", () => {
  const box = makeBox();
  const dir = box.layout.caddyLogs;
  writeFileSync(path.join(dir, "us.access.json"), `${[
    maintenanceLine(T0 + 1_000, "/"),
    maintenanceLine(T0 + 2_000, "/api/inhouse", { method: "POST" }),
    maintenanceLine(T0 + 3_000, "/api/cron/automation"),
    // A slot Caddy cannot reach, and the app's own 503 (not ready): real.
    caddyLine(T0 + 4_000, "/schedule", 502),
    caddyLine(T0 + 5_000, "/api/health/ready", 503),
  ].join("\n")}\n`);
  writeFileSync(path.join(dir, "eu.access.json"), `${maintenanceLine(T0 + 6_000, "/players", { host: "eu.ggd2l.com" })}\n`);
  for (const name of ["us.access.json", "eu.access.json"]) utimesSync(path.join(dir, name), (T0 + 10_000) / 1000, (T0 + 10_000) / 1000);
  const counts = serverErrorCounts({ layout: box.layout, sinceMs: T0 });
  assert.equal(counts.serverErrors, 2);
  assert.equal(counts.maintenance503s, 4);
  assert.equal(counts.breakdown.other5xx, 2);
  // The release gate's rows are unchanged: every 5xx is still an error row.
  assert.equal(caddyRows({ layout: box.layout, lg: "us", sinceMs: T0 }).filter((row) => row.level === "error").length, 5);
});

test("only a 503 carrying both maintenance headers is the maintenance page", () => {
  const page = JSON.parse(maintenanceLine(T0, "/"));
  assert.equal(isMaintenanceResponse(page), true);
  // Header names in any case, as long as both values match.
  assert.equal(isMaintenanceResponse({ ...page, resp_headers: { "retry-after": ["600"], "x-robots-tag": ["noindex, nofollow"] } }), true);
  assert.equal(isMaintenanceResponse({ ...page, status: 502 }), false);
  assert.equal(isMaintenanceResponse({ ...page, resp_headers: { "Retry-After": ["600"] } }), false);
  assert.equal(isMaintenanceResponse({ ...page, resp_headers: { "X-Robots-Tag": ["noindex, nofollow"], "Retry-After": ["30"] } }), false);
  assert.equal(isMaintenanceResponse({ ...page, resp_headers: undefined }), false);
  assert.equal(isMaintenanceResponse(null), false);
});

test("the maintenance signature is what the agent's maintenance and allowlist modes send", () => {
  // If the mode files stop sending these, status would count the page as errors.
  for (const mode of ["maintenance", "allowlist"]) {
    const text = renderMode(mode, { port: 3001 });
    assert.match(text, /^\s*header Retry-After 600$/m, mode);
    assert.match(text, /^\s*header X-Robots-Tag "noindex, nofollow"$/m, mode);
  }
});

test("status ignores ordinary traffic and counts each failure once across rotations", () => {
  const { layout } = makeBox();
  const failure = caddyLine(T0, "/api/sync", 502);
  const held = maintenanceLine(T0 + 20, "/watch");
  const rolled = [
    caddyLine(T0 - 1, "/too-early", 500),
    caddyLine(T0, "/wrong-host", 500, "eu.ggd2l.com"),
    ...Array.from({ length: 2000 }, (_, i) => caddyLine(T0 + i, "/watch", 200)),
    failure, held,
  ];
  writeFileSync(path.join(layout.caddyLogs, "us.access-2026-12-17.json.gz"), gzipSync(rolled.join("\n")));
  writeFileSync(path.join(layout.caddyLogs, "us.access.json"), [failure, held, caddyLine(T0, "/", 500)].join("\n"));
  const counts = serverErrorCounts({ layout, sinceMs: T0 });
  assert.equal(counts.serverErrors, 2);
  assert.equal(counts.maintenance503s, 1);
  assert.equal(counts.breakdown.other5xx, 2);
});
