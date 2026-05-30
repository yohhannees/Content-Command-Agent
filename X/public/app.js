const channelMeta = {
  x: { label: "X", live: true },
  bluesky: { label: "Bluesky", live: true },
  mastodon: { label: "Mastodon", live: true },
  telegram: { label: "Telegram", live: true },
  discord: { label: "Discord", live: true },
  linkedin: { label: "LinkedIn", live: false },
  threads: { label: "Threads", live: false },
  instagram: { label: "Instagram", live: false },
  facebook: { label: "Facebook", live: false },
  youtube: { label: "YouTube", live: false },
  reddit: { label: "Reddit", live: false },
  tiktok: { label: "TikTok", live: false },
};

const state = {
  drafts: [],
  config: {},
  filter: "all",
  busy: false,
};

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

const elements = {
  refreshBtn: document.querySelector("#refreshBtn"),
  countInput: document.querySelector("#countInput"),
  topicInput: document.querySelector("#topicInput"),
  platformSelect: document.querySelector("#platformSelect"),
  dryRunInput: document.querySelector("#dryRunInput"),
  generateBtn: document.querySelector("#generateBtn"),
  onceBtn: document.querySelector("#onceBtn"),
  approveAllBtn: document.querySelector("#approveAllBtn"),
  publishBtn: document.querySelector("#publishBtn"),
  startAutoBtn: document.querySelector("#startAutoBtn"),
  stopAutoBtn: document.querySelector("#stopAutoBtn"),
  saveSettingsBtn: document.querySelector("#saveSettingsBtn"),
  clearLogBtn: document.querySelector("#clearLogBtn"),
  settingsForm: document.querySelector("#settingsForm"),
  logOutput: document.querySelector("#logOutput"),
  draftList: document.querySelector("#draftList"),
  template: document.querySelector("#draftTemplate"),
  draftCount: document.querySelector("#draftCount"),
  approvedCount: document.querySelector("#approvedCount"),
  postedCount: document.querySelector("#postedCount"),
  todayCount: document.querySelector("#todayCount"),
  openaiState: document.querySelector("#openaiState"),
  xState: document.querySelector("#xState"),
  blueskyState: document.querySelector("#blueskyState"),
  mastodonState: document.querySelector("#mastodonState"),
  telegramState: document.querySelector("#telegramState"),
  discordState: document.querySelector("#discordState"),
  linkedinState: document.querySelector("#linkedinState"),
  threadsState: document.querySelector("#threadsState"),
  instagramState: document.querySelector("#instagramState"),
  facebookState: document.querySelector("#facebookState"),
  youtubeState: document.querySelector("#youtubeState"),
  redditState: document.querySelector("#redditState"),
  tiktokState: document.querySelector("#tiktokState"),
  autoState: document.querySelector("#autoState"),
  imageState: document.querySelector("#imageState"),
};

elements.refreshBtn.addEventListener("click", loadAll);
elements.generateBtn.addEventListener("click", () =>
  action("Generating drafts...", "/api/generate", {
    count: Number(elements.countInput.value || 10),
    topic: elements.topicInput.value.trim(),
  }),
);
elements.onceBtn.addEventListener("click", () =>
  action("Running one post...", "/api/once", {
    topic: elements.topicInput.value.trim(),
    platform: elements.platformSelect.value,
    dryRun: elements.dryRunInput.checked,
  }),
);
elements.approveAllBtn.addEventListener("click", () =>
  action("Approving drafts...", "/api/approve", {
    all: true,
    platform: elements.platformSelect.value,
  }),
);
elements.publishBtn.addEventListener("click", () =>
  action("Publishing approved posts...", "/api/publish", {
    limit: Number(elements.countInput.value || 10),
    platform: elements.platformSelect.value,
    dryRun: elements.dryRunInput.checked,
  }),
);
elements.startAutoBtn.addEventListener("click", () =>
  action("Starting daily automation...", "/api/auto/start", {
    topic: elements.topicInput.value.trim(),
    platform: elements.platformSelect.value,
    dryRun: elements.dryRunInput.checked,
  }),
);
elements.stopAutoBtn.addEventListener("click", () => action("Stopping daily automation...", "/api/auto/stop", {}));
elements.saveSettingsBtn.addEventListener("click", saveSettings);
elements.clearLogBtn.addEventListener("click", () => setLog("Ready."));

document.querySelectorAll(".filter").forEach((button) => {
  button.addEventListener("click", () => {
    state.filter = button.dataset.filter;
    document.querySelectorAll(".filter").forEach((item) => item.classList.toggle("active", item === button));
    renderDrafts();
  });
});

await loadAll();
setInterval(refreshAutoStatus, 8000);

async function loadAll() {
  setBusy(true);
  try {
    const [status, drafts, config] = await Promise.all([api("/api/status"), api("/api/drafts"), api("/api/config")]);
    state.drafts = drafts.drafts;
    state.config = config.config;
    renderStatus(status);
    renderConfig(config.config);
    renderDrafts();
    setLog(status.auto?.log || "Ready.");
  } catch (error) {
    setLog(error.message);
  } finally {
    setBusy(false);
  }
}

async function refreshAutoStatus() {
  if (state.busy) return;
  try {
    const result = await api("/api/auto");
    renderAuto(result.auto);
    if (result.auto?.log) setLog(result.auto.log);
  } catch {
    // The server may be restarting.
  }
}

async function action(message, url, body) {
  setBusy(true);
  setLog(message);
  try {
    const result = await api(url, { method: "POST", body });
    state.drafts = result.drafts ?? state.drafts;
    if (result.status) renderStatus(result.status);
    if (result.auto) renderAuto(result.auto);
    renderDrafts();
    setLog([result.stdout, result.stderr, result.auto?.log].filter(Boolean).join("\n") || "Done.");
  } catch (error) {
    setLog(error.message);
  } finally {
    setBusy(false);
  }
}

async function saveSettings() {
  setBusy(true);
  setLog("Saving settings...");
  try {
    const payload = {};
    elements.settingsForm.querySelectorAll("[data-config]").forEach((field) => {
      const key = field.dataset.config;
      if (secretKeys.has(key) && !field.value.trim()) return;
      payload[key] = field.value;
    });

    const result = await api("/api/config", { method: "PATCH", body: payload });
    state.config = result.config;
    renderConfig(result.config);
    renderStatus(result.status);
    setLog("Settings saved. If you changed the UI port, restart the dashboard.");
  } catch (error) {
    setLog(error.message);
  } finally {
    setBusy(false);
  }
}

async function saveDraft(id, card) {
  setBusy(true);
  setLog("Saving draft...");
  try {
    const platforms = {};
    card.querySelectorAll("[data-platform-text]").forEach((field) => {
      platforms[field.dataset.platformText] = { text: field.value };
    });

    const result = await api(`/api/drafts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: {
        text: card.querySelector(".draft-text").value,
        altText: card.querySelector(".alt-input").value,
        platforms,
      },
    });
    state.drafts = result.drafts;
    renderStatus(result.status);
    renderDrafts();
    setLog("Draft saved.");
  } catch (error) {
    setLog(error.message);
  } finally {
    setBusy(false);
  }
}

function renderStatus(status) {
  const counts = status.counts ?? {};
  const today = status.todayCounts ?? {};
  elements.draftCount.textContent = counts.draft ?? 0;
  elements.approvedCount.textContent = counts.approved ?? 0;
  elements.postedCount.textContent = counts.published ?? 0;
  elements.todayCount.textContent = (today.draft ?? 0) + (today.approved ?? 0) + (today.published ?? 0);

  setStatePill(elements.openaiState, status.credentials?.openai ? "OpenAI ready" : "OpenAI missing", status.credentials?.openai);
  setStatePill(elements.xState, status.credentials?.x ? "X ready" : "X missing", status.credentials?.x);
  setStatePill(
    elements.blueskyState,
    status.credentials?.bluesky ? "Bluesky ready" : "Bluesky missing",
    status.credentials?.bluesky,
  );
  setStatePill(
    elements.mastodonState,
    status.credentials?.mastodon ? "Mastodon ready" : "Mastodon missing",
    status.credentials?.mastodon,
  );
  setStatePill(
    elements.telegramState,
    status.credentials?.telegram ? "Telegram ready" : "Telegram missing",
    status.credentials?.telegram,
  );
  setStatePill(
    elements.discordState,
    status.credentials?.discord ? "Discord ready" : "Discord missing",
    status.credentials?.discord,
  );
  setStatePill(elements.linkedinState, "LinkedIn export", true, true);
  setStatePill(elements.threadsState, "Threads export", true, true);
  setStatePill(elements.instagramState, "Instagram export", true, true);
  setStatePill(elements.facebookState, "Facebook export", true, true);
  setStatePill(elements.youtubeState, "YouTube export", true, true);
  setStatePill(elements.redditState, "Reddit export", true, true);
  setStatePill(elements.tiktokState, "TikTok export", true, true);
  setStatePill(elements.imageState, status.settings?.generateImages ? "Images on" : "Images off", status.settings?.generateImages, true);
  renderAuto(status.auto);
}

function renderAuto(auto) {
  setStatePill(elements.autoState, auto?.running ? "Daily auto running" : "Daily auto stopped", auto?.running, true);
  elements.startAutoBtn.disabled = state.busy || Boolean(auto?.running);
  elements.stopAutoBtn.disabled = state.busy || !auto?.running;
}

function renderConfig(config) {
  elements.settingsForm.querySelectorAll("[data-config]").forEach((field) => {
    const key = field.dataset.config;
    const value = config[key] ?? "";

    if (secretKeys.has(key)) {
      field.value = "";
      field.placeholder = value === "saved" ? "Saved - leave blank to keep" : "Paste value";
      return;
    }

    field.value = value;
  });
}

function renderDrafts() {
  const drafts = state.filter === "all" ? state.drafts : state.drafts.filter((draft) => draft.status === state.filter);
  elements.draftList.replaceChildren();

  if (drafts.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No posts yet. Generate drafts to start.";
    elements.draftList.append(empty);
    return;
  }

  for (const draft of drafts) {
    const card = elements.template.content.firstElementChild.cloneNode(true);
    const media = card.querySelector(".media-slot");

    if (draft.imageUrl) {
      const image = document.createElement("img");
      image.src = draft.imageUrl;
      image.alt = draft.altText || "";
      media.append(image);
    } else {
      media.classList.add("empty");
      media.textContent = "No image";
    }

    const status = card.querySelector(".status-pill");
    status.textContent = draft.status;
    status.classList.add(draft.status);

    card.querySelector(".topic").textContent = draft.topic || "Topic";
    card.querySelector(".created").textContent = formatDate(draft.createdAt);
    card.querySelector(".draft-text").value = draft.text || "";
    card.querySelector(".alt-input").value = draft.altText || "";
    renderPlatformList(card.querySelector(".platform-list"), draft);

    const saveBtn = card.querySelector(".save-btn");
    const approveBtn = card.querySelector(".approve-btn");
    const publishBtn = card.querySelector(".publish-btn");

    saveBtn.addEventListener("click", () => saveDraft(draft.id, card));
    approveBtn.addEventListener("click", () =>
      action("Approving draft...", `/api/drafts/${encodeURIComponent(draft.id)}/approve`, {
        platform: elements.platformSelect.value,
      }),
    );
    publishBtn.addEventListener("click", () =>
      action("Publishing draft...", `/api/drafts/${encodeURIComponent(draft.id)}/publish`, {
        platform: elements.platformSelect.value,
        dryRun: elements.dryRunInput.checked,
      }),
    );

    approveBtn.disabled = state.busy || draft.status === "published";
    publishBtn.disabled = state.busy;
    saveBtn.disabled = state.busy;
    elements.draftList.append(card);
  }
}

function renderPlatformList(container, draft) {
  container.replaceChildren();
  for (const [platform, meta] of Object.entries(channelMeta)) {
    const data = draft.platforms?.[platform] ?? { text: draft.text, status: "draft" };
    const row = document.createElement("section");
    row.className = "platform-row";
    row.innerHTML = `
      <div class="platform-row-head">
        <strong>${meta.label}</strong>
        <span class="platform-status ${data.status || "draft"}">${data.status || "draft"}</span>
      </div>
      <textarea rows="2" data-platform-text="${platform}"></textarea>
      <div class="platform-actions"></div>
    `;
    row.querySelector("textarea").value = data.text || draft.text || "";

    const actions = row.querySelector(".platform-actions");
    const publish = document.createElement("button");
    publish.type = "button";
    publish.textContent = meta.live ? `Publish ${meta.label}` : "Copy text";
    publish.addEventListener("click", () => {
      if (!meta.live) {
        navigator.clipboard?.writeText(row.querySelector("textarea").value);
        setLog(`${meta.label} text copied.`);
        return;
      }
      action(`Publishing to ${meta.label}...`, `/api/drafts/${encodeURIComponent(draft.id)}/publish`, {
        platform,
        dryRun: elements.dryRunInput.checked,
      });
    });
    actions.append(publish);
    container.append(row);
  }
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function setStatePill(element, label, ok, neutral = false) {
  element.textContent = label;
  element.classList.remove("ok", "bad", "off");
  element.classList.add(ok ? "ok" : neutral ? "off" : "bad");
}

function setBusy(isBusy) {
  state.busy = isBusy;
  document.body.classList.toggle("busy", isBusy);

  const controls = [
    elements.refreshBtn,
    elements.countInput,
    elements.topicInput,
    elements.platformSelect,
    elements.generateBtn,
    elements.onceBtn,
    elements.approveAllBtn,
    elements.publishBtn,
    elements.saveSettingsBtn,
    ...document.querySelectorAll(".filter"),
    ...elements.settingsForm.querySelectorAll("input, select, textarea"),
  ];

  controls.forEach((element) => {
    element.disabled = isBusy;
  });

  elements.draftList.querySelectorAll("button, input, textarea").forEach((element) => {
    element.disabled = isBusy;
  });

  if (!isBusy) renderDrafts();
}

function setLog(text) {
  elements.logOutput.textContent = text || "Ready.";
}

function formatDate(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}
