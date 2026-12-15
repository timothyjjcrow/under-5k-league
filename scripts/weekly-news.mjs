// Standalone Node CLI. Copy this file to the writer's Mac without the repo.
// node weekly-news.mjs <us|eu> <check|report|publish|deliver>
// Only publish takes input, a single article JSON object on stdin.
import { createPrivateKey, sign } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function signingKey(region) {
  const path = join(homedir(), "ggd2l-secrets", `weekly-news-${region}.pem`);
  // Inspect and read the same descriptor. Never loosen permissions or
  // follow a key-file symlink.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.size > 4096 || file.uid !== process.getuid() ||
        (file.mode & 0o777) !== 0o600) throw new Error();
    const pem = readFileSync(fd, "utf8");
    if (!pem.startsWith("-----BEGIN PRIVATE KEY-----")) throw new Error();
    const key = createPrivateKey({ key: pem, format: "pem", type: "pkcs8" });
    if (key.asymmetricKeyType !== "ed25519") throw new Error();
    return key;
  } finally {
    closeSync(fd);
  }
}

async function readArticle(input) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of input) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 64 * 1024) throw new Error();
    chunks.push(Buffer.from(chunk));
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  const article = JSON.parse(text);
  const fields = ["edition", "revision", "title", "body"];
  if (!article || typeof article !== "object" || Array.isArray(article) ||
      Object.keys(article).length !== fields.length + 1 ||
      !fields.every((name) => typeof article[name] === "string" && article[name].trim()) ||
      !Array.isArray(article.sources) || !article.sources.every((id) => typeof id === "string")) {
    throw new Error();
  }
  return article;
}

/**
 * @param {string[]} args
 * @param {AsyncIterable<string | Uint8Array>} [input]
 */
export async function runWeeklyNews(args, input = process.stdin) {
  const [region, action] = args;
  if (args.length !== 2 || !["us", "eu"].includes(region) ||
      !["check", "report", "publish", "deliver"].includes(action)) {
    return { ok: false, error: "USAGE", usage: "node weekly-news.mjs <us|eu> <check|report|publish|deliver>" };
  }
  // Report only fixed failure codes. Parser and transport exceptions can
  // include snippets of the article, key paths or request credentials.
  let error = "INVALID_ARTICLE";
  try {
    const article = action === "publish" ? await readArticle(input) : undefined;
    error = "SIGNING_KEY_UNAVAILABLE";
    const key = signingKey(region);
    const body = JSON.stringify({ region, issuedAt: Date.now(), action, article });
    const signature = sign(null, Buffer.from(body, "utf8"), key).toString("base64url");
    error = "REQUEST_FAILED";
    const response = await fetch(`https://${region}.ggd2l.com/api/weekly-news`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
      headers: {
        "content-type": "application/json",
        authorization: `WeeklyNews ${signature}`,
      },
      body,
    });
    if (!response.ok) return { ok: false, error: "HTTP_ERROR", status: response.status };
    error = "INVALID_RESPONSE";
    const result = await response.json();
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error();
    return result;
  } catch {
    return { ok: false, error };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await runWeeklyNews(process.argv.slice(2));
  process.stdout.write(JSON.stringify(result) + "\n");
  if (result.ok === false) process.exitCode = 1;
}
