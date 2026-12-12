// Fail before a production build can inspect the database when deployment
// credentials are missing, unsafe, or internally inconsistent. Vercel sets
// NODE_ENV=production for preview builds too, so a valid explicit
// non-production VERCEL_ENV skips this production-only gate. Invalid values
// fail closed.
import { postgresDatabaseIdentity } from "../src/lib/postgres-identity.mjs";
import { normalizeDiscordWebhookUrl } from "../src/lib/discord-webhook.mjs";
import { productionEnvironmentRequired } from "./vercel-environment.mjs";
import { pathToFileURL } from "node:url";
import { validateLeagueDeploymentEnv } from "./league-deployment-env.mjs";

// Individual Steam accounts are universe/type/instance base 76561197960265728
// plus an unsigned 32-bit account id. A 17-digit shape check alone accepts
// group IDs and impossible account values, so pin the actual individual range.
const STEAM_ID_64_MIN = 76561197960265728n;
const STEAM_ID_64_MAX = 76561202255233023n;
// Keep this in step with src/lib/cron-auth.ts. The production build must reject
// a scheduler credential that the runtime will refuse after deployment.
const CRON_SECRET_MAX_LENGTH = 512;
const KNOWN_AUTH_SECRET_PLACEHOLDERS = new Set([
  "change-me-to-a-long-random-string-min-32-chars",
  "insecure-dev-secret-please-change-0123456789abcd",
  "replace-with-a-random-secret-of-at-least-32-characters",
]);

function postgresTarget(value) {
  const serializedIdentity = postgresDatabaseIdentity(value);
  if (!serializedIdentity) return null;

  let url;
  let identity;
  try {
    url = new URL(value);
    identity = JSON.parse(serializedIdentity);
  } catch {
    return null;
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const firstLabel = hostname.split(".")[0];
  const neon = hostname.endsWith(".neon.tech");
  const supabasePooler = hostname.endsWith(".pooler.supabase.com");
  const supabaseDirect = /^db\.[a-z0-9-]+\.supabase\.co$/.test(hostname);

  let provider = null;
  let connectionMode = "unknown";
  if (neon) {
    provider = "neon";
    connectionMode = firstLabel.endsWith("-pooler") ? "pooled" : "direct";
  } else if (supabasePooler || supabaseDirect) {
    provider = "supabase";
    connectionMode = supabasePooler ? "pooled" : "direct";
  } else if (url.searchParams.get("pgbouncer")?.toLowerCase() === "true") {
    connectionMode = "pooled";
  }

  return {
    database: identity.database,
    username: identity.user,
    // Prisma defaults to `public` when no schema query parameter is present.
    schema: url.searchParams.get("schema") ?? "public",
    hostname,
    port: url.port || "5432",
    provider,
    logicalEndpoint: identity.endpoint,
    connectionMode,
  };
}

function httpsOrigin(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && value === url.origin ? url.origin : null;
  } catch {
    return null;
  }
}

function steamId64(value) {
  if (!/^\d{17}$/.test(value)) return false;
  const numeric = BigInt(value);
  return numeric >= STEAM_ID_64_MIN && numeric <= STEAM_ID_64_MAX;
}

function placeholderSecret(value) {
  const trimmed = value.trim();
  return (
    value !== trimmed ||
    KNOWN_AUTH_SECRET_PLACEHOLDERS.has(trimmed) ||
    /(?:change[-_ ]?me|replace[-_ ]?with|placeholder|example[-_ ]?secret|your[-_ ]?secret|secret[-_ ]?here|development[-_ ]?secret|todo)/i.test(
      trimmed,
    ) ||
    new Set(trimmed).size < 8
  );
}

export function validateProductionEnv(env) {
  const errors = validateLeagueDeploymentEnv(env);

  if (env.BUILD_DB_DRY_RUN !== undefined) {
    errors.push("BUILD_DB_DRY_RUN is retired and must be unset in production");
  }
  if (env.PRISMA_ACCEPT_DATA_LOSS !== undefined) {
    errors.push(
      "PRISMA_ACCEPT_DATA_LOSS is obsolete and must be unset; production uses reviewed migrations",
    );
  }
  if (env.PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK !== undefined) {
    errors.push(
      "PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK must be unset; production migrations require Prisma advisory locking",
    );
  }
  if (env.DISCORD_API_BASE !== undefined) {
    errors.push("DISCORD_API_BASE is test-only and must be unset in production");
  }
  // The Twitch seams would send the app's client secret to another host.
  for (const key of ["TWITCH_API_BASE", "TWITCH_ID_BASE"]) {
    if (env[key] !== undefined) {
      errors.push(`${key} is test-only and must be unset in production`);
    }
  }

  const pooledTarget = postgresTarget(env.DATABASE_URL);
  const directTarget = postgresTarget(env.DIRECT_URL);
  if (!pooledTarget) {
    errors.push("DATABASE_URL must be a PostgreSQL connection URL with a database name");
  }
  if (!directTarget) {
    errors.push("DIRECT_URL must be a direct PostgreSQL connection URL with a database name");
  }
  if (pooledTarget && directTarget) {
    if (pooledTarget.username !== directTarget.username) {
      errors.push(
        "DATABASE_URL and DIRECT_URL must use the same PostgreSQL username for this release",
      );
    }
    if (
      pooledTarget.database !== directTarget.database ||
      pooledTarget.schema !== directTarget.schema
    ) {
      errors.push(
        "DATABASE_URL and DIRECT_URL must name the same PostgreSQL database and schema",
      );
    }
    if (
      pooledTarget.provider &&
      directTarget.provider &&
      (pooledTarget.provider !== directTarget.provider ||
        pooledTarget.logicalEndpoint !== directTarget.logicalEndpoint)
    ) {
      errors.push(
        "DATABASE_URL and DIRECT_URL must identify the same managed PostgreSQL provider/project",
      );
    }
    if (
      (!pooledTarget.provider || !directTarget.provider) &&
      (pooledTarget.provider !== directTarget.provider ||
        pooledTarget.hostname !== directTarget.hostname ||
        pooledTarget.port !== directTarget.port)
    ) {
      errors.push(
        "DATABASE_URL and DIRECT_URL must use the same PostgreSQL host and effective port unless a supported managed provider can be matched",
      );
    }
    if (pooledTarget.connectionMode === "direct") {
      errors.push("DATABASE_URL must use the provider's pooled PostgreSQL endpoint");
    }
    if (directTarget.connectionMode === "pooled") {
      errors.push("DIRECT_URL must use a direct PostgreSQL endpoint, not a pooler");
    }
  }

  const receiptSecret = env.BACKUP_RECEIPT_SECRET ?? "";
  if (receiptSecret.length < 32) {
    errors.push("BACKUP_RECEIPT_SECRET must contain at least 32 characters");
  } else if (placeholderSecret(receiptSecret)) {
    errors.push(
      "BACKUP_RECEIPT_SECRET must not be a documented or recognizable placeholder",
    );
  }

  const secret = env.AUTH_SECRET ?? "";
  if (secret.length < 32) {
    errors.push("AUTH_SECRET must contain at least 32 characters");
  } else if (placeholderSecret(secret)) {
    errors.push("AUTH_SECRET must not be a documented or recognizable placeholder");
  }
  if (secret && receiptSecret && secret === receiptSecret) {
    errors.push("BACKUP_RECEIPT_SECRET must be different from AUTH_SECRET");
  }

  const cronSecret = env.CRON_SECRET ?? "";
  if (cronSecret.length < 32) {
    errors.push("CRON_SECRET must contain at least 32 characters");
  } else if (cronSecret.length > CRON_SECRET_MAX_LENGTH) {
    errors.push("CRON_SECRET must contain at most 512 characters");
  } else if (/\s/.test(cronSecret)) {
    errors.push("CRON_SECRET must not contain whitespace");
  } else if (placeholderSecret(cronSecret)) {
    errors.push("CRON_SECRET must not be a documented or recognizable placeholder");
  }
  if (cronSecret && secret && cronSecret === secret) {
    errors.push("CRON_SECRET must be different from AUTH_SECRET");
  }
  if (cronSecret && receiptSecret && cronSecret === receiptSecret) {
    errors.push("CRON_SECRET must be different from BACKUP_RECEIPT_SECRET");
  }

  const adminIds = (env.ADMIN_STEAM_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (adminIds.length === 0) {
    errors.push("ADMIN_STEAM_IDS must contain at least one trusted SteamID64");
  } else {
    const invalid = adminIds.filter((value) => !steamId64(value));
    if (invalid.length > 0) {
      errors.push(
        "every ADMIN_STEAM_IDS entry must be a valid individual SteamID64",
      );
    }
    if (new Set(adminIds).size !== adminIds.length) {
      errors.push("ADMIN_STEAM_IDS must not contain duplicate SteamID64s");
    }
  }

  const appOrigin = httpsOrigin(env.APP_URL);
  const publicOrigin = httpsOrigin(env.NEXT_PUBLIC_SITE_URL);
  if (!appOrigin) {
    errors.push("APP_URL must be one canonical HTTPS origin with no path or trailing slash");
  }
  if (!publicOrigin) {
    errors.push(
      "NEXT_PUBLIC_SITE_URL must be one canonical HTTPS origin with no path or trailing slash",
    );
  }
  if (appOrigin && publicOrigin && appOrigin !== publicOrigin) {
    errors.push("APP_URL and NEXT_PUBLIC_SITE_URL must use the same canonical origin");
  }

  if (env.ALLOW_DEV_LOGIN && env.ALLOW_DEV_LOGIN !== "false") {
    errors.push("ALLOW_DEV_LOGIN must be unset or exactly false in production");
  }

  const steamApiKey = env.STEAM_API_KEY?.trim() ?? "";
  if (
    !steamApiKey ||
    /\s/.test(steamApiKey) ||
    /^(change|replace|your[-_ ]?key|placeholder)/i.test(steamApiKey)
  ) {
    errors.push(
      "STEAM_API_KEY must be a configured non-placeholder credential without whitespace",
    );
  }

  const discordOauthConfigured = !!env.DISCORD_CLIENT_ID;
  const discordOauthSecretConfigured = !!env.DISCORD_CLIENT_SECRET;
  if (discordOauthConfigured !== discordOauthSecretConfigured) {
    errors.push(
      "DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET must either both be set or both be unset",
    );
  }

  // Live stream alerts (docs/features/discord.md#live-streams): the Twitch
  // app's id and secret, and the secret Twitch signs each delivery with.
  // All three or none; the webhook secret has Twitch's own shape.
  const twitchKeys = [
    "TWITCH_CLIENT_ID",
    "TWITCH_CLIENT_SECRET",
    "TWITCH_EVENTSUB_SECRET",
  ];
  const twitchSet = twitchKeys.filter((key) => !!env[key]);
  if (twitchSet.length > 0 && twitchSet.length < twitchKeys.length) {
    errors.push(
      "TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET and TWITCH_EVENTSUB_SECRET must all be set or all be unset",
    );
  }
  if (
    env.TWITCH_EVENTSUB_SECRET &&
    !/^[\x21-\x7e]{10,100}$/.test(env.TWITCH_EVENTSUB_SECRET)
  ) {
    errors.push(
      "TWITCH_EVENTSUB_SECRET must be 10 to 100 printable ASCII characters (Twitch's rule)",
    );
  }

  const discordBotConfigured = !!env.DISCORD_BOT_TOKEN;
  const discordGuildConfigured = !!env.DISCORD_GUILD_ID;
  if (discordBotConfigured !== discordGuildConfigured) {
    errors.push(
      "DISCORD_BOT_TOKEN and DISCORD_GUILD_ID must either both be set or both be unset",
    );
  }

  for (const key of [
    "DISCORD_WEBHOOK_URL",
    "DISCORD_INHOUSE_WEBHOOK_URL",
    "DISCORD_INHOUSE_ALERT_WEBHOOK_URL",
  ]) {
    const value = env[key];
    if (value && !normalizeDiscordWebhookUrl(value)) {
      errors.push(
        `${key} must be a canonical HTTPS Discord incoming-webhook URL with no credentials, port, query, fragment, or extra path`,
      );
    }
  }

  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) try {
  if (!productionEnvironmentRequired(process.env)) {
    console.log(
      `validate-prod-env: VERCEL_ENV=${process.env.VERCEL_ENV ?? "(unset)"} — production validation skipped`,
    );
  } else {
    const errors = validateProductionEnv(process.env);
    if (errors.length > 0) {
      console.error("Production environment validation failed:");
      for (const error of errors) console.error(`  - ${error}`);
      process.exitCode = 1;
    } else {
      console.log("Production environment validation passed.");
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
