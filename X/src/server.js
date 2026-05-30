import "dotenv/config";
import http from "node:http";
import fs from "node:fs/promises";
import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "data");
const DRAFTS_DIR = path.join(DATA_DIR, "drafts");
const ENV_PATH = path.join(ROOT, ".env");
const ENV_EXAMPLE_PATH = path.join(ROOT, ".env.example");
const PORT = Number(process.env.UI_PORT ?? 8787);
const CHANNELS = {
  x: { label: "X", mode: "live" },
  bluesky: { label: "Bluesky", mode: "live" },
  mastodon: { label: "Mastodon", mode: "live" },
  telegram: { label: "Telegram", mode: "live" },
  discord: { label: "Discord", mode: "live" },
  linkedin: { label: "LinkedIn", mode: "manual" },
  threads: { label: "Threads", mode: "manual" },
  instagram: { label: "Instagram", mode: "manual" },
  facebook: { label: "Facebook", mode: "manual" },
  youtube: { label: "YouTube Community", mode: "manual" },
  reddit: { label: "Reddit", mode: "manual" },
  tiktok: { label: "TikTok", mode: "manual" },
};

let autoProcess = null;
let autoLog = "";

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host}`);

    if (url.pathname === "/api/status" && request.method === "GET") {
      return json(response, await getStatus());
    }

    if (url.pathname === "/api/config" && request.method === "GET") {
      return json(response, { config: await getConfigForUi() });
    }

    if (url.pathname === "/api/config" && request.method === "PATCH") {
      const body = await readJson(request);
      await saveConfigFromUi(body);
      return json(response, { config: await getConfigForUi(), status: await getStatus() });
    }

    if (url.pathname === "/api/drafts" && request.method === "GET") {
      return json(response, { drafts: await loadDraftsForUi() });
    }

    if (url.pathname === "/api/generate" && request.method === "POST") {
      const body = await readJson(request);
      const count = Math.min(20, Math.max(1, Number(body.count ?? 10)));
      const args = ["generate", "--count", String(count)];
      if (body.topic) args.push("--topic", String(body.topic));
      const result = await runCli(args);
      return json(response, { ...result, drafts: await loadDraftsForUi(), status: await getStatus() });
    }

    if (url.pathname === "/api/once" && request.method === "POST") {
      const body = await readJson(request);
      const args = ["once"];
      if (body.topic) args.push("--topic", String(body.topic));
      if (body.platform) args.push("--platform", String(body.platform));
      if (body.dryRun) args.push("--dry-run");
      const result = await runCli(args);
      return json(response, { ...result, drafts: await loadDraftsForUi(), status: await getStatus() });
    }

    if (url.pathname === "/api/approve" && request.method === "POST") {
      const body = await readJson(request);
      const args = body.all ? ["approve", "--all"] : ["approve", requiredId(body.id)];
      if (body.platform) args.push("--platform", String(body.platform));
      const result = await runCli(args);
      return json(response, { ...result, drafts: await loadDraftsForUi(), status: await getStatus() });
    }

    if (url.pathname === "/api/publish" && request.method === "POST") {
      const body = await readJson(request);
      const args = ["post"];
      if (body.id) args.push(String(body.id));
      args.push("--limit", String(Math.min(20, Math.max(1, Number(body.limit ?? 1)))));
      if (body.platform) args.push("--platform", String(body.platform));
      if (body.dryRun) args.push("--dry-run");
      if (body.allowDrafts) args.push("--allow-drafts");
      const result = await runCli(args);
      return json(response, { ...result, drafts: await loadDraftsForUi(), status: await getStatus() });
    }

    if (url.pathname === "/api/auto/start" && request.method === "POST") {
      const body = await readJson(request);
      startAutoProcess(body);
      return json(response, { auto: autoStatus(), status: await getStatus() });
    }

    if (url.pathname === "/api/auto/stop" && request.method === "POST") {
      stopAutoProcess();
      return json(response, { auto: autoStatus(), status: await getStatus() });
    }

    if (url.pathname === "/api/auto" && request.method === "GET") {
      return json(response, { auto: autoStatus() });
    }

    const draftAction = url.pathname.match(/^\/api\/drafts\/([^/]+)\/(approve|publish)$/);
    if (draftAction && request.method === "POST") {
      const [, rawId, action] = draftAction;
      const body = await readJson(request);
      const id = decodeURIComponent(rawId);
      const args = action === "approve" ? ["approve", id] : ["post", id, "--limit", "1"];
      if (body.platform) args.push("--platform", String(body.platform));
      if (action === "publish" && body.dryRun) args.push("--dry-run");
      const result = await runCli(args);
      return json(response, { ...result, drafts: await loadDraftsForUi(), status: await getStatus() });
    }

    const draftEdit = url.pathname.match(/^\/api\/drafts\/([^/]+)$/);
    if (draftEdit && request.method === "PATCH") {
      const id = decodeURIComponent(draftEdit[1]);
      const body = await readJson(request);
      const draft = await updateDraft(id, body);
      return json(response, { draft, drafts: await loadDraftsForUi(), status: await getStatus() });
    }

    if (url.pathname === "/file" && request.method === "GET") {
      return serveDataFile(response, url.searchParams.get("path"));
    }

    return serveStatic(response, url.pathname);
  } catch (error) {
    return json(response, { error: error.message }, 500);
  }
});

server.listen(PORT, () => {
  console.log(`X automation dashboard: http://localhost:${PORT}`);
});

async function getStatus() {
  const drafts = await loadDrafts();
  const todayKey = localDateKey();
  const today = drafts.filter((draft) => localDateKey(new Date(draft.createdAt)) === todayKey);

  return {
    counts: countByStatus(drafts),
    todayCounts: countByStatus(today),
    settings: {
      postsPerDay: Number(process.env.POSTS_PER_DAY ?? 10),
      startHour: Number(process.env.START_HOUR ?? 8),
      endHour: Number(process.env.END_HOUR ?? 22),
      requireApproval: envBool("REQUIRE_APPROVAL", true),
      autoPost: envBool("AUTO_POST", false),
      generateImages: envBool("GENERATE_IMAGES", true),
      uiPort: PORT,
      channels: normalizeChannels(
        process.env.TARGET_CHANNELS ||
          "x,bluesky,mastodon,telegram,discord,linkedin,threads,instagram,facebook,youtube,reddit,tiktok",
      ),
    },
    credentials: {
      openai: Boolean(process.env.OPENAI_API_KEY),
      x: Boolean(
        process.env.X_APP_KEY &&
          process.env.X_APP_SECRET &&
          process.env.X_ACCESS_TOKEN &&
          process.env.X_ACCESS_SECRET,
      ),
      bluesky: Boolean(process.env.BLUESKY_HANDLE && process.env.BLUESKY_APP_PASSWORD),
      mastodon: Boolean(process.env.MASTODON_INSTANCE_URL && process.env.MASTODON_ACCESS_TOKEN),
      telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
      discord: Boolean(process.env.DISCORD_WEBHOOK_URL),
      linkedin: true,
      threads: true,
      instagram: true,
      facebook: true,
      youtube: true,
      reddit: true,
      tiktok: true,
    },
    auto: autoStatus(),
  };
}

async function getConfigForUi() {
  const env = await readEnvFile();
  const value = (name, fallback = "") => env[name] ?? process.env[name] ?? fallback;
  const secret = (name) => Boolean(env[name] ?? process.env[name]);

  return {
    OPENAI_API_KEY: secret("OPENAI_API_KEY") ? "saved" : "",
    X_APP_KEY: secret("X_APP_KEY") ? "saved" : "",
    X_APP_SECRET: secret("X_APP_SECRET") ? "saved" : "",
    X_ACCESS_TOKEN: secret("X_ACCESS_TOKEN") ? "saved" : "",
    X_ACCESS_SECRET: secret("X_ACCESS_SECRET") ? "saved" : "",
    BLUESKY_HANDLE: value("BLUESKY_HANDLE", ""),
    BLUESKY_APP_PASSWORD: secret("BLUESKY_APP_PASSWORD") ? "saved" : "",
    BLUESKY_SERVICE: value("BLUESKY_SERVICE", "https://bsky.social"),
    MASTODON_INSTANCE_URL: value("MASTODON_INSTANCE_URL", ""),
    MASTODON_ACCESS_TOKEN: secret("MASTODON_ACCESS_TOKEN") ? "saved" : "",
    MASTODON_VISIBILITY: value("MASTODON_VISIBILITY", "public"),
    TELEGRAM_BOT_TOKEN: secret("TELEGRAM_BOT_TOKEN") ? "saved" : "",
    TELEGRAM_CHAT_ID: value("TELEGRAM_CHAT_ID", ""),
    DISCORD_WEBHOOK_URL: secret("DISCORD_WEBHOOK_URL") ? "saved" : "",
    OPENAI_TEXT_MODEL: value("OPENAI_TEXT_MODEL", "gpt-5.4-mini"),
    OPENAI_IMAGE_MODEL: value("OPENAI_IMAGE_MODEL", "gpt-image-1-mini"),
    GENERATE_IMAGES: value("GENERATE_IMAGES", "true"),
    IMAGE_SIZE: value("IMAGE_SIZE", "1024x1024"),
    POSTS_PER_DAY: value("POSTS_PER_DAY", "10"),
    START_HOUR: value("START_HOUR", "8"),
    END_HOUR: value("END_HOUR", "22"),
    REQUIRE_APPROVAL: value("REQUIRE_APPROVAL", "true"),
    AUTO_POST: value("AUTO_POST", "false"),
    TARGET_CHANNELS: value(
      "TARGET_CHANNELS",
      "x,bluesky,mastodon,telegram,discord,linkedin,threads,instagram,facebook,youtube,reddit,tiktok",
    ),
    BRAND_VOICE: value("BRAND_VOICE", "clear, practical, builder-in-public, optimistic but not hypey"),
    CONTENT_TOPICS: value(
      "CONTENT_TOPICS",
      "AI agents,developer tools,Web3 project notes,shipping small projects,vibe coding,product experiments,automation workflows,frontend development,open source lessons,founder engineering",
    ),
    DEFAULT_HASHTAGS: value("DEFAULT_HASHTAGS", "#AI,#BuildInPublic,#Web3,#DevTools"),
    UI_PORT: value("UI_PORT", "8787"),
  };
}

async function saveConfigFromUi(updates) {
  const existing = await readEnvFile();
  const allowed = [
    "OPENAI_API_KEY",
    "OPENAI_TEXT_MODEL",
    "OPENAI_IMAGE_MODEL",
    "GENERATE_IMAGES",
    "IMAGE_SIZE",
    "X_APP_KEY",
    "X_APP_SECRET",
    "X_ACCESS_TOKEN",
    "X_ACCESS_SECRET",
    "BLUESKY_HANDLE",
    "BLUESKY_APP_PASSWORD",
    "BLUESKY_SERVICE",
    "MASTODON_INSTANCE_URL",
    "MASTODON_ACCESS_TOKEN",
    "MASTODON_VISIBILITY",
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_CHAT_ID",
    "DISCORD_WEBHOOK_URL",
    "POSTS_PER_DAY",
    "START_HOUR",
    "END_HOUR",
    "REQUIRE_APPROVAL",
    "AUTO_POST",
    "TARGET_CHANNELS",
    "BRAND_VOICE",
    "CONTENT_TOPICS",
    "DEFAULT_HASHTAGS",
    "UI_PORT",
  ];
  const secretKeys = new Set([
    "OPENAI_API_KEY",
    "X_APP_KEY",
    "X_APP_SECRET",
    "X_ACCESS_TOKEN",
    "X_ACCESS_SECRET",
    "BLUESKY_APP_PASSWORD",
    "MASTODON_ACCESS_TOKEN",
    "TELEGRAM_BOT_TOKEN",
    "DISCORD_WEBHOOK_URL",
  ]);

  for (const key of allowed) {
    if (!Object.hasOwn(updates, key)) continue;
    const rawValue = String(updates[key] ?? "").trim();
    if (secretKeys.has(key) && !rawValue) continue;
    existing[key] = rawValue;
    process.env[key] = rawValue;
  }

  const lines = allowed.map((key) => `${key}=${formatEnvValue(existing[key] ?? "")}`);
  await fs.writeFile(ENV_PATH, `${lines.join("\n")}\n`);
}

async function loadDraftsForUi() {
  const drafts = await loadDrafts();
  return drafts
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((draft) => ({
      ...ensureUiDraftShape(draft),
      imageUrl: draft.imagePath ? `/file?path=${encodeURIComponent(draft.imagePath)}` : null,
      _filePath: undefined,
    }));
}

async function loadDrafts() {
  const files = await walkJsonFiles(DRAFTS_DIR);
  const drafts = [];

  for (const file of files) {
    try {
      drafts.push({ ...(await readJsonFile(file)), _filePath: file });
    } catch (error) {
      console.warn(`Skipping unreadable draft ${file}: ${error.message}`);
    }
  }

  return drafts;
}

async function updateDraft(id, changes) {
  const draft = await findDraft(id);
  const editable = ["text", "topic", "imagePrompt", "altText"];
  for (const key of editable) {
    if (Object.hasOwn(changes, key)) {
      draft[key] = String(changes[key] ?? "").trim();
    }
  }

  if (changes.platforms && typeof changes.platforms === "object") {
    draft.platforms ??= {};
    for (const [platform, platformChanges] of Object.entries(changes.platforms)) {
      if (!CHANNELS[platform] || !platformChanges || typeof platformChanges !== "object") continue;
      draft.platforms[platform] ??= { status: "draft", text: draft.text };
      if (Object.hasOwn(platformChanges, "text")) {
        draft.platforms[platform].text = String(platformChanges.text ?? "").trim();
      }
    }
  }

  if (Object.hasOwn(changes, "status")) {
    const status = String(changes.status);
    if (!["draft", "approved"].includes(status)) {
      throw new Error("Status can only be changed to draft or approved from the UI.");
    }
    draft.status = status;
  }

  draft.updatedAt = new Date().toISOString();
  const { _filePath, ...serializable } = draft;
  await fs.writeFile(_filePath, `${JSON.stringify(serializable, null, 2)}\n`);
  return {
    ...serializable,
    imageUrl: serializable.imagePath ? `/file?path=${encodeURIComponent(serializable.imagePath)}` : null,
  };
}

async function findDraft(id) {
  const matches = (await loadDrafts()).filter((draft) => draft.id === id || draft.id.startsWith(id));
  if (matches.length === 0) throw new Error(`Draft not found: ${id}`);
  if (matches.length > 1) throw new Error(`More than one draft matches: ${id}`);
  return matches[0];
}

function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["src/index.js", ...args], {
      cwd: ROOT,
      env: process.env,
      shell: false,
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    child.on("error", reject);
    child.on("close", (code) => {
      const result = { code, stdout: stdout.trim(), stderr: stderr.trim() };
      if (code === 0) resolve(result);
      else reject(new Error(result.stderr || result.stdout || `Command failed with exit code ${code}`));
    });
  });
}

function startAutoProcess(options = {}) {
  if (autoProcess) {
    throw new Error("Daily automation is already running.");
  }

  const args = ["src/index.js", "auto"];
  if (options.topic) args.push("--topic", String(options.topic));
  if (options.platform) args.push("--platform", String(options.platform));
  if (options.dryRun) args.push("--dry-run");

  autoLog = "Starting daily automation...\n";
  autoProcess = spawn(process.execPath, args, {
    cwd: ROOT,
    env: process.env,
    shell: false,
    windowsHide: true,
  });

  autoProcess.stdout.on("data", (chunk) => appendAutoLog(chunk));
  autoProcess.stderr.on("data", (chunk) => appendAutoLog(chunk));
  autoProcess.on("close", (code) => {
    appendAutoLog(`Daily automation stopped with exit code ${code}.\n`);
    autoProcess = null;
  });
  autoProcess.on("error", (error) => {
    appendAutoLog(`Daily automation error: ${error.message}\n`);
    autoProcess = null;
  });
}

function stopAutoProcess() {
  if (!autoProcess) return;
  appendAutoLog("Stopping daily automation...\n");
  autoProcess.kill();
  autoProcess = null;
}

function autoStatus() {
  return {
    running: Boolean(autoProcess),
    pid: autoProcess?.pid ?? null,
    log: autoLog.trim(),
  };
}

function appendAutoLog(chunk) {
  autoLog += chunk.toString();
  autoLog = autoLog.slice(-8000);
}

async function serveStatic(response, urlPath) {
  const pathname = urlPath === "/" ? "/index.html" : urlPath;
  const filePath = path.resolve(PUBLIC_DIR, `.${decodeURIComponent(pathname)}`);

  if (!isInside(PUBLIC_DIR, filePath) || !existsSync(filePath)) {
    return notFound(response);
  }

  response.writeHead(200, { "Content-Type": contentType(filePath) });
  createReadStream(filePath).pipe(response);
}

function serveDataFile(response, requestPath) {
  if (!requestPath) return notFound(response);

  const filePath = path.resolve(ROOT, requestPath);
  if (!isInside(DATA_DIR, filePath) || !existsSync(filePath)) {
    return notFound(response);
  }

  response.writeHead(200, { "Content-Type": contentType(filePath), "Cache-Control": "no-store" });
  createReadStream(filePath).pipe(response);
}

async function walkJsonFiles(dir) {
  if (!existsSync(dir)) return [];

  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) return walkJsonFiles(fullPath);
      if (entry.isFile() && entry.name.endsWith(".json")) return [fullPath];
      return [];
    }),
  );

  return files.flat();
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) body += chunk;
  if (!body.trim()) return {};
  return JSON.parse(body);
}

async function readJsonFile(filePath) {
  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

async function readEnvFile() {
  if (!existsSync(ENV_PATH) && existsSync(ENV_EXAMPLE_PATH)) {
    await fs.copyFile(ENV_EXAMPLE_PATH, ENV_PATH);
  }

  if (!existsSync(ENV_PATH)) return {};

  const content = await fs.readFile(ENV_PATH, "utf8");
  const env = {};

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const equalsIndex = line.indexOf("=");
    if (equalsIndex === -1) continue;
    const key = line.slice(0, equalsIndex).trim();
    const value = line.slice(equalsIndex + 1).trim();
    env[key] = unquoteEnvValue(value);
  }

  return env;
}

function requiredId(id) {
  if (!id) throw new Error("Draft id is required.");
  return String(id);
}

function json(response, body, status = 200) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function notFound(response) {
  response.writeHead(404, { "Content-Type": "text/plain" });
  response.end("Not found");
}

function contentType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".html") return "text/html; charset=utf-8";
  if (extension === ".css") return "text/css; charset=utf-8";
  if (extension === ".js") return "text/javascript; charset=utf-8";
  if (extension === ".json") return "application/json; charset=utf-8";
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".webp") return "image/webp";
  if (extension === ".gif") return "image/gif";
  if (extension === ".svg") return "image/svg+xml";
  return "image/png";
}

function countByStatus(drafts) {
  return drafts.reduce(
    (counts, draft) => {
      counts[draft.status] = (counts[draft.status] ?? 0) + 1;
      return counts;
    },
    { draft: 0, approved: 0, published: 0 },
  );
}

function ensureUiDraftShape(draft) {
  draft.platforms ??= {};
  for (const platform of Object.keys(CHANNELS)) {
    draft.platforms[platform] ??= {
      status: draft.status === "approved" ? "approved" : "draft",
      text: manualText(draft, platform),
    };
    draft.platforms[platform].text ||= manualText(draft, platform);
    draft.platforms[platform].status ||= "draft";
  }
  return draft;
}

function manualText(draft, platform) {
  if (platform === "linkedin") {
    const topic = draft.topic ? `\n\nTopic: ${draft.topic}` : "";
    return `${draft.text || ""}${topic}\n\nWhat I am watching: practical utility, shipping velocity, and clearer builder workflows.`;
  }
  if (platform === "instagram" || platform === "tiktok") {
    return `${draft.text || ""}\n\n#AI #BuildInPublic #DevTools`;
  }
  if (platform === "youtube") {
    return `${draft.text || ""}\n\nWhat are you building this week?`;
  }
  if (platform === "reddit") {
    return `${draft.text || ""}\n\nContext: ${draft.topic || "builder notes"}`;
  }
  return draft.text || "";
}

function normalizeChannels(value) {
  return String(value)
    .split(",")
    .map((channel) => channel.trim().toLowerCase())
    .filter((channel) => CHANNELS[channel]);
}

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function envBool(name, fallback) {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  return ["1", "true", "yes", "on"].includes(value);
}

function formatEnvValue(value) {
  const text = String(value ?? "");
  if (!text || /[\s#"'`]/.test(text)) {
    return JSON.stringify(text);
  }
  return text;
}

function unquoteEnvValue(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
}
