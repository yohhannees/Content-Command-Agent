import "dotenv/config";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import OpenAI from "openai";
import { BskyAgent } from "@atproto/api";
import { TwitterApi } from "twitter-api-v2";

const ROOT = process.cwd();
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "data");
const DRAFTS_DIR = path.join(DATA_DIR, "drafts");
const MEDIA_DIR = path.join(DATA_DIR, "media");

const CHANNELS = {
  x: { label: "X", maxLength: 280, mode: "live" },
  bluesky: { label: "Bluesky", maxLength: 300, mode: "live" },
  mastodon: { label: "Mastodon", maxLength: 500, mode: "live" },
  telegram: { label: "Telegram", maxLength: 1000, mode: "live" },
  discord: { label: "Discord", maxLength: 2000, mode: "live" },
  linkedin: { label: "LinkedIn", maxLength: 1300, mode: "manual" },
  threads: { label: "Threads", maxLength: 500, mode: "manual" },
  instagram: { label: "Instagram", maxLength: 2200, mode: "manual" },
  facebook: { label: "Facebook", maxLength: 5000, mode: "manual" },
  youtube: { label: "YouTube Community", maxLength: 1500, mode: "manual" },
  reddit: { label: "Reddit", maxLength: 4000, mode: "manual" },
  tiktok: { label: "TikTok", maxLength: 2200, mode: "manual" },
};

const DEFAULT_TOPICS = [
  "AI agents",
  "developer tools",
  "Web3 project notes",
  "shipping small projects",
  "vibe coding",
  "product experiments",
  "automation workflows",
  "frontend development",
  "open source lessons",
  "founder engineering",
];

const DEFAULT_ANGLES = [
  "a practical lesson from building",
  "a small workflow improvement",
  "a sharp observation for builders",
  "a note about shipping faster without getting sloppy",
  "a useful mental model for early project development",
  "a calm take on hype versus real utility",
];

const CONFIG = {
  textModel: envString("OPENAI_TEXT_MODEL", "gpt-5.4-mini"),
  imageModel: envString("OPENAI_IMAGE_MODEL", "gpt-image-1-mini"),
  generateImages: envBool("GENERATE_IMAGES", true),
  imageSize: envString("IMAGE_SIZE", "1024x1024"),
  postsPerDay: envNumber("POSTS_PER_DAY", 10),
  startHour: envNumber("START_HOUR", 8),
  endHour: envNumber("END_HOUR", 22),
  requireApproval: envBool("REQUIRE_APPROVAL", true),
  autoPost: envBool("AUTO_POST", false),
  brandVoice: envString(
    "BRAND_VOICE",
    "clear, practical, builder-in-public, optimistic but not hypey",
  ),
  topics: envList("CONTENT_TOPICS", DEFAULT_TOPICS),
  hashtags: envList("DEFAULT_HASHTAGS", ["#AI", "#BuildInPublic", "#Web3", "#DevTools"]),
  channels: normalizeChannels(
    envList("TARGET_CHANNELS", [
      "x",
      "bluesky",
      "mastodon",
      "telegram",
      "discord",
      "linkedin",
      "threads",
      "instagram",
      "facebook",
      "youtube",
      "reddit",
      "tiktok",
    ]),
  ),
};

async function main() {
  const { command, options } = parseArgs(process.argv);

  switch (command) {
    case "generate":
      await generateCommand(options);
      break;
    case "approve":
      await approveCommand(options);
      break;
    case "post":
    case "publish":
      await postCommand(options);
      break;
    case "once":
      await onceCommand(options);
      break;
    case "auto":
      await autoCommand(options);
      break;
    case "status":
      await statusCommand();
      break;
    case "help":
    default:
      printHelp();
      break;
  }
}

async function generateCommand(options) {
  const count = Number(options.count ?? CONFIG.postsPerDay);
  await ensureDirs();

  const drafts = [];
  for (let i = 0; i < count; i += 1) {
    const draft = await createDraft({ requestedTopic: options.topic });
    drafts.push(draft);
    console.log(`created draft ${draft.id}: ${draft.text}`);
  }

  console.log(`\ncreated ${drafts.length} draft(s) in ${relativePath(todayDraftDir())}`);
}

async function approveCommand(options) {
  const drafts = await loadDrafts();
  const draftId = options._[0];
  const channels = resolveChannels(options.platform ?? options.channel ?? "all", { includeManual: true });
  const candidates = drafts.filter((draft) => {
    if (options.all) return draft.status === "draft" || draft.status === "approved";
    return (draft.status === "draft" || draft.status === "approved") && (draft.id === draftId || draft.id.startsWith(draftId ?? ""));
  });

  if (!options.all && !draftId) {
    throw new Error("Pass a draft id or use --all.");
  }

  if (candidates.length === 0) {
    console.log("No matching draft posts to approve.");
    return;
  }

  for (const draft of candidates) {
    ensureDraftShape(draft);
    for (const channel of channels) {
      if (draft.platforms[channel]) draft.platforms[channel].status = "approved";
    }
    syncDraftStatus(draft);
    draft.approvedAt = new Date().toISOString();
    await writeDraft(draft._filePath, draft);
    console.log(`approved ${draft.id} for ${channels.join(", ")}`);
  }
}

async function postCommand(options) {
  const limit = Number(options.limit ?? 1);
  const dryRun = Boolean(options.dryRun);
  const allowDrafts = Boolean(options.allowDrafts);
  const draftId = options._[0];
  const channels = resolveChannels(options.platform ?? options.channel ?? "x", { includeManual: true });
  const drafts = await loadDrafts();
  const candidates = drafts
    .filter((draft) => !draftId || draft.id === draftId || draft.id.startsWith(draftId))
    .filter((draft) => channels.some((channel) => canPublish(draft, channel, allowDrafts)))
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .slice(0, limit);

  if (candidates.length === 0) {
    console.log(draftId ? `No matching approved draft to post: ${draftId}` : "No approved drafts to post.");
    return;
  }

  for (const draft of candidates) {
    for (const channel of channels) {
      if (canPublish(draft, channel, allowDrafts)) {
        await publishDraft(draft, { channel, dryRun });
      }
    }
  }
}

async function onceCommand(options) {
  await ensureDirs();
  const draft = await createDraft({ requestedTopic: options.topic });
  const channels = resolveChannels(options.platform ?? options.channel ?? "x", { includeManual: true });
  console.log(`created draft ${draft.id}: ${draft.text}`);

  if (CONFIG.autoPost && !CONFIG.requireApproval) {
    for (const channel of channels) {
      await publishDraft(draft, { channel, dryRun: Boolean(options.dryRun) });
    }
    return;
  }

  console.log("saved as draft. Set AUTO_POST=true and REQUIRE_APPROVAL=false to publish automatically.");
}

async function autoCommand(options) {
  await ensureDirs();
  const channels = resolveChannels(options.platform ?? options.channel ?? "x");

  console.log(`automation running: target ${CONFIG.postsPerDay} post(s)/day`);
  console.log(`channels: ${channels.join(", ")}`);
  console.log(`active window: ${CONFIG.startHour}:00 to ${CONFIG.endHour}:00`);
  console.log(`live posting: ${CONFIG.autoPost && !CONFIG.requireApproval ? "on" : "off"}`);

  while (true) {
    const todayCount = await countTodayCreatedDrafts();
    const now = new Date();

    if (todayCount >= CONFIG.postsPerDay) {
      const waitMs = msUntilNextStart(now);
      console.log(`daily target reached (${todayCount}/${CONFIG.postsPerDay}). next check in ${formatMs(waitMs)}.`);
      await sleep(waitMs);
      continue;
    }

    if (!isInsideActiveWindow(now)) {
      const waitMs = msUntilNextStart(now);
      console.log(`outside active window. next check in ${formatMs(waitMs)}.`);
      await sleep(waitMs);
      continue;
    }

    try {
      const draft = await createDraft({ requestedTopic: options.topic });
      console.log(`created ${draft.id}: ${draft.text}`);

      if (CONFIG.autoPost && !CONFIG.requireApproval) {
        for (const channel of channels) {
          await publishDraft(draft, { channel, dryRun: Boolean(options.dryRun) });
        }
      } else {
        console.log("kept as draft because live posting is disabled.");
      }
    } catch (error) {
      console.error(`automation error: ${error.message}`);
    }

    await sleep(msBetweenDailyPosts());
  }
}

async function statusCommand() {
  const drafts = await loadDrafts();
  const todayKey = localDateKey();
  const today = drafts.filter((draft) => localDateKey(new Date(draft.createdAt)) === todayKey);
  const counts = countByStatus(drafts);
  const todayCounts = countByStatus(today);

  console.log("all drafts:", formatCounts(counts));
  console.log("today:", formatCounts(todayCounts));
  console.log(`channels: ${CONFIG.channels.join(", ")}`);
  console.log(`data dir: ${relativePath(DATA_DIR)}`);
  console.log(`approval required: ${CONFIG.requireApproval}`);
  console.log(`auto post enabled: ${CONFIG.autoPost}`);
}

async function createDraft({ requestedTopic } = {}) {
  assertEnv("OPENAI_API_KEY", "OpenAI generation needs OPENAI_API_KEY in .env.");

  const existingDrafts = await loadDrafts();
  const recentTexts = existingDrafts
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 25)
    .map((draft) => draft.text);

  const topic = requestedTopic ?? pickFrom(CONFIG.topics, existingDrafts.length);
  const angle = pickFrom(DEFAULT_ANGLES, existingDrafts.length);
  const generated = await generatePostCopy({ topic, angle, recentTexts });
  const id = `${dateStamp()}-${slug(generated.topic || topic)}`;

  let imagePath = null;
  if (CONFIG.generateImages) {
    imagePath = await generateImage(generated.imagePrompt, id);
  }

  const draft = {
    id,
    status: "draft",
    createdAt: new Date().toISOString(),
    topic: generated.topic || topic,
    angle,
    text: generated.text,
    imagePrompt: generated.imagePrompt,
    altText: generated.altText,
    imagePath,
    madeWithAI: Boolean(imagePath),
    model: CONFIG.textModel,
    imageModel: imagePath ? CONFIG.imageModel : null,
  };

  ensureDraftShape(draft);

  const filePath = path.join(todayDraftDir(), `${id}.json`);
  await writeDraft(filePath, draft);
  return { ...draft, _filePath: filePath };
}

async function generatePostCopy({ topic, angle, recentTexts }) {
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const system = [
    "You write concise, original social posts for a technical builder account.",
    "The voice is practical, specific, and human.",
    "Avoid engagement bait, fake urgency, unsupported claims, investment advice, price predictions, and generic hype.",
    "Never pretend to have built or tested a specific product unless the prompt says so.",
    "Return only valid JSON with these keys: text, imagePrompt, altText, topic.",
  ].join(" ");

  const user = [
    `Brand voice: ${CONFIG.brandVoice}.`,
    `Topic: ${topic}.`,
    `Angle: ${angle}.`,
    `Optional hashtags to use naturally: ${CONFIG.hashtags.join(", ")}.`,
    "Create one standalone post under 250 characters that works on X, Bluesky, and Mastodon.",
    "Use at most two hashtags.",
    "No links.",
    "Make the image prompt square, clean, original, and suitable for a tech builder account.",
    "The image should not include readable text, logos, famous people, coin price charts, or brand marks.",
    "Alt text should be under 160 characters.",
    recentTexts.length ? `Avoid repeating these recent posts: ${JSON.stringify(recentTexts)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const response = await client.responses.create({
    model: CONFIG.textModel,
    input: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });

  const output = extractResponseText(response);
  const parsed = parseJsonObject(output);

  return {
    text: normalizePostText(parsed.text),
    imagePrompt: String(parsed.imagePrompt || parsed.image_prompt || "").trim(),
    altText: String(parsed.altText || parsed.alt_text || "").trim(),
    topic: String(parsed.topic || topic).trim(),
  };
}

async function generateImage(prompt, id) {
  if (!prompt) {
    throw new Error("The model did not return an image prompt.");
  }

  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const request = {
    model: CONFIG.imageModel,
    prompt,
    size: CONFIG.imageSize,
    n: 1,
  };

  if (CONFIG.imageModel.toLowerCase().includes("dall-e")) {
    request.response_format = "b64_json";
  }

  const response = await client.images.generate(request);
  const image = response.data?.[0];

  if (!image) {
    throw new Error("OpenAI did not return an image.");
  }

  const bytes = image.b64_json ? Buffer.from(image.b64_json, "base64") : await fetchBytes(image.url);

  const dir = todayMediaDir();
  await fs.mkdir(dir, { recursive: true });

  const filePath = path.join(dir, `${id}.png`);
  await fs.writeFile(filePath, bytes);
  return relativePath(filePath);
}

async function publishDraft(draft, { channel = "x", dryRun = false } = {}) {
  ensureDraftShape(draft);
  if (!CHANNELS[channel]) throw new Error(`Unknown channel: ${channel}`);

  if (CHANNELS[channel].mode === "manual") {
    await exportManualChannel(draft, channel, { dryRun });
  } else if (channel === "x") {
    await publishToX(draft, { dryRun });
  } else if (channel === "bluesky") {
    await publishToBluesky(draft, { dryRun });
  } else if (channel === "mastodon") {
    await publishToMastodon(draft, { dryRun });
  } else if (channel === "telegram") {
    await publishToTelegram(draft, { dryRun });
  } else if (channel === "discord") {
    await publishToDiscord(draft, { dryRun });
  }

  if (dryRun) return;
  syncDraftStatus(draft);
  await writeDraft(draft._filePath, draft);
}

async function publishToX(draft, { dryRun = false } = {}) {
  const text = textForChannel(draft, "x");
  const payload = { text };
  const imageAbsPath = imagePathForDraft(draft);

  if (dryRun) {
    console.log(`[dry-run:x] would publish ${draft.id}: ${text}`);
    if (imageAbsPath) console.log(`[dry-run:x] image: ${relativePath(imageAbsPath)}`);
    return;
  }

  assertXEnv();

  const client = new TwitterApi({
    appKey: process.env.X_APP_KEY,
    appSecret: process.env.X_APP_SECRET,
    accessToken: process.env.X_ACCESS_TOKEN,
    accessSecret: process.env.X_ACCESS_SECRET,
  }).readWrite;

  if (imageAbsPath) {
    const mediaBuffer = await fs.readFile(imageAbsPath);
    const mediaId = await client.v2.uploadMedia(mediaBuffer, {
      media_type: mimeTypeForPath(imageAbsPath),
      media_category: "tweet_image",
    });
    payload.media = { media_ids: [mediaId] };

    if (draft.altText) {
      await addXAltText(client, mediaId, draft.altText);
    }

    if (draft.madeWithAI) {
      payload.made_with_ai = true;
    }
  }

  const response = await client.v2.post("tweets", payload);
  setChannelPublished(draft, "x", { id: response.data?.id ?? null });
  console.log(`published ${draft.id} to X${response.data?.id ? ` as ${response.data.id}` : ""}`);
}

async function publishToBluesky(draft, { dryRun = false } = {}) {
  const text = textForChannel(draft, "bluesky");
  const imageAbsPath = imagePathForDraft(draft);

  if (dryRun) {
    console.log(`[dry-run:bluesky] would publish ${draft.id}: ${text}`);
    if (imageAbsPath) console.log(`[dry-run:bluesky] image: ${relativePath(imageAbsPath)}`);
    return;
  }

  assertEnv("BLUESKY_HANDLE", "BLUESKY_HANDLE is missing in .env.");
  assertEnv("BLUESKY_APP_PASSWORD", "BLUESKY_APP_PASSWORD is missing in .env.");

  const agent = new BskyAgent({ service: envString("BLUESKY_SERVICE", "https://bsky.social") });
  await agent.login({
    identifier: process.env.BLUESKY_HANDLE,
    password: process.env.BLUESKY_APP_PASSWORD,
  });

  const record = {
    text,
    createdAt: new Date().toISOString(),
  };

  if (imageAbsPath) {
    const imageBytes = await fs.readFile(imageAbsPath);
    const upload = await agent.uploadBlob(imageBytes, { encoding: mimeTypeForPath(imageAbsPath) });
    record.embed = {
      $type: "app.bsky.embed.images",
      images: [
        {
          image: upload.data.blob,
          alt: draft.altText || "",
        },
      ],
    };
  }

  const response = await agent.post(record);
  setChannelPublished(draft, "bluesky", { uri: response.uri, cid: response.cid });
  console.log(`published ${draft.id} to Bluesky${response.uri ? ` as ${response.uri}` : ""}`);
}

async function publishToMastodon(draft, { dryRun = false } = {}) {
  const text = textForChannel(draft, "mastodon");
  const imageAbsPath = imagePathForDraft(draft);

  if (dryRun) {
    console.log(`[dry-run:mastodon] would publish ${draft.id}: ${text}`);
    if (imageAbsPath) console.log(`[dry-run:mastodon] image: ${relativePath(imageAbsPath)}`);
    return;
  }

  assertEnv("MASTODON_INSTANCE_URL", "MASTODON_INSTANCE_URL is missing in .env.");
  assertEnv("MASTODON_ACCESS_TOKEN", "MASTODON_ACCESS_TOKEN is missing in .env.");

  const instance = process.env.MASTODON_INSTANCE_URL.replace(/\/+$/, "");
  const mediaIds = [];

  if (imageAbsPath) {
    const imageBytes = await fs.readFile(imageAbsPath);
    const form = new FormData();
    form.append("file", new Blob([imageBytes], { type: mimeTypeForPath(imageAbsPath) }), path.basename(imageAbsPath));
    if (draft.altText) form.append("description", draft.altText);

    const mediaResponse = await fetch(`${instance}/api/v2/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.MASTODON_ACCESS_TOKEN}` },
      body: form,
    });
    const media = await readApiJson(mediaResponse);
    mediaIds.push(media.id);
  }

  const body = new URLSearchParams();
  body.set("status", text);
  body.set("visibility", envString("MASTODON_VISIBILITY", "public"));
  for (const mediaId of mediaIds) body.append("media_ids[]", mediaId);

  const response = await fetch(`${instance}/api/v1/statuses`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.MASTODON_ACCESS_TOKEN}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const post = await readApiJson(response);
  setChannelPublished(draft, "mastodon", { id: post.id, url: post.url ?? null });
  console.log(`published ${draft.id} to Mastodon${post.url ? ` as ${post.url}` : ""}`);
}

async function publishToTelegram(draft, { dryRun = false } = {}) {
  const text = textForChannel(draft, "telegram");
  const imageAbsPath = imagePathForDraft(draft);

  if (dryRun) {
    console.log(`[dry-run:telegram] would publish ${draft.id}: ${text}`);
    if (imageAbsPath) console.log(`[dry-run:telegram] image: ${relativePath(imageAbsPath)}`);
    return;
  }

  assertEnv("TELEGRAM_BOT_TOKEN", "TELEGRAM_BOT_TOKEN is missing in .env.");
  assertEnv("TELEGRAM_CHAT_ID", "TELEGRAM_CHAT_ID is missing in .env.");

  const apiBase = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
  let response;

  if (imageAbsPath) {
    const imageBytes = await fs.readFile(imageAbsPath);
    const form = new FormData();
    form.append("chat_id", process.env.TELEGRAM_CHAT_ID);
    form.append("caption", truncateText(text, 1024));
    form.append("photo", new Blob([imageBytes], { type: mimeTypeForPath(imageAbsPath) }), path.basename(imageAbsPath));
    response = await fetch(`${apiBase}/sendPhoto`, { method: "POST", body: form });
  } else {
    response = await fetch(`${apiBase}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: process.env.TELEGRAM_CHAT_ID,
        text,
        disable_web_page_preview: true,
      }),
    });
  }

  const result = await readApiJson(response);
  setChannelPublished(draft, "telegram", { messageId: result.result?.message_id ?? null });
  console.log(`published ${draft.id} to Telegram${result.result?.message_id ? ` as message ${result.result.message_id}` : ""}`);
}

async function publishToDiscord(draft, { dryRun = false } = {}) {
  const text = textForChannel(draft, "discord");
  const imageAbsPath = imagePathForDraft(draft);

  if (dryRun) {
    console.log(`[dry-run:discord] would publish ${draft.id}: ${text}`);
    if (imageAbsPath) console.log(`[dry-run:discord] image: ${relativePath(imageAbsPath)}`);
    return;
  }

  assertEnv("DISCORD_WEBHOOK_URL", "DISCORD_WEBHOOK_URL is missing in .env.");

  let response;
  if (imageAbsPath) {
    const imageBytes = await fs.readFile(imageAbsPath);
    const form = new FormData();
    form.append("payload_json", JSON.stringify({ content: text, allowed_mentions: { parse: [] } }));
    form.append("files[0]", new Blob([imageBytes], { type: mimeTypeForPath(imageAbsPath) }), path.basename(imageAbsPath));
    response = await fetch(process.env.DISCORD_WEBHOOK_URL, { method: "POST", body: form });
  } else {
    response = await fetch(process.env.DISCORD_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }),
    });
  }

  let remote = {};
  if (response.status !== 204) {
    remote = await readApiJson(response);
  } else if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }

  setChannelPublished(draft, "discord", { id: remote.id ?? null });
  console.log(`published ${draft.id} to Discord${remote.id ? ` as ${remote.id}` : ""}`);
}

async function exportManualChannel(draft, channel, { dryRun = false } = {}) {
  const text = textForChannel(draft, channel);
  console.log(`${dryRun ? "[dry-run:" : "["}${channel}] manual post text for ${draft.id}:\n${text}`);
  if (dryRun) return;
  draft.platforms[channel].status = "exported";
  draft.platforms[channel].exportedAt = new Date().toISOString();
}

async function addXAltText(client, mediaId, altText) {
  try {
    await client.v2.createMediaMetadata(mediaId, {
      alt_text: { text: altText.slice(0, 1000) },
    });
  } catch (error) {
    console.warn(`could not add alt text to media ${mediaId}: ${error.message}`);
  }
}

function ensureDraftShape(draft) {
  draft.platforms ??= {};

  for (const channel of Object.keys(CHANNELS)) {
    if (!draft.platforms[channel]) {
      draft.platforms[channel] = {
        status: draft.status === "approved" ? "approved" : "draft",
        text: platformText(draft.text, channel, draft.topic),
      };
    } else {
      draft.platforms[channel].text = draft.platforms[channel].text || platformText(draft.text, channel, draft.topic);
      draft.platforms[channel].status = draft.platforms[channel].status || "draft";
    }
  }

  return draft;
}

function syncDraftStatus(draft) {
  const statuses = Object.values(draft.platforms ?? {}).map((platform) => platform.status);
  if (statuses.includes("published")) draft.status = "published";
  else if (statuses.includes("exported")) draft.status = "approved";
  else if (statuses.includes("approved")) draft.status = "approved";
  else draft.status = "draft";
}

function canPublish(draft, channel, allowDrafts) {
  ensureDraftShape(draft);
  const status = draft.platforms[channel]?.status;
  if (status === "approved") return true;
  return allowDrafts && status === "draft";
}

function textForChannel(draft, channel) {
  ensureDraftShape(draft);
  return truncateText(draft.platforms[channel]?.text || draft.text, CHANNELS[channel].maxLength);
}

function platformText(text, channel, topic) {
  if (channel === "linkedin") {
    const opening = String(text ?? "").trim();
    const topicLine = topic ? `\n\nTopic: ${topic}` : "";
    return truncateText(`${opening}${topicLine}\n\nWhat I am watching: practical utility, shipping velocity, and clearer builder workflows.`, CHANNELS[channel].maxLength);
  }

  if (channel === "threads") {
    return truncateText(String(text ?? "").trim(), CHANNELS[channel].maxLength);
  }

  if (channel === "instagram") {
    return truncateText(`${String(text ?? "").trim()}\n\n${CONFIG.hashtags.slice(0, 6).join(" ")}`.trim(), CHANNELS[channel].maxLength);
  }

  if (channel === "facebook") {
    return truncateText(String(text ?? "").trim(), CHANNELS[channel].maxLength);
  }

  if (channel === "youtube") {
    return truncateText(`${String(text ?? "").trim()}\n\nWhat are you building this week?`, CHANNELS[channel].maxLength);
  }

  if (channel === "reddit") {
    return truncateText(`${String(text ?? "").trim()}\n\nContext: ${topic || "builder notes"}`, CHANNELS[channel].maxLength);
  }

  if (channel === "tiktok") {
    return truncateText(`${String(text ?? "").trim()}\n\n${CONFIG.hashtags.slice(0, 4).join(" ")}`.trim(), CHANNELS[channel].maxLength);
  }

  if (channel === "mastodon") {
    return truncateText(String(text ?? "").trim(), CHANNELS[channel].maxLength);
  }

  return truncateText(String(text ?? "").trim(), CHANNELS[channel].maxLength);
}

function setChannelPublished(draft, channel, metadata) {
  ensureDraftShape(draft);
  draft.platforms[channel].status = "published";
  draft.platforms[channel].postedAt = new Date().toISOString();
  draft.platforms[channel].remote = metadata;

  if (channel === "x") draft.xPostId = metadata.id ?? null;
  if (channel === "bluesky") draft.blueskyPostUri = metadata.uri ?? null;
  if (channel === "mastodon") draft.mastodonPostUrl = metadata.url ?? null;
  if (channel === "telegram") draft.telegramMessageId = metadata.messageId ?? null;
  if (channel === "discord") draft.discordMessageId = metadata.id ?? null;
  draft.postedAt = draft.platforms[channel].postedAt;
}

function imagePathForDraft(draft) {
  if (!draft.imagePath) return null;
  const imageAbsPath = path.resolve(ROOT, draft.imagePath);
  if (!existsSync(imageAbsPath)) {
    throw new Error(`Image file is missing: ${relativePath(imageAbsPath)}`);
  }
  return imageAbsPath;
}

function assertXEnv() {
  assertEnv("X_APP_KEY", "X_APP_KEY is missing in .env.");
  assertEnv("X_APP_SECRET", "X_APP_SECRET is missing in .env.");
  assertEnv("X_ACCESS_TOKEN", "X_ACCESS_TOKEN is missing in .env.");
  assertEnv("X_ACCESS_SECRET", "X_ACCESS_SECRET is missing in .env.");
}

function printHelp() {
  console.log(`Usage:
  npm run generate -- --count 10
  npm run approve -- --all
  npm run post -- --platform x --limit 10
  npm run post -- --platform bluesky --limit 3 --dry-run
  npm run once -- --platform mastodon
  npm run auto -- --platform all
  npm run status
`);
}

async function ensureDirs() {
  await fs.mkdir(todayDraftDir(), { recursive: true });
  await fs.mkdir(todayMediaDir(), { recursive: true });
}

async function loadDrafts() {
  const files = await walkJsonFiles(DRAFTS_DIR);
  const drafts = [];

  for (const file of files) {
    try {
      const data = JSON.parse(await fs.readFile(file, "utf8"));
      drafts.push(ensureDraftShape({ ...data, _filePath: file }));
    } catch (error) {
      console.warn(`skipping unreadable draft ${relativePath(file)}: ${error.message}`);
    }
  }

  return drafts;
}

async function writeDraft(filePath, draft) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const { _filePath, ...serializable } = draft;
  await fs.writeFile(filePath, `${JSON.stringify(serializable, null, 2)}\n`);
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

async function countTodayCreatedDrafts() {
  const todayKey = localDateKey();
  const drafts = await loadDrafts();
  return drafts.filter((draft) => localDateKey(new Date(draft.createdAt)) === todayKey).length;
}

function countByStatus(drafts) {
  return drafts.reduce((counts, draft) => {
    counts[draft.status] = (counts[draft.status] ?? 0) + 1;
    return counts;
  }, {});
}

function formatCounts(counts) {
  const keys = ["draft", "approved", "published"];
  const parts = keys.map((key) => `${key}=${counts[key] ?? 0}`);
  const extras = Object.keys(counts)
    .filter((key) => !keys.includes(key))
    .map((key) => `${key}=${counts[key]}`);
  return [...parts, ...extras].join(", ");
}

function resolveChannels(value, { includeManual = false } = {}) {
  const requested = normalizeChannels(String(value ?? "").toLowerCase() === "all" ? CONFIG.channels : [value]);
  return requested.filter((channel) => includeManual || CHANNELS[channel].mode === "live");
}

function normalizeChannels(values) {
  const channels = values
    .flatMap((value) => String(value).split(","))
    .map((value) => value.trim().toLowerCase())
    .filter((value) => CHANNELS[value]);
  return channels.length ? [...new Set(channels)] : ["x"];
}

async function readApiJson(response) {
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }

  if (!response.ok) {
    throw new Error(data.error || data.error_description || data.message || `${response.status} ${response.statusText}`);
  }

  return data;
}

function assertEnv(name, message) {
  if (!process.env[name]) {
    throw new Error(message);
  }
}

function parseArgs(argv) {
  const [, , command = "help", ...tokens] = argv;
  const options = { _: [] };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if (!token.startsWith("--")) {
      options._.push(token);
      continue;
    }

    const [rawKey, inlineValue] = token.slice(2).split("=");
    const key = toCamelCase(rawKey);

    if (inlineValue !== undefined) {
      options[key] = coerceArg(inlineValue);
      continue;
    }

    const next = tokens[i + 1];
    if (next && !next.startsWith("--")) {
      options[key] = coerceArg(next);
      i += 1;
    } else {
      options[key] = true;
    }
  }

  return { command, options };
}

function coerceArg(value) {
  if (value === "true") return true;
  if (value === "false") return false;
  if (value !== "" && Number.isFinite(Number(value))) return Number(value);
  return value;
}

function extractResponseText(response) {
  if (response.output_text) return response.output_text;

  const text = response.output
    ?.flatMap((item) => item.content ?? [])
    ?.filter((content) => content.type === "output_text")
    ?.map((content) => content.text)
    ?.join("");

  if (!text) {
    throw new Error("OpenAI response did not include output text.");
  }

  return text;
}

function parseJsonObject(text) {
  const trimmed = text.trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "");
  const match = trimmed.match(/\{[\s\S]*\}/);

  if (!match) {
    throw new Error(`Could not find JSON in model output: ${text}`);
  }

  try {
    return JSON.parse(match[0]);
  } catch (error) {
    throw new Error(`Could not parse model JSON: ${error.message}`);
  }
}

function normalizePostText(text) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();

  if (!clean) {
    throw new Error("The model returned an empty post.");
  }

  return truncateText(clean, 280);
}

function truncateText(text, maxLength) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) return clean;

  const shortened = clean.slice(0, Math.max(0, maxLength - 3));
  const lastSpace = shortened.lastIndexOf(" ");
  const cut = lastSpace > maxLength * 0.65 ? shortened.slice(0, lastSpace) : shortened;
  return `${cut.trim()}...`;
}

async function fetchBytes(url) {
  if (!url) {
    throw new Error("OpenAI image response did not include b64_json or url.");
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Image download failed: ${response.status} ${response.statusText}`);
  }

  return Buffer.from(await response.arrayBuffer());
}

function todayDraftDir() {
  return path.join(DRAFTS_DIR, localDateKey());
}

function todayMediaDir() {
  return path.join(MEDIA_DIR, localDateKey());
}

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateStamp(date = new Date()) {
  const time = [
    String(date.getHours()).padStart(2, "0"),
    String(date.getMinutes()).padStart(2, "0"),
    String(date.getSeconds()).padStart(2, "0"),
  ].join("");
  return `${localDateKey(date)}-${time}`;
}

function pickFrom(items, index) {
  return items[index % items.length];
}

function slug(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "post";
}

function relativePath(filePath) {
  return path.relative(ROOT, path.resolve(filePath)).replaceAll("\\", "/");
}

function mimeTypeForPath(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".webp") return "image/webp";
  if (extension === ".gif") return "image/gif";
  return "image/png";
}

function isInsideActiveWindow(date) {
  const hour = date.getHours() + date.getMinutes() / 60;
  return hour >= CONFIG.startHour && hour < CONFIG.endHour;
}

function msBetweenDailyPosts() {
  const activeHours = Math.max(1, CONFIG.endHour - CONFIG.startHour);
  return Math.max(60_000, Math.floor((activeHours * 60 * 60 * 1000) / CONFIG.postsPerDay));
}

function msUntilNextStart(date) {
  const next = new Date(date);
  next.setMinutes(0, 0, 0);

  if (date.getHours() < CONFIG.startHour) {
    next.setHours(CONFIG.startHour);
  } else {
    next.setDate(next.getDate() + 1);
    next.setHours(CONFIG.startHour);
  }

  return Math.max(1_000, next.getTime() - date.getTime());
}

function formatMs(ms) {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function envString(name, fallback) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

function envNumber(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}

function envBool(name, fallback) {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  return ["1", "true", "yes", "on"].includes(value);
}

function envList(name, fallback) {
  const value = process.env[name];
  if (!value) return fallback;
  const list = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return list.length ? list : fallback;
}

function toCamelCase(value) {
  return value.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
