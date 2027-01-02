import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const BASELINE_MIGRATION = "20260804000000_baseline";
export const MIGRATION_SHA256 = Object.freeze({
  "20261004000000_match_night_poll":
    "56b97d121d453f1da9f1da8fc665260e532d50c680a67146c35872cb4230db0f",
  "20261004120000_reschedule_ready_check":
    "da2ea9d5373bda63c5b80d7c2435290edb330b6e8521aa0fa85f0a7040618155",
  "20261008000000_inhouse_night_rsvp":
    "d33fb8a0d758ad2cf30c054bb5f74c1b2cd94de7492ef1d3b382ded124f67c36",
  "20261009000000_inhouse_game_slots":
    "f3ba48a351a1f4f27801d396547131d6920ad11b93bfcb1a6980a18777da1fd8",
  "20261010000000_inhouse_result_pending_roles":
    "fffa30af102bbffbdc63be5c18fc402970e40cdb1b0c4c094307782674cc961c",
  "20261010120000_inhouse_time_rsvp":
    "bfab6c3d45833ee388958f9f0bfe9a87ebc6129a939a0177c0f5ea68b5105cbd",
  "20261017120000_inhouse_admin_mmr":
    "b00106ac48f6afe9dda2b3fc38f43c344e2221ca0d22cdaaabb93f15e32fadb9",
  "20261019120000_team_group_key":
    "6e641655ba426985dcc6800ec9d4d05d216a41ce437fc835cf6476ab5830a8d0",
  "20261020120000_roll_call":
    "4d47c4cd740bf6e2c749765a14a6747b8d742625e9c6ad18189d4d7e46195e77",
  "20261024120000_season_format":
    "80759cba31b0586af1e01c0fd44e05f966e5189854c4ecfd3d55151f6d625c36",
  "20261025120000_standin_request":
    "76a5760a32c531e24f63bc1731d610376a4c68996d474a640cc982ff204c3088",
  "20261028120000_inhouse_duel":
    "ea3cf8f5c40323b80e89c4ffa0789da14f2b40c2bd68d731a4548317eb76a4da",
  "20261028130000_draft_clocks":
    "568f087fb669c80b21972fb259c2b95ecde86e50515aea07c974a3f4af859b75",
  "20261029120000_inhouse_duel_accept":
    "586e4e8392865ac43e612049e9f9287b9319bb728c15d298f89fc63e67bdd7af",
  "20261102120000_inhouse_ban":
    "6768fb4daa279986dd301524b82a089882ae7ef459a9a18a09b908c405135463",
  "20261115120000_standin_offer":
    "193769cabb0204fb6dca705cd72e03f3ecd2c7ef71253d25006979cc47159070",
  "20261121120000_medal_approval":
    "0c62d7ebd8dabcf8792fcdc4a083541ab3cc941a59ec27875da538f5bfb28705",
  "20261122120000_season_breaks":
    "b6036b32319d227b5e6d3644592594a49d0a5f8df3a29bd263cc62abb7df261d",
  "20261127120000_smurf_check":
    "f37a40a7633ac2a7dc1d663c30fccadde766b730e195a5069fc1c3c7e3c0a175",
  "20261201120000_team_logo_upload":
    "2ec60871c5b9c400d142ec6826b71f16f086152df4f6550a93de7d8567c50174",
  "20261208120000_standin_offer_revision":
    "83b88274e1068cd1ef9cc22dbc5ac9af649d523951cde49126092ffd1bad11a8",
  "20261211120000_live_streams":
    "8ae4256e684495bd370d55ecc160951b7fe3122bf7628453e78ed6b9339b4bbf",
  "20261215200000_community_highlights":
    "29da4745b8e93e2153d571d82f7869ac3618131ad6ba8ce9a713b37adb135042",
  "20261217190000_broadcast_history":
    "82f74edaf132357b8423feb56c081e6d9ca0706ff6f8ed72a5b797a292a12d0c",
  "20261231180000_phone_alert_news":
    "01cf27a69c11d1a463614fda7643c450b4e74a15d283801fb97f8e1255534558",
  "20270101180000_moderators_league_bans":
    "01abdb6b391c0630be131683859a8b00ac909448c0df98392b684180c6ed9d78",
  "20270101120000_playoff_entries":
    "54446c4c23a9426318c2c70480bc909ef1cabf0b07746621ebe4fb14687bd4cd",
  "20261231120000_game_story":
    "8563ae21a563742b41e346725b222144779be3d651af3e70d657f1078daf13ae",
  "20261228120000_phone_alerts_page_counts":
    "6b9befac3e8038ca5e346747a7a15d9eb6759579539151f9c0c11d79a74953b5",
  "20261218000000_notification_preferences":
    "0684a25b0026a77cd42982c9cee803efcd6ce2dab28be665d55137bfe6a33cb5",
  "20261217120000_player_streams":
    "953f462368e377810483de457ffcba7f871f002d070d5e1e712685287f57d594",
  "20261217000000_playoff_standin":
    "fe2db7342ab7d92015438d5c9cb4371d799762e1ede15805cfbc9d6150a47ea7",
  "20261216000000_league_follows":
    "3f549ac5771cebc0c07f498aaedf6274f2d421ca98cd9a3c345193ae20958494",
  "20261215230000_player_play_times":
    "c3853227a9d9ab932dd8709d88ccd586957bcc68877ba72afc41038a86b44f9a",
  "20261215220000_team_room":
    "48fc45f32e6be94aaf16c288276a6b116ece2a78d5954b4163dffa0433a476c1",
  "20261215210000_cast_planning":
    "9d3c8d899627a47b18e20a6f732f3dbf4bf63301aa3efdd494b8d0dc49eb3289",
  "20261215190000_permanent_overlay":
    "cc4f05643d9e356c3af0ff604cbf96e94480e65424e0ea560ad13edce4213995",
  "20261215180000_match_stream_kind":
    "072937689cedc4469d656de3a445787b3bd566d098a53b6f797d918600d85a51",
  "20261215090000_match_streams":
    "342131711d375e02bef43c94ea322a21b205b3d6207421cbf9a4b05683c6be6f",
  "20260927000000_review_followups":
    "2c53b367b55dc02d2d837791ab67bfcb075ffb635be6d2bba73a839e076387b9",
  "20260925020000_historical_participation":
    "f5a63e8fbf76a6cc0754038799467339c31ff6725a6903c33a635f609b475937",
  "20260925010000_resumable_import":
    "d6c96cd035417c0b023416b76356d257c9f163b881707c1984fa804e6330e7a9",
  "20260804000000_baseline":
    "d3469033ac784aa40dca363b48d3c061bec9dcbcde37f164039ded717b933ae9",
  "20260804010000_release_readiness":
    "09f909e10b0313929bbf1fa11fa387a4aff71e554b3372842b6ef64336c2f3bf",
  "20260804020000_automation_run_state":
    "5e03b414ee0a46bd2e7476cb0d2ca717b7579ff0bfacf44157499f93a412069d",
  "20260814000000_team_logo":
    "db38b63dbfcb34209e2de6cab898b5794bad50b75f9e2a91fefcecb5dea61b2b",
  "20260817000000_scrims":
    "4dbadb273a1990c98bf7d93bc3bd749ef3f93f897f5f1ef5dd0768a1c70a6752",
  "20260831000000_inhouse_queue_idle_timeout":
    "6d8c8c62c69d0586c527306e94d20f58347d36385c8e55b364ae0030314cfe16",
  "20260914000000_manual_player_medal":
    "e70cf9bb5cc3976140796f6d0ca351b2463a3022236ca3cdf32e0dba517cb955",
});
export const BASELINE_SCHEMA_SHA256 =
  "8234d47b06f9adf2444b5caaef29f645f6ea2817dc4353c3d6d012b070cb6133";

const DEFAULT_MIGRATIONS_DIR = new URL("../prisma/migrations/", import.meta.url);

function dollarTagAt(sql, offset) {
  const match = sql.slice(offset).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/);
  return match?.[0] ?? null;
}

/**
 * Split SQL at top-level semicolons while ignoring comments and quoted bodies.
 * PostgreSQL DO blocks contain their own semicolons, so a line-based parser is
 * not sufficient for a release gate.
 */
export function splitSqlStatements(sql) {
  const statements = [];
  let current = "";
  let singleQuoted = false;
  let doubleQuoted = false;
  let lineComment = false;
  let blockCommentDepth = 0;
  let dollarTag = null;

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];

    if (lineComment) {
      if (char === "\n") {
        lineComment = false;
        current += "\n";
      }
      continue;
    }

    if (blockCommentDepth > 0) {
      if (char === "/" && next === "*") {
        blockCommentDepth += 1;
        index += 1;
      } else if (char === "*" && next === "/") {
        blockCommentDepth -= 1;
        index += 1;
      }
      continue;
    }

    if (dollarTag) {
      if (sql.startsWith(dollarTag, index)) {
        current += dollarTag;
        index += dollarTag.length - 1;
        dollarTag = null;
      } else {
        current += char;
      }
      continue;
    }

    if (singleQuoted) {
      current += char;
      if (char === "'" && next === "'") {
        current += next;
        index += 1;
      } else if (char === "'") {
        singleQuoted = false;
      }
      continue;
    }

    if (doubleQuoted) {
      current += char;
      if (char === '"' && next === '"') {
        current += next;
        index += 1;
      } else if (char === '"') {
        doubleQuoted = false;
      }
      continue;
    }

    if (char === "-" && next === "-") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockCommentDepth = 1;
      index += 1;
      continue;
    }
    if (char === "'") {
      singleQuoted = true;
      current += char;
      continue;
    }
    if (char === '"') {
      doubleQuoted = true;
      current += char;
      continue;
    }
    if (char === "$") {
      const tag = dollarTagAt(sql, index);
      if (tag) {
        dollarTag = tag;
        current += tag;
        index += tag.length - 1;
        continue;
      }
    }

    current += char;
    if (char === ";") {
      const statement = current.slice(0, -1).trim();
      if (statement) statements.push(statement);
      current = "";
    }
  }

  if (
    singleQuoted ||
    doubleQuoted ||
    lineComment ||
    blockCommentDepth > 0 ||
    dollarTag
  ) {
    throw new Error("SQL contains an unterminated quote or comment");
  }
  if (current.trim()) {
    throw new Error("Every migration statement must end with a semicolon");
  }
  return statements;
}

const DESTRUCTIVE = [
  [/\bDROP\b/i, "DROP"],
  [/\bTRUNCATE\b/i, "TRUNCATE"],
  [/\bDELETE\s+FROM\b/i, "DELETE FROM"],
  [/\bRENAME\s+(?:TO|COLUMN)\b/i, "RENAME"],
  [/\bALTER\s+COLUMN\b[\s\S]*\bTYPE\b/i, "ALTER COLUMN TYPE"],
  [/\bSET\s+DATA\s+TYPE\b/i, "SET DATA TYPE"],
  [/\bCREATE\s+OR\s+REPLACE\b/i, "CREATE OR REPLACE"],
];

/**
 * Reviewed contractions: the only destructive statements a migration may run,
 * each spelled exactly and allowed only in the one migration named here. Each
 * drops something the binary still serving does not rely on (the migration's
 * own comment says why), so it ships like an additive migration. Every other
 * statement that matches DESTRUCTIVE still fails, and a listed statement the
 * migration no longer contains fails too, so the list cannot go stale.
 */
const REVIEWED_CONTRACTIONS = Object.freeze({
  // Two inhouse games can be live at once: the per-slot index created just
  // before it replaces the one-live-lobby index.
  "20261009000000_inhouse_game_slots": Object.freeze([
    'DROP INDEX "InhouseLobby_one_active_idx"',
  ]),
});

const normalizeStatement = (statement) => statement.replace(/\s+/g, " ").trim();

const SAFE_STATEMENT_STARTS = [
  /^DO\s+\$/i,
  /^ALTER\s+TABLE\b/i,
  /^UPDATE\b/i,
  /^CREATE\s+TABLE\b/i,
  /^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i,
  /^CREATE\s+FUNCTION\s+"ld2l_(?:sync_legacy_dota_account_id|preserve_inhouse_queue_time|refresh_inhouse_queue_idle_deadline|stamp_inhouse_completion|stamp_match_completion|lock_fantasy_after_game)"\(\)\s+RETURNS\s+trigger\b/i,
  /^CREATE\s+TRIGGER\s+"ld2l_(?:(?:sync_legacy_dota_account_id|preserve_inhouse_queue_time|stamp_inhouse_completion|stamp_match_completion|lock_fantasy_after_game)_trigger|refresh_inhouse_queue_idle_deadline_(?:insert|delete)_trigger)"\s/i,
];

export function validateMigrationSql(name, sql, { baseline = false } = {}) {
  const statements = splitSqlStatements(sql);
  if (statements.length < 2) {
    throw new Error(`${name}: migration must contain BEGIN and COMMIT`);
  }
  if (!/^BEGIN(?:\s+TRANSACTION)?$/i.test(statements[0])) {
    throw new Error(`${name}: first statement must be BEGIN`);
  }
  if (!/^COMMIT$/i.test(statements.at(-1))) {
    throw new Error(`${name}: last statement must be COMMIT`);
  }
  const transactionStatements = statements.filter((statement) =>
    /^(?:BEGIN(?:\s+TRANSACTION)?|COMMIT|ROLLBACK)$/i.test(statement),
  );
  if (transactionStatements.length !== 2) {
    throw new Error(`${name}: migration must contain exactly one transaction`);
  }

  if (baseline) return statements;

  const contractions = REVIEWED_CONTRACTIONS[name] ?? [];
  const contracted = new Set();
  for (const [offset, statement] of statements.slice(1, -1).entries()) {
    const normalized = normalizeStatement(statement);
    if (contractions.includes(normalized)) {
      contracted.add(normalized);
      continue;
    }
    for (const [pattern, label] of DESTRUCTIVE) {
      if (pattern.test(statement)) {
        throw new Error(
          `${name}: statement ${offset + 2} uses forbidden destructive operation ${label}`,
        );
      }
    }
    if (!SAFE_STATEMENT_STARTS.some((pattern) => pattern.test(statement))) {
      const start = statement.replace(/\s+/g, " ").slice(0, 80);
      throw new Error(
        `${name}: statement ${offset + 2} is not in the additive SQL allowlist: ${start}`,
      );
    }
  }
  for (const statement of contractions) {
    if (!contracted.has(statement)) {
      throw new Error(
        `${name}: reviewed contraction is missing from the migration: ${statement}`,
      );
    }
  }
  return statements;
}

export function validateMigrations(migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  const root = migrationsDir instanceof URL ? migrationsDir : new URL(migrationsDir);
  const lock = readFileSync(new URL("migration_lock.toml", root), "utf8");
  if (!/^provider\s*=\s*"postgresql"\s*$/m.test(lock)) {
    throw new Error("migration_lock.toml must pin the postgresql provider");
  }

  const names = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (!names.includes(BASELINE_MIGRATION)) {
    throw new Error(`Missing immutable baseline migration ${BASELINE_MIGRATION}`);
  }
  if (names[0] !== BASELINE_MIGRATION) {
    throw new Error(`${BASELINE_MIGRATION} must be the first migration`);
  }
  const reviewedNames = Object.keys(MIGRATION_SHA256).sort();
  if (JSON.stringify(names) !== JSON.stringify(reviewedNames)) {
    throw new Error(
      `Migration checksum inventory mismatch (reviewed: ${reviewedNames.join(", ")}; present: ${names.join(", ")})`,
    );
  }

  for (const name of names) {
    if (!/^\d{14}_[a-z0-9_]+$/.test(name)) {
      throw new Error(`Invalid migration directory name: ${name}`);
    }
    const sql = readFileSync(new URL(`${name}/migration.sql`, root), "utf8");
    const baseline = name === BASELINE_MIGRATION;
    const digest = createHash("sha256").update(sql).digest("hex");
    const expected = MIGRATION_SHA256[name];
    if (digest !== expected) {
      throw new Error(
        `${name}: immutable migration checksum mismatch (expected ${expected}, received ${digest})`,
      );
    }
    validateMigrationSql(name, sql, { baseline });
  }

  const baselineSchema = readFileSync(
    new URL(`${BASELINE_MIGRATION}/baseline.schema.prisma`, root),
  );
  const baselineSchemaDigest = createHash("sha256")
    .update(baselineSchema)
    .digest("hex");
  if (baselineSchemaDigest !== BASELINE_SCHEMA_SHA256) {
    throw new Error(
      `${BASELINE_MIGRATION}: immutable baseline datamodel checksum mismatch (expected ${BASELINE_SCHEMA_SHA256}, received ${baselineSchemaDigest})`,
    );
  }

  return names;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const names = validateMigrations();
    console.log(`Migration safety gate passed (${names.length} migrations).`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
