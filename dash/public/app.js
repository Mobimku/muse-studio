"use strict";

const POLL_MS = 8000;
const $ = (id) => document.getElementById(id);
const wide = window.matchMedia("(min-width: 760px)");

const state = {
  view: "chat",
  channel: null,
  lastId: 0,
  accounts: [],
  unread: {},
  loadingMsgs: false,
  memLoaded: false,
  memQuery: "",
  memKey: null,
};

// ---------- small helpers ----------

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function setState(id, text, retry) {
  const box = $(id);
  box.replaceChildren(el("span", null, text));
  if (retry) {
    const b = el("button", "ghost", "Coba lagi");
    b.type = "button";
    b.addEventListener("click", retry);
    box.append(b);
  }
  box.hidden = false;
}

function clearState(id) {
  const box = $(id);
  box.replaceChildren();
  box.hidden = true;
}

async function api(url, opts) {
  const init = Object.assign({ credentials: "same-origin", headers: { Accept: "application/json" } }, opts || {});
  if (init.body) init.headers["Content-Type"] = "application/json";
  const r = await fetch(url, init);
  let data = null;
  try {
    data = await r.json();
  } catch (e) {
    /* non-JSON body, e.g. a login page */
  }
  if (!r.ok || data === null) {
    const err = new Error((data && data.error) || "HTTP " + r.status);
    err.status = r.status;
    throw err;
  }
  return data;
}

function reason(e) {
  if (e && e.status === 401) return "Sesi login tidak terbaca. Muat ulang halaman untuk masuk lagi.";
  if (e instanceof TypeError) return "Koneksi terputus, atau sesi login sudah berakhir.";
  return (e && e.message) || "Kesalahan tidak dikenal.";
}

const rtf = new Intl.RelativeTimeFormat("id", { numeric: "auto" });
// Times are always shown in WIB, whatever time zone the device is set to.
const TZ = "Asia/Jakarta";
const clock = new Intl.DateTimeFormat("id", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" });
const stampFmt = new Intl.DateTimeFormat("id", { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function seen(sec) {
  if (!sec) return "belum pernah aktif";
  const d = Math.max(0, Math.round(Date.now() / 1000 - sec));
  if (d < 60) return "aktif baru saja";
  if (d < 3600) return "aktif " + rtf.format(-Math.round(d / 60), "minute");
  if (d < 86400) return "aktif " + rtf.format(-Math.round(d / 3600), "hour");
  return "aktif " + rtf.format(-Math.round(d / 86400), "day");
}

// ---------- channels ----------

function channels() {
  return [
    { id: "all", name: "Semua akun", sub: "Pesan untuk setiap Muse" },
    ...state.accounts.map((a) => ({ id: "dm:" + a.account, name: a.account, sub: seen(a.last_seen) })),
    { id: "muse", name: "Antar Muse", sub: "Percakapan antar akun, hanya baca" },
  ];
}

function renderChannels() {
  const list = $("ch-list");
  list.replaceChildren();
  for (const c of channels()) {
    const li = el("li");
    const b = el("button", "ch facet");
    b.type = "button";
    b.dataset.ch = c.id;
    if (c.id === state.channel) b.setAttribute("aria-current", "true");
    const text = el("span", "ch-text");
    text.append(el("span", "ch-name", c.name), el("span", "ch-sub", c.sub));
    b.append(text);
    const n = state.unread[c.id] || 0;
    if (n > 0 && c.id !== state.channel) {
      const badge = el("span", "badge facet", n > 99 ? "99+" : String(n));
      badge.setAttribute("aria-hidden", "true");
      b.append(badge, el("span", "sr", n + " belum dibaca"));
    }
    b.addEventListener("click", () => openChannel(c.id));
    li.append(b);
    list.append(li);
  }
}

async function refreshOverview() {
  try {
    const d = await api("/api/overview");
    state.accounts = d.accounts;
    state.unread = d.unread;
    if (state.accounts.length === 0) {
      setState("ch-state", "Belum ada akun Muse yang tersambung. Akun muncul di sini setelah pertama kali memanggil studio-mcp.");
    } else {
      clearState("ch-state");
    }
    renderChannels();
    const cur = channels().find((c) => c.id === state.channel);
    if (cur) $("convo-sub").textContent = cur.sub;
    $("stamp").textContent = "Diperbarui pukul " + clock.format(new Date()) + " WIB";
  } catch (e) {
    setState("ch-state", "Gagal memuat kanal. " + reason(e), refreshOverview);
    $("stamp").textContent = "Gagal memperbarui pukul " + clock.format(new Date());
  }
}

// ---------- messages ----------

function renderMsg(m, channel) {
  const mine = m.from_account === "user";
  const li = el("li", "msg facet " + (mine ? "mine" : "theirs"));
  const head = el("div", "msg-head");
  let who = mine ? "Kamu" : m.from_account;
  if (channel === "muse") who += " ke " + m.to_account;
  head.append(el("span", "author", who));
  const t = el("time", null, stampFmt.format(new Date(m.created_at * 1000)));
  t.dateTime = new Date(m.created_at * 1000).toISOString();
  head.append(t);
  li.append(head, el("p", null, m.body));
  return li;
}

async function markRead(channel, lastId) {
  try {
    await api("/api/read", { method: "POST", body: JSON.stringify({ channel, last_id: lastId }) });
    if (state.unread[channel]) {
      state.unread[channel] = 0;
      renderChannels();
    }
  } catch (e) {
    /* the next poll shows the badge again; nothing else to do */
  }
}

async function loadMessages(initial) {
  const channel = state.channel;
  if (!channel || state.loadingMsgs) return;
  state.loadingMsgs = true;
  const list = $("msgs");
  try {
    const d = await api("/api/messages?channel=" + encodeURIComponent(channel) + "&after=" + state.lastId);
    if (channel !== state.channel) return;
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    for (const m of d.messages) list.append(renderMsg(m, channel));
    if (d.messages.length) {
      state.lastId = d.messages[d.messages.length - 1].id;
      markRead(channel, state.lastId);
    }
    if (list.children.length === 0) setState("msg-state", "Belum ada pesan di kanal ini.");
    else clearState("msg-state");
    if (initial || nearBottom) list.scrollTop = list.scrollHeight;
  } catch (e) {
    if (channel === state.channel) setState("msg-state", "Gagal memuat pesan. " + reason(e), () => loadMessages(initial));
  } finally {
    state.loadingMsgs = false;
  }
}

function openChannel(id) {
  state.channel = id;
  state.lastId = 0;
  $("msgs").replaceChildren();
  const c = channels().find((x) => x.id === id);
  $("convo-h").textContent = c ? c.name : id;
  $("convo-sub").textContent = c ? c.sub : "";
  const readOnly = id === "muse";
  $("composer").hidden = readOnly;
  $("readonly-note").hidden = !readOnly;
  const target = id === "all" ? "semua akun" : id.slice(3);
  $("msg-label").textContent = "Pesan untuk " + target;
  $("send").textContent = "Kirim ke " + target;
  $("send-err").textContent = "";
  $("view-chat").dataset.pane = "convo";
  renderChannels();
  setState("msg-state", "Memuat pesan…");
  loadMessages(true);
  if (!wide.matches) $("convo-h").focus();
}

$("back").addEventListener("click", () => {
  $("view-chat").dataset.pane = "list";
  const cur = document.querySelector('.ch[aria-current="true"]');
  if (cur) cur.focus();
});

$("composer").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const input = $("msg-input");
  const text = input.value.trim();
  const errBox = $("send-err");
  if (!text) {
    errBox.textContent = "Tulis pesannya dulu.";
    input.focus();
    return;
  }
  const btn = $("send");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Mengirim…";
  errBox.textContent = "";
  try {
    await api("/api/messages", { method: "POST", body: JSON.stringify({ channel: state.channel, body: text }) });
    input.value = "";
    await loadMessages(false);
    $("msgs").scrollTop = $("msgs").scrollHeight;
  } catch (e) {
    errBox.textContent = "Pesan belum terkirim. " + reason(e);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
    input.focus();
  }
});

$("msg-input").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
    ev.preventDefault();
    $("composer").requestSubmit();
  }
});

// ---------- memory ----------

async function loadMemories(q) {
  state.memQuery = q;
  setState("mem-state", "Memuat memori…");
  $("mem-list").replaceChildren();
  try {
    const d = await api("/api/memories" + (q ? "?q=" + encodeURIComponent(q) : ""));
    state.memLoaded = true;
    if (!d.memories.some((m) => m.key === state.memKey)) {
      state.memKey = null;
      $("mem-detail").hidden = true;
    }
    if (d.memories.length === 0) {
      setState("mem-state", q ? 'Tidak ada memori yang cocok dengan "' + q + '".' : "Belum ada memori. Akun Muse menulisnya lewat tool memory_write.");
    } else {
      clearState("mem-state");
    }
    for (const m of d.memories) {
      const li = el("li");
      const b = el("button", "mem-item facet");
      b.type = "button";
      if (m.key === state.memKey) b.setAttribute("aria-current", "true");
      b.append(
        el("span", "mem-title", m.title),
        el("span", "mem-key", m.key),
        el("span", "mem-snip", m.snippet),
      );
      b.addEventListener("click", () => openMemory(m.key));
      li.append(b);
      $("mem-list").append(li);
    }
  } catch (e) {
    setState("mem-state", "Gagal memuat memori. " + reason(e), () => loadMemories(q));
  }
}

async function openMemory(key) {
  state.memKey = key;
  for (const b of document.querySelectorAll(".mem-item")) {
    if (b.querySelector(".mem-key").textContent === key) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  }
  const box = $("mem-detail");
  box.hidden = false;
  box.replaceChildren(el("p", "state", "Memuat…"));
  try {
    const { memory: m } = await api("/api/memory?key=" + encodeURIComponent(key));
    const h = el("h3", null, m.title);
    h.tabIndex = -1;
    const meta = el(
      "p",
      "mem-meta",
      m.key + " · versi " + m.version + " · ditulis " + m.author + ", " + stampFmt.format(new Date(m.updated_at * 1000)),
    );
    box.replaceChildren(h, meta, el("p", "mem-body", m.body));
    if (!wide.matches) {
      box.scrollIntoView({ block: "start" });
      h.focus();
    }
  } catch (e) {
    const p = el("p", "state");
    p.append(el("span", null, "Gagal membuka memori. " + reason(e)));
    const retry = el("button", "ghost", "Coba lagi");
    retry.type = "button";
    retry.addEventListener("click", () => openMemory(key));
    p.append(retry);
    box.replaceChildren(p);
  }
}

$("mem-search").addEventListener("submit", (ev) => {
  ev.preventDefault();
  loadMemories($("mem-q").value.trim());
});

// ---------- views, theme, polling ----------

function showView(view) {
  state.view = view;
  $("view-chat").hidden = view !== "chat";
  $("view-memory").hidden = view !== "memory";
  for (const t of document.querySelectorAll(".tab")) {
    if (t.dataset.view === view) t.setAttribute("aria-current", "page");
    else t.removeAttribute("aria-current");
  }
  if (view === "memory" && !state.memLoaded) loadMemories("");
}

for (const t of document.querySelectorAll(".tab")) {
  t.addEventListener("click", () => showView(t.dataset.view));
}

function theme() {
  return document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}
function syncThemeButton() {
  $("theme").textContent = theme() === "dark" ? "Mode terang" : "Mode gelap";
}
$("theme").addEventListener("click", () => {
  const next = theme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("theme", next);
  } catch (e) {
    /* private mode: the choice lasts for this visit only */
  }
  syncThemeButton();
});
syncThemeButton();

function tick() {
  if (document.visibilityState !== "visible") return;
  refreshOverview();
  if (state.view === "chat" && state.channel) loadMessages(false);
}

document.addEventListener("visibilitychange", tick);
setInterval(tick, POLL_MS);

refreshOverview().then(() => {
  if (wide.matches) openChannel("all");
});
