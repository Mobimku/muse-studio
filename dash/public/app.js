"use strict";

// Muse Studio dashboard. Plain DOM, no build step. Every text from the server goes
// through textContent (never innerHTML): it is written by agents.

const POLL_MS = 8000;
// studio-mcp address, shown in the setup snippet when a token is created.
const MCP_BASE = "https://studio-mcp.mobimku.workers.dev";
const TZ = "Asia/Jakarta";
const STATUSES = [
  { id: "todo", label: "Antre", color: "var(--muted)" },
  { id: "doing", label: "Dikerjakan", color: "var(--accent-ink)" },
  { id: "review", label: "Review", color: "var(--amber)" },
  { id: "done", label: "Selesai", color: "var(--green)" },
];
const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.id, s.label]));
const DAY_NAMES = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

// Icons

// Some paths are adapted from Feather Icons (MIT) and Lucide (ISC); see dash/ICONS-LICENSE.md.
const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  chat: "M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z",
  kanban: "M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z",
  approve: "M9 12l2 2 4-4M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z",
  users: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM22 19v-1a4 4 0 0 0-3-3.9M16 3.1a3.5 3.5 0 0 1 0 6.8",
  flow: "M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5",
  image: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  bookmark: "M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3",
  panel: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM15 3v18",
  clip: "M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5",
  send: "M22 2 11 13M22 2l-7 20-4-9-9-4z",
  x: "M18 6 6 18M6 6l12 12",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  more: "M6 12a1 1 0 1 0-2 0 1 1 0 0 0 2 0zM13 12a1 1 0 1 0-2 0 1 1 0 0 0 2 0zM20 12a1 1 0 1 0-2 0 1 1 0 0 0 2 0z",
  plus: "M12 5v14M5 12h14",
  back: "M15 18l-6-6 6-6",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  play: "M6 4l14 8-14 8z",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  key: "M15.5 7.5 19 4M21 2l-2 2 3 3-3.5 3.5-3-3M11.4 11.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8z",
  up: "M18 15l-6-6-6 6",
  down: "M6 9l6 6 6-6",
  task: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
  copy: "M20 9h-9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
  external: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3",
  activity: "M22 12h-4l-3 9L9 3l-3 9H2",
};

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", ICONS[name] || ICONS.file);
  svg.append(p);
  return svg;
}

// DOM helpers

const $ = (id) => document.getElementById(id);

/** h("div.cls", {attr}, ...children). Strings become text nodes. */
function h(spec, props, ...kids) {
  const [tag, ...classes] = spec.split(".");
  const e = document.createElement(tag || "div");
  if (classes.length) e.className = classes.join(" ");
  if (props && (typeof props !== "object" || props instanceof Node || Array.isArray(props))) {
    kids.unshift(props);
    props = null;
  }
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "class") e.className += (e.className ? " " : "") + v;
      else if (k === "text") e.textContent = v;
      else if (k === "style") e.style.cssText = v;
      else if (k in e && typeof v !== "string") e[k] = v;
      else e.setAttribute(k, v === true ? "" : String(v));
    }
  }
  append(e, kids);
  return e;
}

function append(parent, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    parent.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return parent;
}

function btn(label, onclick, opts = {}) {
  const b = h("button.btn" + (opts.cls ? "." + opts.cls.split(" ").join(".") : ""), { type: opts.type || "button", onclick });
  if (opts.icon) b.append(icon(opts.icon));
  if (label) b.append(label);
  if (opts.disabled) b.disabled = true;
  return b;
}

function iconBtn(name, label, onclick, opts = {}) {
  const b = h("button.icon-btn" + (opts.cls ? "." + opts.cls : ""), { type: "button", "aria-label": label, title: label, onclick });
  if (opts.pressed !== undefined) b.setAttribute("aria-pressed", String(!!opts.pressed));
  b.append(icon(name));
  return b;
}

let fieldSeq = 0;
function field(label, control, hint) {
  const id = control.id || "f" + ++fieldSeq;
  control.id = id;
  const l = h("label.field", { for: id }, label);
  const wrap = h("div.field");
  wrap.append(l, control);
  if (hint) {
    const hid = id + "-hint";
    control.setAttribute("aria-describedby", hid);
    wrap.append(h("span.hint", { id: hid }, hint));
  }
  return wrap;
}

function input(props) {
  return h("input", Object.assign({ type: "text", autocomplete: "off" }, props));
}

function select(options, value, props) {
  const s = h("select", props);
  for (const o of options) {
    const opt = h("option", { value: o.value }, o.label);
    if (String(o.value) === String(value ?? "")) opt.selected = true;
    s.append(opt);
  }
  return s;
}

function stateBox(text, retry) {
  return h("div.state", { role: "status" }, text, retry ? btn("Coba lagi", retry, { cls: "sm" }) : null);
}

function empty(iconName, text, action) {
  return h("div.empty", icon(iconName), h("p", text), action || null);
}

let toastTimer = 0;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
}

// API

async function api(url, opts) {
  const init = Object.assign({ credentials: "same-origin", headers: { Accept: "application/json" } }, opts || {});
  if (init.json !== undefined) {
    init.method = init.method || "POST";
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(init.json);
    delete init.json;
  }
  const r = await fetch(url, init);
  let data = null;
  try {
    data = await r.json();
  } catch (e) {
    /* non-JSON, e.g. an Access login page */
  }
  if (!r.ok || data === null) {
    const err = new Error((data && data.error) || "HTTP " + r.status);
    err.status = r.status;
    throw err;
  }
  return data;
}

function reason(e) {
  if (e && e.status === 401) return "Sesi login berakhir. Muat ulang halaman untuk masuk lagi.";
  if (e instanceof TypeError) return "Koneksi terputus.";
  return (e && e.message) || "Kesalahan tidak dikenal.";
}

async function uploadFile(file) {
  const r = await fetch("/api/media?filename=" + encodeURIComponent(file.name), {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": file.type || "application/octet-stream", Accept: "application/json" },
    body: file,
  });
  let data = null;
  try {
    data = await r.json();
  } catch (e) {
    /* ignore */
  }
  if (!r.ok || !data) {
    const err = new Error((data && data.error) || "HTTP " + r.status);
    err.status = r.status;
    throw err;
  }
  return data;
}

const rawUrl = (id, download) => "/api/media/raw?id=" + encodeURIComponent(id) + (download ? "&download=1" : "");

// Time and formatting

const fmtTime = new Intl.DateTimeFormat("id", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const fmtDay = new Intl.DateTimeFormat("id", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
const fmtShort = new Intl.DateTimeFormat("id", { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const rtf = new Intl.RelativeTimeFormat("id", { numeric: "auto" });

function ago(sec) {
  if (!sec) return "belum pernah";
  const d = Math.max(0, Math.round(Date.now() / 1000 - sec));
  if (d < 60) return "baru saja";
  if (d < 3600) return rtf.format(-Math.round(d / 60), "minute");
  if (d < 86400) return rtf.format(-Math.round(d / 3600), "hour");
  if (d < 7 * 86400) return rtf.format(-Math.round(d / 86400), "day");
  return fmtShort.format(new Date(sec * 1000));
}

function shortTime(sec) {
  if (!sec) return "";
  const d = new Date(sec * 1000);
  return dayKey.format(d) === dayKey.format(new Date()) ? fmtTime.format(d) : fmtShort.format(d);
}

function timeEl(sec, text) {
  const t = h("time", { datetime: new Date(sec * 1000).toISOString(), title: fmtShort.format(new Date(sec * 1000)) + " WIB" });
  t.textContent = text || shortTime(sec);
  return t;
}

function bytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1048576) return (n / 1024).toFixed(0) + " KB";
  if (n < 1073741824) return (n / 1048576).toFixed(1) + " MB";
  return (n / 1073741824).toFixed(2) + " GB";
}

function ext(name) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name || "");
  return m ? m[1].toUpperCase() : "FILE";
}

const kindOf = (type) =>
  type && type.startsWith("image/") ? "image" : type && type.startsWith("video/") ? "video" : type && type.startsWith("audio/") ? "audio" : "file";

const URL_RE = /\bhttps?:\/\/[^\s<>"'`)\]]+/gi;
function linkify(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0].replace(/[.,;:!?]+$/, "");
    out.push(text.slice(last, m.index));
    out.push(h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, url));
    last = m.index + url.length;
  }
  out.push(text.slice(last));
  return out;
}

// Usage, as each Muse account reports it with usage_report.

const num = (v) => (v === null || v === undefined ? "?" : Number(v).toLocaleString("id", { maximumFractionDigits: 1 }));

/** Weekly percent used: the reported percent, or one computed from older used/limit reports. */
function progressBar(pct, label) {
  return h("div.progress", { role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": label }, h("span", { style: "width:" + pct + "%" }));
}

function usagePct(u) {
  if (u.weekly_percent !== null && u.weekly_percent !== undefined) return Math.round(u.weekly_percent);
  if (u.weekly_limit > 0 && u.weekly_used !== null && u.weekly_used !== undefined) return Math.min(100, Math.round((100 * u.weekly_used) / u.weekly_limit));
  return null;
}

/** Additional (top-up) tokens used, in percent, or null when the Muse has not reported it. */
function additionalPct(u) {
  return u.additional_percent === null || u.additional_percent === undefined ? null : Math.round(u.additional_percent);
}

/** True when Muse names an exhausted status, or both the weekly limit and the additional tokens are used up. */
function quotaExhausted(u) {
  const status = u.quota_status || "";
  if (status && status !== "SUFFICIENT" && /EXHAUST|DEPLET|EMPTY|LIMIT/.test(status)) return true;
  const pct = usagePct(u);
  const add = additionalPct(u);
  return pct !== null && pct >= 100 && add !== null && add >= 100;
}

/** Same threshold as Muse Hub: warn from 80% used, or when Muse names a status other than SUFFICIENT. */
function quotaWarning(u) {
  const pct = usagePct(u);
  const add = additionalPct(u);
  const status = u.quota_status || "";
  if (quotaExhausted(u)) return { cls: "rejected", text: "Kuota habis" };
  if (pct !== null && pct >= 100) {
    if (add !== null) return { cls: "pending", text: "Limit mingguan habis, memakai token tambahan" };
    return { cls: "rejected", text: "Limit mingguan habis" };
  }
  if (status && status !== "SUFFICIENT") return { cls: "pending", text: "Status kuota: " + status };
  if (pct !== null && pct >= 80) return { cls: "pending", text: "Kuota mingguan menipis" };
  return null;
}

const USAGE_WAIT_S = 15 * 60;

/** "pending" while a Perbarui request waits for a newer report (up to 15 minutes), "late" after that, else null. */
function usageRequestState(a) {
  const req = Number(a.usage_requested_at || 0);
  if (!req || Number(a.usage_at || 0) >= req) return null;
  return Date.now() / 1000 - req < USAGE_WAIT_S ? "pending" : "late";
}

/** Refresh control for one account: the Perbarui button, or the waiting / not answered state. */
function usageRefresh(a, after) {
  const state = usageRequestState(a);
  if (state === "pending") {
    return h("span.tag.pending", { role: "status" }, "Menunggu laporan dari Muse…");
  }
  const b = h("button.link-btn", { type: "button", "aria-label": (state === "late" ? "Minta lagi usage " : "Perbarui usage ") + a.display_name }, state === "late" ? "Coba lagi" : "Perbarui");
  b.onclick = async () => {
    b.disabled = true;
    b.textContent = "Mengirim…";
    const sent = await askUsage(a.account);
    if (sent && after) return after();
    b.disabled = false;
    b.textContent = state === "late" ? "Coba lagi" : "Perbarui";
  };
  if (state === "late") return h("span.row.wrap", { style: "gap:6px" }, h("span.tag.rejected", "Belum dibalas sejak " + ago(a.usage_requested_at)), b);
  return b;
}

function readyTag(v, exhausted) {
  if (exhausted) return h("span.tag.rejected", "Tidak bisa (kuota habis)");
  if (v === 1) return h("span.tag.ready", "Siap");
  if (v === 0) return h("span.tag.rejected", "Tidak siap");
  return h("span.tag", "Belum dilaporkan");
}

/** Latest self-reported Muse usage for an account row (or a history row). */
function usageBlock(u, compact) {
  const at = u.usage_at ?? u.reported_at;
  const out = at ? quotaExhausted(u) : false;
  const gen = [
    h("div.kv", h("span", "Generate gambar"), readyTag(at ? u.image_ready : null, out)),
    h("div.kv", h("span", "Generate video"), readyTag(at ? u.video_ready : null, out)),
  ];
  if (!at) return h("div.stack", { style: "gap:6px" }, gen, h("p.muted", { style: "font-size:12.5px" }, "Belum ada laporan usage. Tekan Perbarui."));
  const pct = usagePct(u);
  const add = additionalPct(u);
  const unit = u.usage_unit ?? u.unit ?? "";
  const warn = quotaWarning(u);
  const weekly = u.weekly_label || (pct !== null ? pct + "% terpakai" : u.weekly_used !== null && u.weekly_used !== undefined ? num(u.weekly_used) + " / " + num(u.weekly_limit) + (unit ? " " + unit : "") : "Belum dilaporkan");
  const left = u.bonus_label || (u.bonus_tokens !== null && u.bonus_tokens !== undefined ? num(u.bonus_tokens) + (unit ? " " + unit : "") : "");
  const extra = [add !== null ? add + "% terpakai" : "", left ? "sisa " + left : ""].filter(Boolean).join(" · ") || "Belum dilaporkan";
  const reset = u.reset_label || (u.resets_at ? "Reset " + fmtShort.format(new Date(u.resets_at * 1000)) + " WIB" : "");
  const stale = Date.now() / 1000 - at > 2 * 86400;
  const note = u.usage_note ?? u.note;
  return h(
    "div.stack",
    { style: "gap:6px" },
    gen,
    h("div.kv", h("span", "Weekly usage"), h("b", weekly)),
    pct !== null
      ? progressBar(pct, "Weekly usage terpakai")
      : null,
    h("div.kv", h("span", "Token tambahan"), h("b", extra)),
    add !== null ? progressBar(add, "Token tambahan terpakai") : null,
    warn ? h("div", h("span.tag." + warn.cls, warn.text)) : null,
    u.plan ? h("div.kv", h("span", "Paket"), h("b", u.plan)) : null,
    reset ? h("p.muted", { style: "font-size:12.5px" }, reset) : null,
    note && (!compact || u.image_ready === 0 || u.video_ready === 0) ? h("p", { style: "font-size:12.5px" }, note) : null,
    h("p.muted", { style: "font-size:12px" }, "Dilaporkan " + ago(at), stale ? h("span.tag.pending", { style: "margin-left:6px" }, "Lebih dari 2 hari, mungkin sudah berubah") : null),
  );
}

/** Sends "usage?" to one account (or all). Returns true when the request was sent. */
async function askUsage(account) {
  try {
    await api("/api/usage/ask", { json: { account: account || "all" } });
    toast(account ? "Permintaan usage dikirim ke " + displayName(account) : "Permintaan usage dikirim ke semua akun");
    return true;
  } catch (e) {
    toast("Gagal mengirim. " + reason(e));
    return false;
  }
}

// Shared state

const store = {
  accounts: [],
  byName: {},
  unread: {},
  approvals: 0,
  review: 0,
  loaded: false,
};

function online(a) {
  return a && a.last_seen && Date.now() / 1000 - a.last_seen < 300;
}

function displayName(account) {
  if (account === "user") return "Kamu";
  if (account === "all") return "Semua akun";
  if (account === "system") return "Sistem";
  const a = store.byName[account];
  return a ? a.display_name : account || "Tidak diketahui";
}

function initials(name) {
  const parts = String(name || "?").replace(/[-_.]/g, " ").trim().split(/\s+/);
  const s = parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2);
  return s.toUpperCase();
}

function avatar(account, size, withDot) {
  const isMe = account === "user";
  const a = store.byName[account];
  const color = isMe ? "#5b63e6" : a ? a.color : account === "all" ? "#4cc38a" : "#8a8f98";
  const label = isMe ? "Kamu" : displayName(account);
  const el = h("span.avatar" + (size ? "." + size : ""), { style: "--c:" + color, "aria-hidden": "true" }, isMe ? "ME" : initials(label));
  if (withDot && a) el.append(h("span.dot" + (online(a) ? ".on" : "")));
  return el;
}

async function refreshOverview() {
  const d = await api("/api/overview");
  store.accounts = d.accounts;
  store.byName = Object.fromEntries(d.accounts.map((a) => [a.account, a]));
  store.unread = d.unread;
  store.approvals = d.approvals_pending;
  store.review = d.tasks_review;
  store.loaded = true;
  renderRail();
}

function accountOptions(withNone, noneLabel) {
  const opts = store.accounts.map((a) => ({ value: a.account, label: a.display_name + " (" + a.account + ")" }));
  return withNone ? [{ value: "", label: noneLabel || "Belum ditugaskan" }, ...opts] : opts;
}

async function toggleBookmark(kind, ref, title, button) {
  try {
    const r = await api("/api/bookmarks/toggle", { json: { kind, ref: String(ref), title } });
    if (button) button.setAttribute("aria-pressed", String(r.bookmarked));
    toast(r.bookmarked ? "Disimpan ke Bookmark" : "Dihapus dari Bookmark");
    return r.bookmarked;
  } catch (e) {
    toast("Bookmark gagal. " + reason(e));
  }
}

function bookmarkBtn(kind, ref, title, on) {
  const b = iconBtn("bookmark", on ? "Hapus bookmark" : "Bookmark", () => toggleBookmark(kind, ref, title, b), { pressed: !!on });
  return b;
}

// Dialog

const dlg = {
  el: null,
  open(opts) {
    const d = $("dlg");
    this.el = d;
    d.className = opts.cls || "";
    const title = h("h2", { id: "dlg-title" }, opts.title);
    const head = h("div.dlg-head", opts.lead || null, title, iconBtn("x", "Tutup", () => this.close()));
    const body = h("div.dlg-body", opts.body);
    const parts = [head, body];
    if (opts.foot && opts.foot.length) parts.push(h("div.dlg-foot", opts.foot));
    const form = h("form.dlg", { method: "dialog", novalidate: true }, parts);
    if (opts.onsubmit) {
      form.addEventListener("submit", (ev) => {
        ev.preventDefault();
        opts.onsubmit(ev);
      });
    }
    d.replaceChildren(form);
    d.onclose = () => {
      d.replaceChildren();
      if (opts.onclose) opts.onclose();
    };
    if (!d.open) d.showModal();
    const first = body.querySelector("input:not([type=hidden]):not([readonly]), textarea, select");
    if (first && opts.focus !== false) first.focus();
    return { body, form };
  },
  close() {
    if ($("dlg").open) $("dlg").close();
  },
  get isOpen() {
    return $("dlg").open;
  },
};

$("dlg").addEventListener("click", (ev) => {
  // Click on the backdrop closes the dialog.
  if (ev.target === $("dlg")) dlg.close();
});

/** A button that opens a small action menu: arrow keys move, Escape closes and returns focus. */
function menuButton(label, items) {
  const wrap = h("div.menu-wrap");
  const list = h(
    "div.menu",
    { role: "menu", "aria-label": label, hidden: true },
    items.map((it) =>
      h(
        "button.menu-item" + (it.danger ? ".danger" : ""),
        {
          type: "button",
          role: "menuitem",
          tabindex: "-1",
          onclick: () => {
            close(true);
            it.onclick();
          },
        },
        icon(it.icon),
        it.label,
      ),
    ),
  );
  const trigger = iconBtn("more", label, () => (list.hidden ? open() : close(true)));
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", "false");
  const entries = () => [...list.querySelectorAll(".menu-item")];
  const outside = (ev) => {
    if (!wrap.contains(ev.target)) close(false);
  };
  function open() {
    list.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    entries()[0].focus();
    document.addEventListener("pointerdown", outside, true);
  }
  function close(refocus) {
    if (list.hidden) return;
    list.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (refocus) trigger.focus();
  }
  list.addEventListener("keydown", (ev) => {
    const all = entries();
    const i = all.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[ev.key];
    if (to !== undefined) {
      ev.preventDefault();
      all[(to + all.length) % all.length].focus();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      close(true);
    } else if (ev.key === "Tab") {
      close(false);
    }
  });
  wrap.append(trigger, list);
  return wrap;
}

function confirmDialog(title, text, okLabel, onok, danger) {
  const err = h("p.err", { role: "alert" });
  const ok = btn(okLabel, null, { cls: danger ? "danger" : "primary", type: "submit" });
  dlg.open({
    title,
    body: [h("p", text), err],
    foot: [btn("Batal", () => dlg.close(), { cls: "ghost" }), ok],
    onsubmit: async () => {
      ok.disabled = true;
      try {
        await onok();
        dlg.close();
      } catch (e) {
        err.textContent = reason(e);
        ok.disabled = false;
      }
    },
  });
}

// Rail and routing

const NAV_MAIN = [
  { id: "home", label: "Beranda", icon: "home", phone: true },
  { id: "chat", label: "Obrolan", icon: "chat", phone: true },
  { id: "kanban", label: "Kanban", icon: "kanban", phone: true },
  { id: "approvals", label: "Persetujuan", icon: "approve", phone: true },
  { id: "workers", label: "Worker", icon: "users" },
  { id: "workflow", label: "Workflow", icon: "flow" },
];
const NAV_CONTENT = [
  { id: "library", label: "Library", icon: "book" },
  { id: "gallery", label: "Galeri", icon: "image" },
  { id: "links", label: "Link", icon: "link" },
  { id: "bookmarks", label: "Bookmark", icon: "bookmark" },
];

function navCount(id) {
  if (id === "chat") return Object.values(store.unread).reduce((a, b) => a + b, 0);
  if (id === "approvals") return store.approvals;
  if (id === "kanban") return store.review;
  return 0;
}

function navButton(it, onclick) {
  const n = navCount(it.id);
  const b = h("button.nav" + (it.phone ? "" : ".desk-only"), { type: "button", onclick }, icon(it.icon), it.label);
  if (it.id === route.view) b.setAttribute("aria-current", "page");
  if (n > 0) {
    b.append(h("span.count", { "aria-hidden": "true" }, n > 99 ? "99+" : String(n)));
    b.append(h("span.sr", " (" + n + ")"));
  }
  return b;
}

/** Phones show four sections in the bottom bar; the rest and the theme switch live in this sheet. */
function openMore() {
  const items = [...NAV_MAIN, ...NAV_CONTENT].filter((it) => !it.phone);
  const dark = theme() === "dark";
  dlg.open({
    title: "Bagian lain",
    cls: "sheet",
    body: [
      h(
        "div.more-grid",
        items.map((it) =>
          navButton({ ...it, phone: true }, () => {
            dlg.close();
            go("#/" + it.id);
          }),
        ),
      ),
      btn(dark ? "Ganti ke mode terang" : "Ganti ke mode gelap", () => {
        $("theme-btn").click();
        dlg.close();
      }, { icon: dark ? "sun" : "moon" }),
    ],
  });
}

function renderMoreBtn() {
  const b = $("more-btn");
  const onSecondary = [...NAV_MAIN, ...NAV_CONTENT].some((it) => !it.phone && it.id === route.view);
  b.replaceChildren(icon("grid"), "Lainnya");
  if (onSecondary) b.setAttribute("aria-current", "page");
  else b.removeAttribute("aria-current");
}

function renderRail() {
  renderMoreBtn();
  for (const [boxId, items] of [
    ["rail-main", NAV_MAIN],
    ["rail-content", NAV_CONTENT],
  ]) {
    const box = $(boxId);
    box.replaceChildren(...items.map((it) => navButton(it, () => go("#/" + it.id))));
  }
}

function theme() {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}
function renderThemeBtn() {
  const b = $("theme-btn");
  const dark = theme() === "dark";
  b.replaceChildren(icon(dark ? "sun" : "moon"), dark ? "Terang" : "Gelap");
  b.setAttribute("aria-label", dark ? "Ganti ke mode terang" : "Ganti ke mode gelap");
}
$("more-btn").addEventListener("click", openMore);
$("theme-btn").addEventListener("click", () => {
  const next = theme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("theme", next);
  } catch (e) {
    /* private mode */
  }
  renderThemeBtn();
});
renderThemeBtn();

const route = { view: "", arg: "" };
let current = null; // mounted view object

function go(hash) {
  if (location.hash === hash) onRoute();
  else location.hash = hash;
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const i = raw.indexOf("/");
  const view = i < 0 ? raw : raw.slice(0, i);
  const arg = i < 0 ? "" : decodeURIComponent(raw.slice(i + 1));
  return { view: VIEWS[view] ? view : "home", arg };
}

function onRoute() {
  const next = parseHash();
  const same = current && route.view === next.view;
  route.view = next.view;
  route.arg = next.arg;
  renderRail();
  const nav = [...NAV_MAIN, ...NAV_CONTENT].find((it) => it.id === next.view);
  document.title = (nav ? nav.label + " · " : "") + "Muse Studio";
  if (dlg.isOpen) dlg.close();
  if (same && current.update) {
    current.update(next.arg);
    return;
  }
  if (current && current.unmount) current.unmount();
  current = VIEWS[next.view]();
  $("stage").replaceChildren(current.el);
  current.mount(next.arg);
}

function viewHead(title, sub, ...actions) {
  const sid = sub ? h("p.sub", sub) : null;
  return h("header.view-head", h("div.grow", h("h1", title), sid), actions);
}

// Beranda (brief)

function homeView() {
  const body = h("div.view-body");
  const el = h("section.view", { "aria-labelledby": "home-h" });
  const greet = h("h1", { id: "home-h" });
  const date = h("p.sub");
  el.append(h("header.view-head", h("div.grow", greet, date)), body);

  async function load() {
    try {
      const d = await api("/api/brief");
      render(d);
    } catch (e) {
      body.replaceChildren(stateBox("Gagal memuat ringkasan. " + reason(e), load));
    }
  }

  function render(d) {
    const hr = Number(new Intl.DateTimeFormat("en", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date()));
    greet.textContent = hr < 11 ? "Selamat pagi" : hr < 15 ? "Selamat siang" : hr < 18 ? "Selamat sore" : "Selamat malam";
    date.textContent = fmtDay.format(new Date()) + " · WIB";
    // Left column: what needs the owner, and what is moving.
    const needs = [];
    for (const a of d.approvals) needs.push(approvalItem(a, load));
    for (const tk of d.review) {
      needs.push(
        h(
          "button.item",
          { type: "button", onclick: () => openTask(tk.id, load) },
          avatar(tk.assignee, "sm"),
          h("div.grow", h("p.t", tk.title), h("p.s", displayName(tk.assignee) + " · minta review · " + ago(tk.updated_at))),
          h("span.tag.review", "Review"),
        ),
      );
    }
    for (const a of store.accounts) {
      const warn = a.usage_at ? quotaWarning(a) : null;
      if (!warn) continue;
      needs.push(
        h(
          "button.item",
          { type: "button", onclick: () => go("#/workers/" + a.account) },
          avatar(a.account, "sm"),
          h("div.grow", h("p.t", a.display_name + ": " + warn.text.toLowerCase()), h("p.s", (a.weekly_label || usagePct(a) + "% terpakai") + " · dilaporkan " + ago(a.usage_at))),
          h("span.tag." + warn.cls, "Kuota"),
        ),
      );
    }
    const left = h(
      "div",
      h("h2.section-title", "Butuh kamu", h("span.n", String(needs.length))),
      needs.length ? needs : h("p.card.muted", "Tidak ada yang menunggu keputusanmu."),
      h("h2.section-title", "Sedang dikerjakan", h("span.n", String(d.doing.length))),
      d.doing.length
        ? d.doing.map((tk) =>
            h(
              "button.item",
              { type: "button", onclick: () => openTask(tk.id, load) },
              avatar(tk.assignee, "sm"),
              h(
                "div.grow.stack",
                { style: "gap:6px" },
                h("div", h("p.t", tk.title), h("p.s", displayName(tk.assignee) + " · " + ago(tk.updated_at))),
                progressBar(tk.progress, "Progres"),
              ),
              h("span.muted", tk.progress + "%"),
            ),
          )
        : h("p.card.muted", "Belum ada tugas yang sedang dikerjakan."),
      h("h2.section-title", "Workflow berjalan"),
      d.runs.length
        ? d.runs.map((r) =>
            h(
              "button.item",
              { type: "button", onclick: () => go("#/workflow/runs") },
              icon("flow"),
              h(
                "div.grow.stack",
                { style: "gap:6px" },
                h("p.t", r.name),
                progressBar(Math.round((100 * r.done) / Math.max(1, r.steps)), "Langkah selesai"),
              ),
              h("span.muted", r.done + "/" + r.steps),
            ),
          )
        : h("p.card.muted", "Tidak ada workflow yang berjalan."),
    );

    const workers = h(
      "div.workers-strip",
      d.accounts.length
        ? d.accounts.map((a) =>
            h(
              "button.item",
              { type: "button", style: "width:auto;flex:1 1 200px", onclick: () => go("#/chat/dm:" + a.account) },
              avatar(a.account, "sm", true),
              h("div.grow", h("p.t.clip", a.display_name), h("p.s.clip", a.current_task ? "#" + a.current_task : online(a) ? "online" : "aktif " + ago(a.last_seen))),
            ),
          )
        : h("p.card.muted", "Belum ada akun Muse. Tambahkan di Worker."),
    );
    const right = h(
      "div",
      h("h2.section-title", "Worker", h("button.link-btn", { type: "button", onclick: () => go("#/workers") }, "Kelola")),
      workers,
      h("h2.section-title", "Rutinitas berikutnya", h("button.link-btn", { type: "button", onclick: () => go("#/workflow/routines") }, "Atur")),
      d.routines.length
        ? h(
            "ul.card.activity",
            d.routines.map((r) => h("li", timeEl(r.next_run_at, shortTime(r.next_run_at)), h("span.grow", r.name + " → " + displayName(r.target)))),
          )
        : h("p.card.muted", "Belum ada rutinitas."),
      h("h2.section-title", "Aktivitas terbaru"),
      d.activity.length ? h("ul.card.activity", d.activity.map(activityItem)) : h("p.card.muted", "Belum ada aktivitas."),
    );
    body.replaceChildren(h("div.home-grid", left, right));
  }

  return { el, mount: load, refresh: () => !dlg.isOpen && load() };
}

function activityItem(a) {
  return h("li", timeEl(a.created_at, ago(a.created_at)), h("span.grow", h("b", displayName(a.actor)), " " + a.summary));
}

function approvalItem(a, after) {
  const note = input({ placeholder: "Catatan (opsional)", "aria-label": "Catatan untuk " + displayName(a.account), maxlength: 1000 });
  const err = h("p.err", { role: "alert" });
  async function decide(decision, b) {
    b.disabled = true;
    try {
      await api("/api/approvals/decide", { json: { id: a.id, decision, note: note.value } });
      toast(decision === "approved" ? "Disetujui" : "Ditolak");
      await refreshOverview();
      if (after) after();
    } catch (e) {
      err.textContent = reason(e);
      b.disabled = false;
    }
  }
  const ok = btn("Setujui", () => decide("approved", ok), { cls: "primary sm" });
  const no = btn("Tolak", () => decide("rejected", no), { cls: "danger sm" });
  return h(
    "div.item",
    avatar(a.account, "sm"),
    h(
      "div.grow.stack",
      { style: "gap:8px" },
      h(
        "div",
        h("p.t", a.title),
        h("p.s", displayName(a.account) + " · " + ago(a.created_at) + (a.task_id ? " · tugas #" + a.task_id : "")),
        a.detail ? h("p", { style: "margin-top:6px;white-space:pre-wrap" }, a.detail) : null,
      ),
      h("div.row.wrap", note, ok, no),
      err,
    ),
  );
}

// Obrolan

function chatView() {
  const st = { channel: null, lastId: 0, loading: false, filter: "", chFilter: "", pending: null, details: matchMedia("(min-width: 1181px)").matches, lastDay: "" };

  const chSearch = input({ type: "search", placeholder: "Cari kanal", "aria-label": "Cari kanal" });
  const chList = h("ul.ch-list", { "aria-label": "Kanal" });
  const chState = h("div");
  const chPane = h("div.ch-pane", h("label.search", icon("search"), chSearch), chState, chList);

  const title = h("h1", { id: "convo-h", tabindex: "-1" }, "Pilih kanal");
  const sub = h("p.sub");
  const searchToggle = iconBtn("search", "Cari pesan", () => {
    filterBox.hidden = !filterBox.hidden;
    if (!filterBox.hidden) filterInput.focus();
    else {
      filterInput.value = "";
      applyFilter("");
    }
  });
  const detailsToggle = iconBtn("panel", "Detail kanal", () => setDetails(!st.details), { pressed: st.details });
  const back = iconBtn("back", "Kembali ke daftar kanal", () => {
    chat.dataset.pane = "list";
  }, { cls: "back" });
  const head = h("div.convo-head", back, h("div.grow", title, sub), searchToggle, detailsToggle);
  const filterInput = input({ type: "search", placeholder: "Saring pesan di kanal ini", "aria-label": "Saring pesan" });
  const filterBox = h("div.msg-filter", { hidden: true }, filterInput);
  const msgs = h("ol.msgs", { "aria-labelledby": "convo-h", "aria-live": "polite" });
  const msgState = h("div");

  const fileInput = h("input", { type: "file", hidden: true });
  const textarea = h("textarea", { rows: 1, maxlength: 2000, placeholder: "Tulis pesan", "aria-label": "Pesan" });
  const sendBtn = h("button.icon-btn", { type: "submit", "aria-label": "Kirim", title: "Kirim (Ctrl+Enter)" }, icon("send"));
  const attachBtn = iconBtn("clip", "Lampirkan file", () => fileInput.click());
  const pendingBox = h("div.pending-file", { hidden: true });
  const sendErr = h("span.err", { role: "alert" });
  const composer = h(
    "form.composer",
    { hidden: true, novalidate: true },
    pendingBox,
    h("div.composer-box", attachBtn, textarea, sendBtn, fileInput),
    h("div.meta", h("span", "Ctrl + Enter untuk mengirim"), sendErr),
  );
  const readonlyNote = h("p.note", { hidden: true }, "Hanya baca: percakapan antar akun Muse. Untuk ikut bicara, buka kanal akun atau Semua akun.");
  const convo = h("section.convo", { "aria-label": "Percakapan" }, head, filterBox, msgState, msgs, composer, readonlyNote);

  const details = h("aside.details", { "aria-labelledby": "det-h", tabindex: "-1", hidden: !st.details });
  const chat = h("div.chat", { "data-pane": "list" }, chPane, convo, details);
  const el = h("section.view", { "aria-label": "Obrolan" }, chat);

  function channels() {
    return [
      { id: "all", account: "all", name: "Semua akun", sub: "Pesan untuk setiap Muse" },
      ...store.accounts.map((a) => ({
        id: "dm:" + a.account,
        account: a.account,
        name: a.display_name,
        sub: a.last_message || (online(a) ? "online" : "aktif " + ago(a.last_seen)),
        time: a.last_seen,
        online: online(a),
      })),
      { id: "muse", account: null, name: "Antar Muse", sub: "Percakapan antar akun, hanya baca" },
    ];
  }

  function renderChannels() {
    const q = st.chFilter.toLowerCase();
    const list = channels().filter((c) => !q || c.name.toLowerCase().includes(q) || c.id.includes(q));
    chState.replaceChildren(store.accounts.length === 0 ? h("p.state", "Belum ada akun Muse. Tambahkan di menu Worker.") : "");
    chList.replaceChildren(
      ...list.map((c) => {
        const n = store.unread[c.id] || 0;
        const av = c.account ? avatar(c.account, null, c.id.startsWith("dm:")) : h("span.avatar", { style: "--c:#f0b44c", "aria-hidden": "true" }, icon("users"));
        const b = h(
          "button.ch",
          { type: "button", onclick: () => go("#/chat/" + c.id) },
          av,
          h(
            "span.ch-main",
            h("span.ch-top", h("span.ch-name", c.name, c.id.startsWith("dm:") ? h("span.sr", c.online ? ", online" : ", offline") : null), c.time ? h("span.ch-time", shortTime(c.time)) : null),
            h("span.ch-bot", h("span.ch-sub", c.sub), n > 0 && c.id !== st.channel ? h("span.badge", { "aria-label": n + " belum dibaca" }, n > 99 ? "99+" : String(n)) : null),
          ),
        );
        if (c.id === st.channel) b.setAttribute("aria-current", "true");
        return h("li", b);
      }),
    );
  }
  chSearch.addEventListener("input", () => {
    st.chFilter = chSearch.value.trim();
    renderChannels();
  });

  // Below 1180px the panel covers the conversation, so it takes focus and Escape closes it.
  const overlay = window.matchMedia("(max-width: 1180px)");
  function setDetails(on) {
    st.details = on;
    details.hidden = !on;
    detailsToggle.setAttribute("aria-pressed", String(on));
    if (on) {
      loadDetails();
      if (overlay.matches) details.focus();
    } else if (overlay.matches && details.contains(document.activeElement)) {
      detailsToggle.focus();
    }
  }
  details.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && overlay.matches) {
      ev.stopPropagation();
      details.hidden = true;
      st.details = false;
      detailsToggle.setAttribute("aria-pressed", "false");
      detailsToggle.focus();
    }
  });

  function applyFilter(q) {
    st.filter = q.toLowerCase();
    for (const li of msgs.querySelectorAll(".msg")) {
      li.hidden = !!st.filter && !li.dataset.text.includes(st.filter);
    }
  }
  filterInput.addEventListener("input", () => applyFilter(filterInput.value.trim()));

  function renderMsg(m) {
    const mine = m.from_account === "user";
    const items = [];
    const d = new Date(m.created_at * 1000);
    const dk = dayKey.format(d);
    if (dk !== st.lastDay) {
      st.lastDay = dk;
      items.push(h("li.day-sep", fmtDay.format(d)));
    }
    let who = mine ? "Kamu" : displayName(m.from_account);
    if (st.channel === "muse") who += " → " + displayName(m.to_account);
    else if (st.channel === "all" && mine) who = "Kamu → semua";
    const bubble = h("div.bubble", h("p.who", who));
    if (m.media_id) bubble.append(attachment(m));
    bubble.append(h("p.text", linkify(m.body)));
    const mark = bookmarkBtn("message", m.id, who + ": " + m.body.slice(0, 80), m.bookmarked);
    bubble.append(h("div.bubble-foot", mark, timeEl(m.created_at, fmtTime.format(d))));
    const li = h("li.msg" + (mine ? ".mine" : ""), avatar(m.from_account, "sm"), bubble);
    li.dataset.text = (who + " " + m.body + " " + (m.media_filename || "")).toLowerCase();
    if (st.filter && !li.dataset.text.includes(st.filter)) li.hidden = true;
    items.push(li);
    return items;
  }

  function attachment(m) {
    const kind = kindOf(m.media_type);
    if (kind === "image") {
      return h("button.attach", { type: "button", style: "border:0;padding:0;display:block;width:100%", onclick: () => openMedia({ id: m.media_id, filename: m.media_filename, content_type: m.media_type, size: m.media_size }) }, h("img", { src: rawUrl(m.media_id), alt: m.media_filename, loading: "lazy", width: 640, height: 480 }));
    }
    if (kind === "video") return h("div.attach", h("video", { src: rawUrl(m.media_id), controls: true, preload: "metadata", width: 640, height: 360 }));
    if (kind === "audio") return h("div.attach", { style: "background:none" }, h("audio", { src: rawUrl(m.media_id), controls: true, style: "width:100%" }));
    return h(
      "a.attach.attach-file",
      { href: rawUrl(m.media_id, true), download: m.media_filename || "" },
      h("span.file-ico", { style: "width:38px;height:38px" }, ext(m.media_filename).slice(0, 4)),
      h("span.grow", h("span.clip", { style: "display:block" }, m.media_filename || "file"), h("span", { style: "font-size:12px;opacity:.8" }, m.media_size ? bytes(m.media_size) : "")),
      icon("download"),
    );
  }

  async function markRead(channel, lastId) {
    try {
      await api("/api/read", { json: { channel, last_id: lastId } });
      if (store.unread[channel]) {
        store.unread[channel] = 0;
        renderRail();
        renderChannels();
      }
    } catch (e) {
      /* next poll shows the badge again */
    }
  }

  async function loadMessages(initial) {
    const channel = st.channel;
    if (!channel || st.loading) return;
    st.loading = true;
    try {
      const d = await api("/api/messages?channel=" + encodeURIComponent(channel) + "&after=" + st.lastId);
      if (channel !== st.channel) return;
      const nearBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 120;
      for (const m of d.messages) append(msgs, renderMsg(m));
      if (d.messages.length) {
        st.lastId = d.messages[d.messages.length - 1].id;
        markRead(channel, st.lastId);
        if (!initial && st.details) loadDetails();
      }
      msgState.replaceChildren(msgs.children.length === 0 ? empty("chat", "Belum ada pesan di kanal ini.") : "");
      if (initial || nearBottom) msgs.scrollTop = msgs.scrollHeight;
    } catch (e) {
      if (channel === st.channel) msgState.replaceChildren(stateBox("Gagal memuat pesan. " + reason(e), () => loadMessages(initial)));
    } finally {
      st.loading = false;
    }
  }

  async function loadDetails() {
    const channel = st.channel;
    if (!channel || !st.details) return;
    const headEl = h("div.details-head", h("h2", { id: "det-h" }, "Detail kanal"), iconBtn("x", "Tutup detail", () => setDetails(false)));
    try {
      const d = await api("/api/channel?channel=" + encodeURIComponent(channel));
      if (channel !== st.channel) return;
      const parts = [headEl];
      if (channel.startsWith("dm:")) {
        const acc = channel.slice(3);
        const a = store.byName[acc];
        parts.push(
          h(
            "div.who-card",
            avatar(acc, "lg", true),
            h("div.grow", h("p", { style: "font-weight:700;font-size:15px" }, displayName(acc)), h("p.muted.mono", "@" + acc), h("p.muted", { style: "font-size:12.5px" }, online(a) ? "online" : "aktif " + ago(a && a.last_seen))),
          ),
          a && a.current_task ? h("p.card", { style: "font-size:13px" }, h("span.muted", "Sedang mengerjakan "), "#" + a.current_task) : null,
          a ? h("div.stack", { style: "gap:4px" }, h("div.kv", h("span", "Generate gambar"), readyTag(a.usage_at ? a.image_ready : null, a.usage_at && quotaExhausted(a))), h("div.kv", h("span", "Generate video"), readyTag(a.usage_at ? a.video_ready : null, a.usage_at && quotaExhausted(a)))) : null,
          h(
            "div.quick",
            quick("task", "Tugas baru untuk " + displayName(acc), () => openTask(null, null, { assignee: acc })),
            quick("kanban", "Lihat Kanban " + displayName(acc), () => go("#/kanban/" + acc)),
            quick("users", "Profil dan token " + displayName(acc), () => go("#/workers/" + acc)),
            quick("approve", "Persetujuan", () => go("#/approvals")),
          ),
        );
      } else {
        parts.push(h("p.muted", d.members + " akun Muse, " + d.online + " online"));
      }
      parts.push(
        h("h3.section-title", h("span", "Foto & Video", h("span.n", String(d.media_total))), d.media_total ? h("button.link-btn", { type: "button", onclick: () => go("#/gallery") }, "Lihat semua") : null),
        d.media.length ? h("div.thumbs", d.media.map((m) => thumb(m))) : h("p.muted", "Belum ada foto atau video di kanal ini. Kirim lewat tombol Lampirkan file di kotak pesan."),
        h("h3.section-title", h("span", "File", h("span.n", String(Math.max(0, d.files_total)))), d.files_total > 0 ? h("button.link-btn", { type: "button", onclick: () => go("#/gallery/file") }, "Lihat semua") : null),
        d.files.length
          ? h("ul", d.files.map((f) => h("li", h("a.file-row", { href: rawUrl(f.id, true), download: f.filename, style: "color:inherit;text-decoration:none" }, h("span.file-ico", ext(f.filename).slice(0, 4)), h("span.grow", h("p.t.clip", f.filename), h("p.s", bytes(f.size) + " · " + displayName(f.uploaded_by)))))))
          : h("p.muted", "Belum ada file selain gambar dan video di kanal ini."),
        h("h3.section-title", h("span", "Link", h("span.n", String(d.links_total))), d.links_total ? h("button.link-btn", { type: "button", onclick: () => go("#/links") }, "Lihat semua") : null),
        d.links.length ? h("ul", d.links.map((l) => h("li", linkRow(l)))) : h("p.muted", "Belum ada link yang dikirim di kanal ini."),
      );
      details.replaceChildren(...parts.filter(Boolean));
    } catch (e) {
      details.replaceChildren(headEl, stateBox("Gagal memuat detail. " + reason(e), loadDetails));
    }
  }

  function quick(iconName, label, onclick) {
    return iconBtn(iconName, label, onclick, { cls: "boxed" });
  }

  function openChannel(id) {
    if (!/^(all|muse|dm:[a-z0-9._-]{1,40})$/.test(id)) id = "all";
    st.channel = id;
    st.lastId = 0;
    st.lastDay = "";
    msgs.replaceChildren();
    const c = channels().find((x) => x.id === id);
    title.textContent = c ? c.name : id;
    if (id.startsWith("dm:")) {
      const a = store.byName[id.slice(3)];
      sub.textContent = "@" + id.slice(3) + " · " + (online(a) ? "online" : "aktif " + ago(a && a.last_seen));
    } else if (id === "all") {
      sub.textContent = store.accounts.length + " akun, " + store.accounts.filter(online).length + " online";
    } else sub.textContent = "Hanya baca";
    const ro = id === "muse";
    composer.hidden = ro;
    readonlyNote.hidden = !ro;
    textarea.placeholder = "Pesan untuk " + (id === "all" ? "semua akun" : c ? c.name : id);
    sendErr.textContent = "";
    chat.dataset.pane = "convo";
    renderChannels();
    msgState.replaceChildren(stateBox("Memuat pesan…"));
    loadMessages(true);
    loadDetails();
    if (!matchMedia("(min-width: 861px)").matches) title.focus();
  }

  // Composer
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if (!f) return;
    pendingBox.hidden = false;
    pendingBox.replaceChildren(icon("clip"), h("span.grow.clip", "Mengunggah " + f.name + "…"));
    try {
      const r = await uploadFile(f);
      st.pending = r;
      pendingBox.replaceChildren(icon("clip"), h("span.grow.clip", r.filename + " · " + bytes(r.size)), iconBtn("x", "Batalkan lampiran", clearPending));
    } catch (e) {
      st.pending = null;
      pendingBox.replaceChildren(h("span.err.grow", "Upload gagal. " + reason(e)), iconBtn("x", "Tutup", clearPending));
    }
  });
  function clearPending() {
    st.pending = null;
    pendingBox.hidden = true;
    pendingBox.replaceChildren();
  }
  composer.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    let text = textarea.value.trim();
    if (!text && st.pending) text = st.pending.filename;
    if (!text) {
      sendErr.textContent = "Tulis pesannya dulu.";
      textarea.focus();
      return;
    }
    sendBtn.disabled = true;
    sendErr.textContent = "";
    try {
      await api("/api/messages", { json: { channel: st.channel, body: text, media_id: st.pending ? st.pending.id : undefined } });
      textarea.value = "";
      textarea.style.height = "";
      clearPending();
      await loadMessages(false);
      msgs.scrollTop = msgs.scrollHeight;
    } catch (e) {
      sendErr.textContent = "Pesan belum terkirim. " + reason(e);
    } finally {
      sendBtn.disabled = false;
      textarea.focus();
    }
  });
  textarea.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      composer.requestSubmit();
    }
  });
  textarea.addEventListener("input", () => {
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 180) + "px";
  });

  return {
    el,
    mount(arg) {
      renderChannels();
      if (arg) openChannel(arg);
      else if (matchMedia("(min-width: 861px)").matches) openChannel("all");
      else {
        chat.dataset.pane = "list";
        msgState.replaceChildren(empty("chat", "Pilih kanal untuk mulai."));
      }
    },
    update(arg) {
      if (arg && arg !== st.channel) openChannel(arg);
      else if (!arg) chat.dataset.pane = "list";
    },
    refresh() {
      renderChannels();
      loadMessages(false);
    },
  };
}

function thumb(m) {
  const kind = kindOf(m.content_type);
  const inner =
    kind === "image"
      ? h("img", { src: rawUrl(m.id), alt: "", loading: "lazy" })
      : kind === "video"
        ? [h("video", { src: rawUrl(m.id) + "#t=0.5", preload: "metadata", muted: true }), h("span.play", "Video")]
        : h("span.file-big", ext(m.filename));
  return h("button.thumb", { type: "button", "aria-label": "Buka " + m.filename, onclick: () => openMedia(m) }, inner);
}

function linkRow(l) {
  return h(
    "a.link-row",
    { href: l.url, target: "_blank", rel: "noopener noreferrer" },
    h("span.file-ico", (l.host[0] || "?").toUpperCase()),
    h("span.grow", h("p.t.clip", l.host), h("p.s.clip", l.url)),
  );
}

// Kanban

function kanbanView() {
  const st = { tasks: [], who: "", dragging: null };
  const chips = h("div.chips", { role: "group", "aria-label": "Saring menurut akun" });
  const board = h("div.board");
  const body = h("div.view-body", board);
  const el = h(
    "section.view",
    { "aria-labelledby": "kb-h" },
    h("header.view-head", h("div.grow", h("h1", { id: "kb-h" }, "Kanban progres"), h("p.sub", "Seret kartu antar kolom, atau buka kartu untuk mengubah status.")), btn("Tugas", () => openTask(null, load, { assignee: st.who && st.who !== "-" ? st.who : "" }), { cls: "primary", icon: "plus" })),
    h("div", { style: "padding:0 24px 12px" }, chips),
    body,
  );

  function renderChips() {
    const opts = [{ v: "", l: "Semua" }, ...store.accounts.map((a) => ({ v: a.account, l: a.display_name })), { v: "-", l: "Belum ditugaskan" }];
    chips.replaceChildren(
      ...opts.map((o) => h("button.chip", { type: "button", "aria-pressed": String(st.who === o.v), onclick: () => go("#/kanban/" + o.v) }, o.l)),
    );
  }

  async function load() {
    try {
      const d = await api("/api/tasks");
      st.tasks = d.tasks;
      render();
    } catch (e) {
      board.replaceChildren(stateBox("Gagal memuat tugas. " + reason(e), load));
    }
  }

  function render() {
    renderChips();
    const tasks = st.tasks.filter((t) => !st.who || (st.who === "-" ? !t.assignee : t.assignee === st.who));
    board.replaceChildren(
      ...STATUSES.map((s) => {
        const list = tasks.filter((t) => t.status === s.id).sort((a, b) => a.position - b.position);
        const colList = h("div.col-list", { "data-status": s.id });
        for (const t of list) colList.append(card(t));
        const col = h(
          "section.col",
          { "aria-label": s.label + ", " + list.length + " tugas" },
          h("h2.col-head", h("span.bar", { style: "background:" + s.color }), s.label, h("span.n", String(list.length))),
          colList,
          list.length === 0 ? h("p.muted", { style: "padding:4px 6px;font-size:12.5px" }, s.id === "done" ? "Tugas selesai 30 hari terakhir tampil di sini." : "Kosong") : null,
        );
        wireDrop(col, colList, s.id);
        return col;
      }),
    );
  }

  function card(t) {
    const c = h(
      "button.task",
      { type: "button", draggable: "true", "data-id": t.id, onclick: () => openTask(t.id, load) },
      h("p.t", t.title),
      t.run_name ? h("span.tag", { style: "justify-self:start" }, icon("flow"), t.run_name) : null,
      t.progress > 0 && t.status !== "done" ? progressBar(t.progress, "Progres") : null,
      h(
        "div.meta",
        t.assignee ? avatar(t.assignee, "xs") : null,
        h("span.grow.clip", t.assignee ? displayName(t.assignee) : "Belum ditugaskan"),
        t.notes ? h("span", { title: t.notes + " catatan" }, "💬 " + t.notes) : null,
        h("span", "#" + t.id),
      ),
    );
    c.addEventListener("dragstart", (ev) => {
      st.dragging = t;
      c.classList.add("dragging");
      ev.dataTransfer.effectAllowed = "move";
      ev.dataTransfer.setData("text/plain", String(t.id));
    });
    c.addEventListener("dragend", () => {
      st.dragging = null;
      c.classList.remove("dragging");
      for (const x of board.querySelectorAll(".col.drop")) x.classList.remove("drop");
    });
    return c;
  }

  function wireDrop(col, colList, status) {
    col.addEventListener("dragover", (ev) => {
      if (!st.dragging) return;
      ev.preventDefault();
      col.classList.add("drop");
    });
    col.addEventListener("dragleave", (ev) => {
      if (!col.contains(ev.relatedTarget)) col.classList.remove("drop");
    });
    col.addEventListener("drop", async (ev) => {
      ev.preventDefault();
      col.classList.remove("drop");
      const t = st.dragging;
      if (!t) return;
      const cards = [...colList.querySelectorAll(".task")].filter((x) => Number(x.dataset.id) !== t.id);
      const after = cards.find((x) => ev.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
      const pos = (id) => st.tasks.find((x) => x.id === Number(id)).position;
      let position;
      if (!cards.length) position = 1;
      else if (!after) position = pos(cards[cards.length - 1].dataset.id) + 1;
      else {
        const i = cards.indexOf(after);
        const next = pos(after.dataset.id);
        position = i === 0 ? next - 1 : (pos(cards[i - 1].dataset.id) + next) / 2;
      }
      const prevStatus = t.status;
      t.status = status;
      t.position = position;
      render();
      try {
        await api("/api/tasks/update", { json: { id: t.id, status, position } });
        if (prevStatus !== status) toast("#" + t.id + " dipindah ke " + STATUS_LABEL[status]);
        await refreshOverview();
        load();
      } catch (e) {
        toast("Gagal memindah tugas. " + reason(e));
        load();
      }
    });
  }

  return {
    el,
    mount(arg) {
      st.who = arg || "";
      renderChips();
      board.replaceChildren(stateBox("Memuat tugas…"));
      load();
    },
    update(arg) {
      st.who = arg || "";
      render();
    },
    refresh() {
      if (!st.dragging && !dlg.isOpen) load();
    },
  };
}

/** Opens a task (id) or the new-task form (id null). `after` runs after a change. */
async function openTask(id, after, preset) {
  const done = async () => {
    await refreshOverview().catch(() => {});
    if (after) after();
    else if (current && current.refresh) current.refresh();
  };
  const err = h("p.err", { role: "alert" });
  if (!id) {
    const title = input({ maxlength: 140, required: true });
    const body = h("textarea", { maxlength: 4000, rows: 4 });
    const who = select(accountOptions(true), preset && preset.assignee);
    const status = select(STATUSES.map((s) => ({ value: s.id, label: s.label })), "todo");
    const save = btn("Buat tugas", null, { cls: "primary", type: "submit" });
    dlg.open({
      title: "Tugas baru",
      body: [field("Judul", title), field("Instruksi", body, "Muse yang ditugaskan menerima ini sebagai pesan."), h("div.fields", field("Ditugaskan ke", who), field("Kolom", status)), err],
      foot: [btn("Batal", () => dlg.close(), { cls: "ghost" }), save],
      onsubmit: async () => {
        save.disabled = true;
        try {
          const r = await api("/api/tasks", { json: { title: title.value, body: body.value, assignee: who.value, status: status.value } });
          dlg.close();
          toast("Tugas #" + r.id + " dibuat");
          done();
        } catch (e) {
          err.textContent = reason(e);
          save.disabled = false;
        }
      },
    });
    return;
  }

  let d;
  try {
    d = await api("/api/task?id=" + id);
  } catch (e) {
    toast("Gagal membuka tugas. " + reason(e));
    return;
  }
  const t = d.task;
  const title = input({ maxlength: 140, value: t.title });
  const body = h("textarea", { maxlength: 4000, rows: 4 });
  body.value = t.body;
  const who = select(accountOptions(true), t.assignee);
  const status = select(STATUSES.map((s) => ({ value: s.id, label: s.label })), t.status);
  const progress = input({ type: "number", min: 0, max: 100, step: 5, value: t.progress });
  const note = h("textarea", { rows: 2, maxlength: 2000, placeholder: "Catatan atau arahan; Muse yang ditugaskan ikut menerimanya" });
  const save = btn("Simpan", null, { cls: "primary", type: "submit" });
  const del = btn("Hapus", () =>
    confirmDialog("Hapus tugas #" + t.id + "?", "Tugas dan catatannya dihapus permanen.", "Hapus", async () => {
      await api("/api/tasks/delete", { json: { id: t.id } });
      toast("Tugas dihapus");
      done();
    }, true),
    { cls: "danger ghost left", icon: "trash" },
  );
  const notes = d.notes.length
    ? h("ul.notes", d.notes.map((n) => h("li", h("div.h", h("b", displayName(n.author)), timeEl(n.created_at, ago(n.created_at))), h("p", n.body))))
    : h("p.muted", "Belum ada catatan.");
  const approvals = d.approvals.length
    ? h("ul", d.approvals.map((a) => h("li.row", { style: "padding:4px 0" }, h("span.tag." + a.status, a.status === "pending" ? "Menunggu" : a.status === "approved" ? "Disetujui" : "Ditolak"), h("span.grow", a.title))))
    : null;
  dlg.open({
    cls: "drawer",
    title: "#" + t.id,
    lead: bookmarkBtn("task", t.id, t.title, t.bookmarked),
    body: [
      t.run_name ? h("p.tag", { style: "justify-self:start" }, icon("flow"), "Workflow: " + t.run_name) : null,
      field("Judul", title),
      field("Instruksi", body),
      h("div.fields", field("Ditugaskan ke", who), field("Kolom", status), h("div.narrow", field("Progres %", progress))),
      h("p.muted", { style: "font-size:12.5px" }, "Dibuat " + displayName(t.created_by) + ", " + fmtShort.format(new Date(t.created_at * 1000)) + " · diubah " + ago(t.updated_at)),
      approvals ? h("div", h("h3.section-title", "Persetujuan terkait"), approvals) : null,
      h("h3.section-title", "Catatan", h("span.n", String(d.notes.length))),
      notes,
      field("Tambah catatan", note),
      err,
    ],
    foot: [del, btn("Tutup", () => dlg.close(), { cls: "ghost" }), save],
    focus: false,
    onsubmit: async () => {
      save.disabled = true;
      try {
        const payload = { id: t.id };
        if (title.value.trim() !== t.title) payload.title = title.value;
        if (body.value !== t.body) payload.body = body.value;
        if (who.value !== (t.assignee || "")) payload.assignee = who.value;
        if (status.value !== t.status) payload.status = status.value;
        const p = Number(progress.value);
        if (Number.isInteger(p) && p !== t.progress) payload.progress = p;
        if (note.value.trim()) payload.note = note.value.trim();
        if (Object.keys(payload).length > 1) await api("/api/tasks/update", { json: payload });
        dlg.close();
        toast("Tugas #" + t.id + " disimpan");
        done();
      } catch (e) {
        err.textContent = reason(e);
        save.disabled = false;
      }
    },
  });
}

// Persetujuan

function approvalsView() {
  const st = { status: "pending" };
  const chips = h("div.chips", { role: "group", "aria-label": "Saring" });
  const list = h("div");
  const el = h(
    "section.view",
    { "aria-labelledby": "ap-h" },
    h("header.view-head", h("div.grow", h("h1", { id: "ap-h" }, "Persetujuan"), h("p.sub", "Muse meminta izin lewat tool approval_request sebelum langkah penting. Keputusanmu dikirim ke akunnya sebagai pesan."))),
    h("div", { style: "padding:0 24px 12px" }, chips),
    h("div.view-body", list),
  );
  function renderChips() {
    chips.replaceChildren(
      ...[
        ["pending", "Menunggu"],
        ["approved", "Disetujui"],
        ["rejected", "Ditolak"],
        ["all", "Semua"],
      ].map(([v, l]) => h("button.chip", { type: "button", "aria-pressed": String(st.status === v), onclick: () => ((st.status = v), renderChips(), load()) }, l)),
    );
  }
  async function load() {
    try {
      const d = await api("/api/approvals?status=" + st.status);
      if (!d.approvals.length) {
        list.replaceChildren(
          empty(
            "approve",
            st.status === "pending"
              ? "Tidak ada permintaan yang menunggu. Muse mengirim permintaan dengan approval_request sebelum langkah penting."
              : st.status === "approved"
                ? "Belum ada permintaan yang kamu setujui."
                : st.status === "rejected"
                  ? "Belum ada permintaan yang kamu tolak."
                  : "Belum ada permintaan persetujuan dari Muse.",
          ),
        );
        return;
      }
      list.replaceChildren(
        ...d.approvals.map((a) =>
          a.status === "pending"
            ? approvalItem(a, load)
            : h(
                "div.item",
                avatar(a.account, "sm"),
                h("div.grow", h("p.t", a.title), h("p.s", displayName(a.account) + " · diminta " + ago(a.created_at) + " · diputuskan " + ago(a.decided_at)), a.note ? h("p", { style: "margin-top:4px" }, "Catatan: " + a.note) : null),
                h("span.tag." + a.status, a.status === "approved" ? "Disetujui" : "Ditolak"),
              ),
        ),
      );
    } catch (e) {
      list.replaceChildren(stateBox("Gagal memuat. " + reason(e), load));
    }
  }
  return {
    el,
    mount() {
      renderChips();
      load();
    },
    refresh() {
      if (!list.contains(document.activeElement)) load();
    },
  };
}

// Worker (accounts and tokens)

function workersView() {
  const grid = h("div.grid-cards");
  const el = h(
    "section.view",
    { "aria-labelledby": "wk-h" },
    h(
      "header.view-head",
      h("div.grow", h("h1", { id: "wk-h" }, "Worker"), h("p.sub", "Akun Muse, kesiapan generate gambar dan video, serta usage yang mereka laporkan sendiri.")),
      btn("Perbarui semua usage", async () => (await askUsage("")) && load(), { icon: "activity" }),
      btn("Akun Muse", newAccount, { cls: "primary", icon: "plus" }),
    ),
    h("div.view-body", grid),
  );
  let data = { accounts: [], tokens: [] };
  let openAcc = "";

  async function load() {
    try {
      data = await api("/api/accounts");
      render();
      if (openAcc && !dlg.isOpen) openAccount(openAcc);
    } catch (e) {
      grid.replaceChildren(stateBox("Gagal memuat akun. " + reason(e), load));
    }
  }

  function render() {
    if (!data.accounts.length) {
      grid.replaceChildren(empty("users", "Belum ada akun Muse.", btn("Tambah akun pertama", newAccount, { cls: "primary", icon: "plus" })));
      return;
    }
    grid.replaceChildren(...data.accounts.map(accountCard));
  }

  function removeAccount(a) {
    confirmDialog(
      "Hapus " + a.display_name + "?",
      "Akun ini hilang dari daftar dan semua token dashboard-nya dicabut, jadi Muse ini tidak bisa masuk lagi. Pesan, tugas, memori, dan file yang sudah ada tetap tersimpan.",
      "Hapus akun",
      async () => {
        await api("/api/accounts/remove", { json: { account: a.account } });
        toast(a.display_name + " dihapus");
        await refreshOverview();
        await load();
      },
      true,
    );
  }

  function genTag(what, v, exhausted) {
    if (exhausted) return h("span.tag.rejected", what + " tidak bisa (kuota habis)");
    if (v === 1) return h("span.tag.ready", what + " siap");
    if (v === 0) return h("span.tag.rejected", what + " tidak siap");
    return h("span.tag", what + " belum dilaporkan");
  }

  function usageMini(a) {
    if (!a.usage_at) {
      return h("div.row.wrap", { style: "gap:6px" }, h("p.muted.grow", { style: "font-size:12.5px" }, "Belum ada laporan usage."), usageRefresh(a, load));
    }
    const pct = usagePct(a);
    const add = additionalPct(a);
    const warn = quotaWarning(a);
    const extra = [add !== null ? add + "% terpakai" : "", a.bonus_label ? "sisa " + a.bonus_label : ""].filter(Boolean).join(" · ");
    return [
      h("div.kv", h("span", "Weekly usage"), h("b", a.weekly_label || (pct !== null ? pct + "% terpakai" : "Belum dilaporkan"))),
      pct !== null ? progressBar(pct, "Weekly usage " + a.display_name) : null,
      extra ? h("div.kv", h("span", "Token tambahan"), h("b", extra)) : null,
      add !== null ? progressBar(add, "Token tambahan " + a.display_name) : null,
      h(
        "div.row.wrap",
        { style: "gap:6px" },
        warn ? h("span.tag." + warn.cls, warn.text) : null,
        h("span.muted.grow", { style: "font-size:12px" }, "dilaporkan " + ago(a.usage_at)),
        usageRefresh(a, load),
      ),
    ];
  }

  function accountCard(a) {
    const hid = "acc-" + a.account;
    const on = online(a);
    return h(
      "article.acard",
      { style: "--c:" + a.color, "aria-labelledby": hid },
      h(
        "div.acard-top",
        h("span.acard-mono", { "aria-hidden": "true" }, initials(a.display_name)),
        h(
          "div.acard-corner",
          menuButton("Pilihan lain untuk " + a.display_name, [
            { label: "Buka obrolan", icon: "chat", onclick: () => go("#/chat/dm:" + a.account) },
            { label: "Lihat tugas di Kanban", icon: "kanban", onclick: () => go("#/kanban/" + a.account) },
            { label: "Tugas baru", icon: "plus", onclick: () => openTask(null, load, { assignee: a.account }) },
            { label: "Perbarui usage", icon: "activity", onclick: async () => (await askUsage(a.account)) && load() },
            { label: "Ubah nama, warna, dan token", icon: "edit", onclick: () => go("#/workers/" + a.account) },
            { label: "Hapus akun", icon: "trash", danger: true, onclick: () => removeAccount(a) },
          ]),
          iconBtn("trash", "Hapus " + a.display_name, () => removeAccount(a)),
        ),
      ),
      h(
        "div.acard-body",
        h(
          "div.acard-name",
          h("h2.clip", { id: hid }, a.display_name),
          h("span.pill" + (on ? ".on" : ""), h("span.dot" + (on ? ".on" : "")), on ? "Online" : "Aktif " + ago(a.last_seen)),
        ),
        h("p.acard-sub.clip", "@" + a.account + " · " + (a.current_task ? "mengerjakan #" + a.current_task : "tidak sedang mengerjakan tugas")),
        h("div.acard-gen", genTag("Gambar", a.usage_at ? a.image_ready : null, a.usage_at && quotaExhausted(a)), genTag("Video", a.usage_at ? a.video_ready : null, a.usage_at && quotaExhausted(a))),
        h(
          "div.acard-foot",
          h("span.acard-stat", { title: "Tugas terbuka" }, icon("kanban"), h("b", String(a.open_tasks)), h("span.sr", " tugas terbuka")),
          h("span.acard-stat", { title: "File yang diunggah" }, icon("image"), h("b", String(a.media_count ?? 0)), h("span.sr", " file diunggah")),
          btn("Obrolan", () => go("#/chat/dm:" + a.account), { cls: "pill-btn", icon: "chat" }),
        ),
      ),
      h("div.acard-usage", usageMini(a)),
    );
  }

  function tokenResult(account, token) {
    const copy = btn("Salin token", async () => {
      try {
        await navigator.clipboard.writeText(token);
        toast("Token disalin");
      } catch (e) {
        toast("Tidak bisa menyalin otomatis; pilih teksnya lalu salin.");
      }
    }, { cls: "sm", icon: "copy" });
    return h(
      "div.token-box",
      { role: "status" },
      h("p", { style: "font-weight:700" }, icon("key"), " Token untuk @" + account + " (hanya tampil sekali)"),
      h("code", token),
      h("div.row.wrap", copy),
      h("p.muted", { style: "font-size:12.5px" }, "Berikan lewat halaman token aman Muse, jangan lewat obrolan. Setelah halaman ini ditutup token tidak bisa dilihat lagi; yang tersimpan hanya hash-nya."),
      h("pre.snippet", "MCP:  " + MCP_BASE + "/mcp\nPoll: " + MCP_BASE + "/poll?wait=50\nHeader: Authorization: Bearer <token>\nUser-Agent: muse-custom-connector/1"),
    );
  }

  function newAccount() {
    const name = input({ maxlength: 40, placeholder: "muse-3", pattern: "[a-z0-9][a-z0-9._-]*" });
    const display = input({ maxlength: 60, placeholder: "Muse Animator" });
    const color = h("input", { type: "color", value: "#7c83f2" });
    const err = h("p.err", { role: "alert" });
    const save = btn("Buat akun dan token", null, { cls: "primary", type: "submit" });
    const { body } = dlg.open({
      title: "Akun Muse baru",
      body: [
        field("Nama akun (id)", name, "Huruf kecil, angka, titik, garis bawah, tanda hubung. Dipakai di tool (to: …) dan tidak bisa diubah."),
        field("Nama tampilan", display, "Bisa diganti kapan saja."),
        field("Warna avatar", color),
        err,
      ],
      foot: [btn("Batal", () => dlg.close(), { cls: "ghost" }), save],
      onsubmit: async () => {
        save.disabled = true;
        err.textContent = "";
        try {
          const r = await api("/api/accounts", { json: { account: name.value.trim().toLowerCase(), display_name: display.value, color: color.value } });
          body.replaceChildren(tokenResult(r.account, r.token));
          save.remove();
          await refreshOverview();
          load();
        } catch (e) {
          err.textContent = reason(e);
          save.disabled = false;
        }
      },
    });
  }

  function openAccount(account) {
    const a = data.accounts.find((x) => x.account === account);
    if (!a) return;
    const tokens = data.tokens.filter((t) => t.account === account);
    const display = input({ maxlength: 60, value: a.display_name });
    const color = h("input", { type: "color", value: a.color });
    const err = h("p.err", { role: "alert" });
    const result = h("div");
    const revokeOld = h("input", { type: "checkbox" });
    const usageHist = h("div");
    const usageCtl = h("span");
    const usageBox = h("div");
    let usageTimer = 0;
    // The drawer stops the page refresh, so it rechecks this account itself while a request waits.
    function renderUsage(acc) {
      usageCtl.replaceChildren(usageRefresh(acc, reloadUsage));
      usageBox.replaceChildren(usageBlock(acc, false));
      clearTimeout(usageTimer);
      if (usageRequestState(acc) === "pending") usageTimer = setTimeout(reloadUsage, POLL_MS);
    }
    async function reloadUsage() {
      if (!usageBox.isConnected) return;
      try {
        const fresh = await api("/api/accounts");
        data = fresh;
        const acc = fresh.accounts.find((x) => x.account === account);
        if (acc && usageBox.isConnected) renderUsage(acc);
      } catch (e) {
        usageTimer = setTimeout(reloadUsage, POLL_MS);
      }
    }
    renderUsage(a);
    api("/api/usage?account=" + encodeURIComponent(account))
      .then((d) => {
        const rows = d.usage.slice(1);
        if (!rows.length) return;
        usageHist.replaceChildren(
          h(
            "details",
            h("summary.muted", { style: "font-size:12.5px" }, "Laporan sebelumnya (" + rows.length + ")"),
            h(
              "ul.activity",
              rows.map((u) =>
                h(
                  "li",
                  timeEl(u.reported_at, shortTime(u.reported_at)),
                  h(
                    "span.grow",
                    [
                      usagePct(u) !== null ? "weekly " + usagePct(u) + "%" : null,
                      additionalPct(u) !== null ? "tambahan " + additionalPct(u) + "%" : null,
                      u.bonus_label ? "sisa " + u.bonus_label : u.bonus_tokens !== null ? "sisa " + num(u.bonus_tokens) + " " + (u.unit || "") : null,
                      u.image_ready === null ? null : "gambar " + (u.image_ready ? "siap" : "tidak siap"),
                      u.video_ready === null ? null : "video " + (u.video_ready ? "siap" : "tidak siap"),
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Laporan tanpa angka",
                  ),
                ),
              ),
            ),
          ),
        );
      })
      .catch(() => {});
    const save = btn("Simpan nama dan warna", null, { cls: "primary", type: "submit" });
    const tokenList = tokens.length
      ? h(
          "ul.tokens",
          tokens.map((t) =>
            h(
              "li",
              icon("key"),
              h("span.grow", h("span.mono", "sm_…" + t.hint), h("span.muted", " · dibuat " + ago(t.created_at) + " · dipakai " + ago(t.last_used_at))),
              t.revoked_at
                ? h("span.tag.rejected", "Dicabut")
                : btn("Cabut", () =>
                    confirmDialog("Cabut token sm_…" + t.hint + "?", "Akun @" + account + " tidak bisa memakai token ini lagi, termasuk hook /poll-nya.", "Cabut", async () => {
                      await api("/api/accounts/revoke", { json: { token_id: t.id } });
                      toast("Token dicabut");
                      openAcc = account;
                      load();
                    }, true),
                    { cls: "sm danger" },
                  ),
            ),
          ),
        )
      : h("p.muted", "Belum ada token dari dashboard.");
    const gen = btn("Buat token baru", async () => {
      gen.disabled = true;
      try {
        const r = await api("/api/accounts/token", { json: { account, revoke_old: revokeOld.checked } });
        result.replaceChildren(tokenResult(account, r.token));
        openAcc = "";
        const fresh = await api("/api/accounts");
        data = fresh;
        render();
      } catch (e) {
        err.textContent = reason(e);
      } finally {
        gen.disabled = false;
      }
    }, { icon: "key" });
    dlg.open({
      cls: "drawer",
      title: a.display_name,
      lead: avatar(account, "sm", true),
      body: [
        h("p.muted.mono", "@" + account + " · " + (online(a) ? "online" : "aktif " + ago(a.last_seen))),
        h("div.row.wrap", btn("Obrolan", () => go("#/chat/dm:" + account), { cls: "sm", icon: "chat" }), btn("Kanban", () => go("#/kanban/" + account), { cls: "sm", icon: "kanban" }), btn("Tugas baru", () => openTask(null, load, { assignee: account }), { cls: "sm", icon: "plus" })),
        h("h3.section-title", "Usage Muse", usageCtl),
        usageBox,
        usageHist,
        h("h3.section-title", "Profil"),
        field("Nama tampilan", display, "Id akun @" + account + " tetap, jadi riwayat obrolan dan tugas tidak berubah."),
        field("Warna avatar", color),
        h("h3.section-title", "Token"),
        tokenList,
        h("label.check", revokeOld, "Cabut semua token lama saat membuat token baru"),
        h("div.row", gen),
        result,
        h("p.muted", { style: "font-size:12.5px" }, "Token lama yang dibuat dengan scripts/gen-token.mjs (secret ACCOUNT_TOKEN_HASHES) tidak tampil di sini dan tetap aktif sampai dihapus dari secret itu."),
        err,
      ],
      foot: [btn("Tutup", () => dlg.close(), { cls: "ghost" }), save],
      focus: false,
      onclose: () => {
        if (route.view === "workers" && route.arg === account) history.replaceState(null, "", "#/workers");
        route.arg = "";
      },
      onsubmit: async () => {
        save.disabled = true;
        err.textContent = "";
        try {
          await api("/api/accounts/update", { json: { account, display_name: display.value, color: color.value } });
          toast("Profil disimpan");
          await refreshOverview();
          openAcc = "";
          dlg.close();
          load();
        } catch (e) {
          err.textContent = reason(e);
          save.disabled = false;
        }
      },
    });
  }

  return {
    el,
    mount(arg) {
      openAcc = arg || "";
      grid.replaceChildren(stateBox("Memuat akun…"));
      load();
    },
    update(arg) {
      if (arg) openAccount(arg);
    },
    refresh() {
      if (!dlg.isOpen) {
        openAcc = "";
        load();
      }
    },
  };
}

// Workflow (templates, runs, routines)

function workflowView() {
  const st = { tab: "templates" };
  const tabs = h("div.tabs", { role: "tablist" });
  const body = h("div.view-body", { role: "tabpanel", style: "padding-top:18px" });
  const action = h("div");
  const el = h(
    "section.view",
    { "aria-labelledby": "wf-h" },
    h("header.view-head", h("div.grow", h("h1", { id: "wf-h" }, "Workflow"), h("p.sub", "Urutan langkah antar Muse. Saat satu langkah selesai di Kanban, langkah berikutnya otomatis jadi tugas.")), action),
    tabs,
    body,
  );
  const TABS = [
    ["templates", "Template"],
    ["runs", "Berjalan"],
    ["routines", "Rutinitas"],
  ];

  function renderTabs() {
    tabs.replaceChildren(
      ...TABS.map(([id, label]) => h("button.tab", { type: "button", role: "tab", "aria-selected": String(st.tab === id), onclick: () => go("#/workflow/" + id) }, label)),
    );
    action.replaceChildren(
      st.tab === "templates" ? btn("Workflow", () => editFlow(null), { cls: "primary", icon: "plus" }) : st.tab === "routines" ? btn("Rutinitas", () => editRoutine(null), { cls: "primary", icon: "plus" }) : "",
    );
  }

  let flows = { workflows: [], runs: [] };
  async function load() {
    try {
      if (st.tab === "routines") return renderRoutines((await api("/api/routines")).routines);
      flows = await api("/api/workflows");
      if (st.tab === "templates") renderTemplates();
      else renderRuns();
    } catch (e) {
      body.replaceChildren(stateBox("Gagal memuat. " + reason(e), load));
    }
  }

  function renderTemplates() {
    if (!flows.workflows.length) {
      body.replaceChildren(empty("flow", "Belum ada workflow. Contoh: Riset → Naskah → Shot spec → Render → Edit MP4.", btn("Buat workflow", () => editFlow(null), { cls: "primary", icon: "plus" })));
      return;
    }
    body.replaceChildren(
      h(
        "div.stack",
        flows.workflows.map((f) =>
          h(
            "article.flow",
            h("div.row", h("div.grow", h("h2", { style: "font-size:16px" }, f.name), f.description ? h("p.muted", f.description) : null), btn("Jalankan", () => runFlow(f), { cls: "primary sm", icon: "play" }), iconBtn("edit", "Ubah " + f.name, () => editFlow(f)), iconBtn("trash", "Hapus " + f.name, () => confirmDialog("Hapus workflow " + f.name + "?", "Template dihapus. Tugas yang sudah dibuat tetap ada.", "Hapus", async () => { await api("/api/workflows/delete", { json: { id: f.id } }); load(); }, true))),
            h(
              "ol.steps",
              f.steps.map((s, i) => h("li.step", h("span.num", String(i + 1)), s.assignee ? avatar(s.assignee, "xs") : null, s.title, i < f.steps.length - 1 ? h("span.muted", { "aria-hidden": "true", style: "margin-left:4px" }, "→") : null)),
            ),
          ),
        ),
      ),
    );
  }

  function renderRuns() {
    if (!flows.runs.length) {
      body.replaceChildren(empty("flow", "Belum ada workflow yang dijalankan."));
      return;
    }
    body.replaceChildren(
      h(
        "div.stack",
        flows.runs.map((r) =>
          h(
            "div.item",
            icon("flow"),
            h(
              "div.grow.stack",
              { style: "gap:6px" },
              h("div", h("p.t", r.name), h("p.s", (r.status === "running" ? "Sekarang: " + (r.current || "belum ada langkah") : "Selesai " + ago(r.finished_at)) + " · dimulai " + ago(r.created_at))),
              progressBar(Math.round((100 * r.done) / Math.max(1, r.steps)), "Langkah selesai"),
            ),
            h("span.muted", r.done + "/" + r.steps),
            r.status === "running"
              ? btn("Hentikan", () => confirmDialog("Hentikan " + r.name + "?", "Langkah berikutnya tidak akan dibuat. Tugas yang sudah ada tetap di Kanban.", "Hentikan", async () => { await api("/api/workflows/stop", { json: { id: r.id } }); load(); }, true), { cls: "sm" })
              : h("span.tag.done", "Selesai"),
          ),
        ),
      ),
    );
  }

  function runFlow(f) {
    const name = input({ maxlength: 100, value: f.name });
    const err = h("p.err", { role: "alert" });
    const ok = btn("Jalankan", null, { cls: "primary", type: "submit", icon: "play" });
    dlg.open({
      title: "Jalankan " + f.name,
      body: [field("Nama run", name, "Misalnya judul video. Dipakai sebagai awalan judul tugas."), h("p.muted", "Langkah 1 (" + f.steps[0].title + ") langsung jadi tugas untuk " + displayName(f.steps[0].assignee) + "."), err],
      foot: [btn("Batal", () => dlg.close(), { cls: "ghost" }), ok],
      onsubmit: async () => {
        ok.disabled = true;
        try {
          await api("/api/workflows/run", { json: { id: f.id, name: name.value } });
          dlg.close();
          toast("Workflow berjalan");
          refreshOverview();
          go("#/workflow/runs");
        } catch (e) {
          err.textContent = reason(e);
          ok.disabled = false;
        }
      },
    });
  }

  function editFlow(f) {
    const name = input({ maxlength: 100, value: f ? f.name : "" });
    const desc = input({ maxlength: 1000, value: f ? f.description : "" });
    let steps = f ? f.steps.map((s) => ({ title: s.title, body: s.body, assignee: s.assignee || "" })) : [{ title: "", body: "", assignee: "" }];
    const list = h("div.stack", { style: "gap:8px" });
    const err = h("p.err", { role: "alert" });
    function renderSteps() {
      list.replaceChildren(
        ...steps.map((s, i) => {
          const t = input({ maxlength: 120, value: s.title, placeholder: "Judul langkah", "aria-label": "Judul langkah " + (i + 1) });
          t.addEventListener("input", () => (s.title = t.value));
          const who = select(accountOptions(true), s.assignee, { "aria-label": "Akun untuk langkah " + (i + 1) });
          who.addEventListener("change", () => (s.assignee = who.value));
          const b = h("textarea", { rows: 2, maxlength: 2000, placeholder: "Instruksi untuk Muse (opsional)", "aria-label": "Instruksi langkah " + (i + 1) });
          b.value = s.body;
          b.addEventListener("input", () => (s.body = b.value));
          const move = (dir) => {
            const j = i + dir;
            if (j < 0 || j >= steps.length) return;
            [steps[i], steps[j]] = [steps[j], steps[i]];
            renderSteps();
          };
          return h(
            "div.step-edit",
            h("span.num", String(i + 1)),
            t,
            who,
            h("div.ops", iconBtn("up", "Naikkan langkah " + (i + 1), () => move(-1)), iconBtn("down", "Turunkan langkah " + (i + 1), () => move(1)), iconBtn("trash", "Hapus langkah " + (i + 1), () => { if (steps.length > 1) { steps.splice(i, 1); renderSteps(); } })),
            b,
          );
        }),
      );
    }
    renderSteps();
    const save = btn("Simpan workflow", null, { cls: "primary", type: "submit" });
    dlg.open({
      cls: "wide",
      title: f ? "Ubah workflow" : "Workflow baru",
      body: [field("Nama", name), field("Deskripsi", desc), h("h3.section-title", "Langkah"), list, h("div", btn("Langkah", () => { steps.push({ title: "", body: "", assignee: "" }); renderSteps(); list.lastElementChild.querySelector("input").focus(); }, { icon: "plus", cls: "sm" })), err],
      foot: [btn("Batal", () => dlg.close(), { cls: "ghost" }), save],
      onsubmit: async () => {
        save.disabled = true;
        try {
          await api("/api/workflows", { json: { id: f ? f.id : null, name: name.value, description: desc.value, steps } });
          dlg.close();
          toast("Workflow disimpan");
          load();
        } catch (e) {
          err.textContent = reason(e);
          save.disabled = false;
        }
      },
    });
  }

  function daysText(mask) {
    if (mask === 127) return "Setiap hari";
    if (mask === 62) return "Senin–Jumat";
    return DAY_NAMES.filter((_, i) => mask & (1 << i)).join(", ");
  }
  const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");

  function renderRoutines(routines) {
    if (!routines.length) {
      body.replaceChildren(empty("bell", "Belum ada rutinitas. Contoh: setiap pagi minta semua Muse melapor progres.", btn("Buat rutinitas", () => editRoutine(null), { cls: "primary", icon: "plus" })));
      return;
    }
    body.replaceChildren(
      h(
        "div.stack",
        { style: "gap:8px" },
        routines.map((r) =>
          h(
            "div.item",
            icon("bell"),
            h("div.grow", h("p.t", r.name), h("p.s", daysText(r.days) + " · " + hhmm(r.time_min) + " WIB → " + displayName(r.target) + (r.enabled ? " · berikutnya " + shortTime(r.next_run_at) : "")), h("p", { style: "margin-top:4px;white-space:pre-wrap;font-size:13px" }, r.body)),
            r.enabled ? h("span.tag.done", "Aktif") : h("span.tag", "Nonaktif"),
            btn("Kirim sekarang", async () => {
              try {
                await api("/api/routines/run", { json: { id: r.id } });
                toast("Terkirim ke " + displayName(r.target));
              } catch (e) {
                toast(reason(e));
              }
            }, { cls: "sm" }),
            iconBtn("edit", "Ubah " + r.name, () => editRoutine(r)),
            iconBtn("trash", "Hapus " + r.name, () => confirmDialog("Hapus rutinitas " + r.name + "?", "Pesan terjadwal ini tidak akan dikirim lagi.", "Hapus", async () => { await api("/api/routines/delete", { json: { id: r.id } }); load(); }, true)),
          ),
        ),
      ),
    );
  }

  function editRoutine(r) {
    const name = input({ maxlength: 100, value: r ? r.name : "Laporan progres pagi" });
    const target = select([{ value: "all", label: "Semua akun" }, ...accountOptions(false)], r ? r.target : "all");
    const time = input({ type: "time", value: hhmm(r ? r.time_min : 480), step: 60 });
    let mask = r ? r.days : 62;
    const days = h(
      "div.days",
      DAY_NAMES.map((d, i) => {
        const cb = h("input", { type: "checkbox" });
        cb.checked = !!(mask & (1 << i));
        cb.addEventListener("change", () => (mask = cb.checked ? mask | (1 << i) : mask & ~(1 << i)));
        return h("label.check.chip", { style: "display:inline-flex" }, cb, d);
      }),
    );
    const msg = h("textarea", { rows: 4, maxlength: 2000 });
    msg.value = r ? r.body : "Pagi! Tolong laporkan: apa yang selesai kemarin, apa yang dikerjakan hari ini, dan hambatanmu. Perbarui juga kartumu di Kanban dengan task_update.";
    const enabled = h("input", { type: "checkbox" });
    enabled.checked = r ? !!r.enabled : true;
    const err = h("p.err", { role: "alert" });
    const save = btn("Simpan", null, { cls: "primary", type: "submit" });
    dlg.open({
      title: r ? "Ubah rutinitas" : "Rutinitas baru",
      body: [field("Nama", name), field("Kirim ke", target), h("div.field", h("span", "Hari"), days), field("Jam (WIB)", time), field("Pesan", msg, "Dikirim sebagai pesan darimu; Muse yang menjalankan hook /poll langsung terbangun."), h("label.check", enabled, "Aktif"), err],
      foot: [btn("Batal", () => dlg.close(), { cls: "ghost" }), save],
      onsubmit: async () => {
        save.disabled = true;
        const [hh, mm] = (time.value || "08:00").split(":").map(Number);
        try {
          await api("/api/routines", { json: { id: r ? r.id : null, name: name.value, target: target.value, body: msg.value, days: mask, time_min: hh * 60 + mm, enabled: enabled.checked } });
          dlg.close();
          toast("Rutinitas disimpan");
          load();
        } catch (e) {
          err.textContent = reason(e);
          save.disabled = false;
        }
      },
    });
  }

  function setTab(arg) {
    st.tab = TABS.some(([id]) => id === arg) ? arg : "templates";
    renderTabs();
    body.replaceChildren(stateBox("Memuat…"));
    load();
  }
  return { el, mount: setTab, update: setTab, refresh: () => !dlg.isOpen && st.tab === "runs" && load() };
}

// Library (memories)

function libraryView() {
  const st = { q: "", author: "", key: "" };
  const q = input({ type: "search", placeholder: "Cari kunci, judul, atau isi", "aria-label": "Cari memori", maxlength: 100 });
  const author = h("select", { "aria-label": "Penulis" });
  const list = h("div");
  const detail = h("article.mem-detail", { hidden: true, "aria-live": "polite" });
  const el = h(
    "section.view",
    { "aria-labelledby": "lib-h" },
    h("header.view-head", h("div.grow", h("h1", { id: "lib-h" }, "Library"), h("p.sub", "Memori bersama: satu fakta per kunci, ditulis Muse lewat memory_write atau olehmu di sini.")), btn("Memori", () => editMemory(null), { cls: "primary", icon: "plus" })),
    h("form.row", { role: "search", style: "padding:0 24px 14px", onsubmit: (ev) => { ev.preventDefault(); st.q = q.value.trim(); load(); } }, h("label.search.grow", icon("search"), q), h("div", { style: "width:200px" }, author)),
    h("div.view-body", h("div.lib", list, detail)),
  );
  author.addEventListener("change", () => {
    st.author = author.value;
    load();
  });
  let timer = 0;
  q.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      st.q = q.value.trim();
      load();
    }, 300);
  });

  function renderAuthors() {
    const opts = [{ value: "", label: "Semua penulis" }, { value: "user", label: "Kamu" }, ...store.accounts.map((a) => ({ value: a.account, label: a.display_name }))];
    author.replaceChildren(...opts.map((o) => h("option", { value: o.value, selected: o.value === st.author }, o.label)));
  }

  async function load() {
    try {
      const d = await api("/api/memories?q=" + encodeURIComponent(st.q) + "&author=" + encodeURIComponent(st.author));
      if (!d.memories.length) {
        list.replaceChildren(empty("book", st.q || st.author ? "Tidak ada memori yang cocok." : "Belum ada memori."));
        return;
      }
      list.replaceChildren(
        ...d.memories.map((m) => {
          const b = h("button.mem", { type: "button", onclick: () => go("#/library/" + m.key) }, h("span.row", h("span.t.grow", m.title), m.bookmarked ? icon("bookmark") : null), h("span.mono.muted", m.key), h("span.s", m.snippet), h("span.muted", { style: "font-size:12px" }, displayName(m.author) + " · v" + m.version + " · " + ago(m.updated_at)));
          if (m.key === st.key) b.setAttribute("aria-current", "true");
          return b;
        }),
      );
    } catch (e) {
      list.replaceChildren(stateBox("Gagal memuat memori. " + reason(e), load));
    }
  }

  async function open(key, version) {
    st.key = key;
    for (const b of list.querySelectorAll(".mem")) {
      if (b.querySelector(".mono").textContent === key) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    }
    if (!key) {
      detail.hidden = true;
      return;
    }
    detail.hidden = false;
    detail.replaceChildren(stateBox("Memuat…"));
    try {
      const d = await api("/api/memory?key=" + encodeURIComponent(key) + (version ? "&version=" + version : ""));
      const m = d.memory;
      const head = h("h2", { tabindex: "-1" }, m.title);
      const parts = [
        h("div.row", h("div.grow", head), !d.old ? bookmarkBtn("memory", m.key, m.title, m.bookmarked) : null, !d.old ? iconBtn("edit", "Ubah memori", () => editMemory(m)) : null),
        h("p.muted", h("span.mono", m.key), " · v" + m.version + " · " + displayName(m.author) + ", " + fmtShort.format(new Date(m.updated_at * 1000))),
        d.old ? h("p.tag.review", { style: "justify-self:start" }, "Versi lama, hanya baca") : null,
        h("p.mem-body", linkify(m.body)),
      ];
      const versions = d.versions || [];
      if (d.old || versions.length) {
        parts.push(
          h("h3.section-title", "Riwayat versi"),
          h(
            "div.versions",
            h("button.chip", { type: "button", "aria-pressed": String(!d.old), onclick: () => open(key) }, "Terbaru"),
            versions.map((v) => h("button.chip", { type: "button", "aria-pressed": String(d.old && m.version === v.version), title: displayName(v.author) + ", " + fmtShort.format(new Date(v.updated_at * 1000)), onclick: () => open(key, v.version) }, "v" + v.version)),
          ),
        );
      }
      detail.replaceChildren(...parts.filter(Boolean));
      if (!matchMedia("(min-width: 861px)").matches) {
        detail.scrollIntoView({ block: "start" });
        head.focus();
      }
    } catch (e) {
      detail.replaceChildren(stateBox("Gagal membuka memori. " + reason(e), () => open(key, version)));
    }
  }

  function editMemory(m) {
    const key = input({ maxlength: 80, value: m ? m.key : "", readOnly: !!m, placeholder: "style/palette" });
    const title = input({ maxlength: 120, value: m ? m.title : "" });
    const body = h("textarea", { rows: 10, maxlength: 8000 });
    body.value = m ? m.body : "";
    const err = h("p.err", { role: "alert" });
    const save = btn("Simpan", null, { cls: "primary", type: "submit" });
    dlg.open({
      cls: "wide",
      title: m ? "Ubah memori" : "Memori baru",
      body: [field("Kunci", key, m ? "Kunci tidak bisa diubah." : "Huruf kecil; pakai / sebagai folder, misalnya render/eevee."), field("Judul", title), field("Isi", body, "Jangan simpan token, kata sandi, atau kunci API: semua akun bisa membaca memori."), err],
      foot: [btn("Batal", () => dlg.close(), { cls: "ghost" }), save],
      onsubmit: async () => {
        save.disabled = true;
        try {
          await api("/api/memory", { json: { key: key.value.trim(), title: title.value, body: body.value, expected_version: m ? m.version : 0 } });
          dlg.close();
          toast("Memori disimpan");
          await load();
          go("#/library/" + key.value.trim());
        } catch (e) {
          err.textContent = reason(e);
          save.disabled = false;
        }
      },
    });
  }

  return {
    el,
    async mount(arg) {
      renderAuthors();
      list.replaceChildren(stateBox("Memuat memori…"));
      await load();
      if (arg) open(arg);
    },
    update(arg) {
      open(arg);
    },
  };
}

// Galeri

function galleryView() {
  const st = { kind: "all", by: "" };
  const chips = h("div.chips", { role: "group", "aria-label": "Jenis file" });
  const by = h("select", { "aria-label": "Diunggah oleh" });
  const fileInput = h("input", { type: "file", multiple: true, hidden: true });
  const progress = h("p.muted", { role: "status" });
  const storage = h("div", { style: "max-width:420px;margin-bottom:14px" });
  const grid = h("div.gallery");
  const el = h(
    "section.view",
    { "aria-labelledby": "gl-h" },
    h(
      "header.view-head",
      h("div.grow", h("h1", { id: "gl-h" }, "Galeri media"), h("p.sub", "Render, video, dan file proyek di R2. Muse mengunggah lewat PUT /media; kamu bisa unggah di sini.")),
      btn("Unggah", () => fileInput.click(), { cls: "primary", icon: "plus" }),
      fileInput,
    ),
    h("div.row.wrap", { style: "padding:0 24px 12px;gap:12px" }, chips, h("div", { style: "width:200px;margin-left:auto" }, by)),
    h("div.view-body", storage, progress, grid),
  );
  const KINDS = [
    ["all", "Semua"],
    ["image", "Gambar"],
    ["video", "Video"],
    ["file", "File lain"],
  ];
  function renderFilters() {
    chips.replaceChildren(...KINDS.map(([v, l]) => h("button.chip", { type: "button", "aria-pressed": String(st.kind === v), onclick: () => go("#/gallery/" + v) }, l)));
    const opts = [{ value: "", label: "Semua pengunggah" }, { value: "user", label: "Kamu" }, ...store.accounts.map((a) => ({ value: a.account, label: a.display_name }))];
    by.replaceChildren(...opts.map((o) => h("option", { value: o.value, selected: o.value === st.by }, o.label)));
  }
  by.addEventListener("change", () => {
    st.by = by.value;
    load();
  });
  fileInput.addEventListener("change", async () => {
    const files = [...fileInput.files];
    fileInput.value = "";
    let ok = 0;
    for (const [i, f] of files.entries()) {
      progress.textContent = "Mengunggah " + (i + 1) + " dari " + files.length + ": " + f.name + "…";
      try {
        await uploadFile(f);
        ok++;
      } catch (e) {
        toast(f.name + ": " + reason(e));
      }
    }
    progress.textContent = "";
    if (ok) toast(ok + " file diunggah");
    load();
  });

  async function load() {
    try {
      const d = await api("/api/media?kind=" + st.kind + "&by=" + encodeURIComponent(st.by));
      const pct = Math.min(100, Math.round((100 * d.used_bytes) / d.max_bytes));
      storage.replaceChildren(
        h("div.kv", h("span", "Penyimpanan R2 (batas free tier)"), h("b", bytes(d.used_bytes) + " / " + bytes(d.max_bytes) + " · " + pct + "%")),
        h("div.progress", { style: "margin-top:6px", role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": "Penyimpanan terpakai" }, h("span", { style: "width:" + pct + "%;background:" + (pct >= 90 ? "var(--red)" : pct >= 70 ? "var(--amber)" : "var(--green)") })),
      );
      if (!d.media.length) {
        grid.replaceChildren(empty("image", "Belum ada file di sini."));
        return;
      }
      grid.replaceChildren(
        ...d.media.map((m) =>
          h(
            "div.tile",
            thumb(m),
            h("p.t.clip", m.filename),
            h("p.s.clip", displayName(m.uploaded_by) + " · " + bytes(m.size) + " · " + ago(m.created_at)),
          ),
        ),
      );
    } catch (e) {
      grid.replaceChildren(stateBox("Gagal memuat galeri. " + reason(e), load));
    }
  }
  function setKind(arg) {
    st.kind = KINDS.some(([v]) => v === arg) ? arg : "all";
    renderFilters();
    load();
  }
  return { el, mount: setKind, update: setKind, refresh: () => !dlg.isOpen && load() };
}

/** Media viewer: preview, caption, download, bookmark, send to a channel, delete. */
async function openMedia(m) {
  if (m.created_at === undefined) {
    // Opened from a chat message: fetch full metadata.
    try {
      const d = await api("/api/media?kind=all");
      m = d.media.find((x) => x.id === m.id) || m;
    } catch (e) {
      /* show what we have */
    }
  }
  const kind = kindOf(m.content_type);
  const preview =
    kind === "image"
      ? h("img", { src: rawUrl(m.id), alt: m.caption || m.filename })
      : kind === "video"
        ? h("video", { src: rawUrl(m.id), controls: true, preload: "metadata" })
        : kind === "audio"
          ? h("audio", { src: rawUrl(m.id), controls: true, style: "width:100%" })
          : h("div.file-ico", { style: "width:120px;height:120px;font-size:26px;margin:0 auto" }, ext(m.filename));
  const caption = h("textarea", { rows: 2, maxlength: 500, placeholder: "Keterangan" });
  caption.value = m.caption || "";
  const channel = select([{ value: "all", label: "Semua akun" }, ...store.accounts.map((a) => ({ value: "dm:" + a.account, label: a.display_name }))], "all", { "aria-label": "Kanal tujuan" });
  const err = h("p.err", { role: "alert" });
  const save = btn("Simpan keterangan", null, { cls: "primary", type: "submit" });
  dlg.open({
    cls: "wide",
    title: m.filename,
    lead: bookmarkBtn("media", m.id, m.filename, m.bookmarked),
    body: [
      h("div.viewer", preview),
      h("p.muted", [m.uploaded_by ? "Diunggah " + displayName(m.uploaded_by) : null, m.size ? bytes(m.size) : null, m.created_at ? fmtShort.format(new Date(m.created_at * 1000)) + " WIB" : null, m.content_type].filter(Boolean).join(" · ")),
      field("Keterangan", caption),
      h(
        "div.row.wrap",
        h("div", { style: "width:220px" }, channel),
        btn("Kirim ke kanal", async () => {
          try {
            await api("/api/messages", { json: { channel: channel.value, body: m.caption || m.filename, media_id: m.id } });
            toast("Dikirim");
          } catch (e) {
            err.textContent = reason(e);
          }
        }, { icon: "send" }),
        h("a.btn", { href: rawUrl(m.id, true), download: m.filename }, icon("download"), "Unduh"),
      ),
      err,
    ],
    foot: [
      btn("Hapus", () => confirmDialog("Hapus " + m.filename + "?", "File dihapus dari R2. Pesan yang melampirkannya tetap ada tanpa lampiran.", "Hapus", async () => {
        await api("/api/media/delete", { json: { id: m.id } });
        toast("File dihapus");
        if (current && current.refresh) current.refresh();
      }, true), { cls: "danger ghost left", icon: "trash" }),
      btn("Tutup", () => dlg.close(), { cls: "ghost" }),
      save,
    ],
    focus: false,
    onsubmit: async () => {
      try {
        await api("/api/media/update", { json: { id: m.id, caption: caption.value } });
        toast("Keterangan disimpan");
        dlg.close();
      } catch (e) {
        err.textContent = reason(e);
      }
    },
  });
}

// Link

function linksView() {
  const q = input({ type: "search", placeholder: "Saring link", "aria-label": "Saring link" });
  const list = h("ul.lines");
  let links = [];
  const el = h(
    "section.view",
    { "aria-labelledby": "ln-h" },
    h("header.view-head", h("div.grow", h("h1", { id: "ln-h" }, "Link bersama"), h("p.sub", "Dikumpulkan otomatis dari obrolan dan memori."))),
    h("div", { style: "padding:0 24px 12px" }, h("label.search", icon("search"), q)),
    h("div.view-body", list),
  );
  function render() {
    const f = q.value.trim().toLowerCase();
    const shown = links.filter((l) => !f || l.url.toLowerCase().includes(f));
    if (!shown.length) {
      list.replaceChildren(empty("link", f ? "Tidak ada link yang cocok." : "Belum ada link di obrolan atau memori."));
      return;
    }
    list.replaceChildren(
      ...shown.map((l) => {
        const src = l.source.startsWith("memory:") ? h("button.link-btn", { type: "button", onclick: () => go("#/library/" + l.source.slice(7)) }, "memori " + l.source.slice(7)) : "obrolan";
        return h(
          "li",
          h("span.file-ico", (l.host[0] || "?").toUpperCase()),
          h("div.grow", h("a.t", { href: l.url, target: "_blank", rel: "noopener noreferrer" }, l.host), h("p.s", l.url), h("p.s", displayName(l.by) + " · " + ago(l.at) + " · dari ", src, l.count > 1 ? " · " + l.count + "×" : "")),
          bookmarkBtn("link", l.url, l.host, l.bookmarked),
          h("a.icon-btn", { href: l.url, target: "_blank", rel: "noopener noreferrer", "aria-label": "Buka " + l.host }, icon("external")),
        );
      }),
    );
  }
  q.addEventListener("input", render);
  async function load() {
    try {
      links = (await api("/api/links")).links;
      render();
    } catch (e) {
      list.replaceChildren(stateBox("Gagal memuat link. " + reason(e), load));
    }
  }
  return { el, mount: load };
}

// Bookmark

function bookmarksView() {
  const st = { kind: "" };
  const chips = h("div.chips", { role: "group", "aria-label": "Jenis" });
  const list = h("ul.lines");
  let items = [];
  const el = h(
    "section.view",
    { "aria-labelledby": "bm-h" },
    h("header.view-head", h("div.grow", h("h1", { id: "bm-h" }, "Bookmark"), h("p.sub", "Pesan, tugas, memori, media, dan link yang kamu tandai."))),
    h("div", { style: "padding:0 24px 12px" }, chips),
    h("div.view-body", list),
  );
  const KINDS = [
    ["", "Semua", "bookmark"],
    ["message", "Pesan", "chat"],
    ["task", "Tugas", "task"],
    ["memory", "Memori", "book"],
    ["media", "Media", "image"],
    ["link", "Link", "link"],
  ];
  function renderChips() {
    chips.replaceChildren(...KINDS.map(([v, l]) => h("button.chip", { type: "button", "aria-pressed": String(st.kind === v), onclick: () => ((st.kind = v), renderChips(), render()) }, l + " " + (v ? items.filter((i) => i.kind === v).length : items.length))));
  }
  function openItem(b) {
    if (b.kind === "message" && b.route) {
      const [from, to] = b.route.split(">");
      const ch = to === "all" ? "all" : from === "user" ? "dm:" + to : to === "user" ? "dm:" + from : "muse";
      go("#/chat/" + ch);
    } else if (b.kind === "task") openTask(Number(b.ref), load);
    else if (b.kind === "memory") go("#/library/" + b.ref);
    else if (b.kind === "media") openMedia({ id: b.ref, filename: b.title, content_type: b.extra || "", bookmarked: 1 });
    else if (b.kind === "link") window.open(b.ref, "_blank", "noopener");
  }
  function render() {
    const shown = items.filter((i) => !st.kind || i.kind === st.kind);
    if (!shown.length) {
      list.replaceChildren(empty("bookmark", "Belum ada bookmark. Tekan ikon bookmark di pesan, tugas, memori, media, atau link."));
      return;
    }
    list.replaceChildren(
      ...shown.map((b) => {
        const k = KINDS.find(([v]) => v === b.kind);
        const sub = b.kind === "message" ? b.extra || "(pesan dihapus)" : b.kind === "memory" ? b.extra || "(memori dihapus)" : b.kind === "task" ? (b.extra ? "Kolom " + STATUS_LABEL[b.extra] : "(tugas dihapus)") : b.kind === "link" ? b.ref : b.extra || "";
        const noteBtn = btn(b.note ? "Ubah catatan" : "Catatan", () => editNote(b), { cls: "sm ghost" });
        return h(
          "li",
          h("span.file-ico", icon(k ? k[2] : "bookmark")),
          h("div.grow", h("button.link-btn", { type: "button", style: "color:var(--ink);text-decoration:none;font-weight:600;font-size:14px;padding:0;text-align:left", onclick: () => openItem(b) }, b.title), h("p.s.clip", sub), b.note ? h("p", { style: "margin-top:4px;font-size:13px" }, "📝 " + b.note) : null, h("p.s", "Disimpan " + ago(b.created_at))),
          noteBtn,
          iconBtn("trash", "Hapus bookmark", async () => {
            await toggleBookmark(b.kind, b.ref, b.title);
            load();
          }),
        );
      }),
    );
  }
  function editNote(b) {
    const note = h("textarea", { rows: 3, maxlength: 500 });
    note.value = b.note || "";
    const save = btn("Simpan", null, { cls: "primary", type: "submit" });
    dlg.open({
      title: "Catatan bookmark",
      body: [h("p.muted", b.title), field("Catatan", note)],
      foot: [btn("Batal", () => dlg.close(), { cls: "ghost" }), save],
      onsubmit: async () => {
        await api("/api/bookmarks/note", { json: { id: b.id, note: note.value } });
        dlg.close();
        load();
      },
    });
  }
  async function load() {
    try {
      items = (await api("/api/bookmarks")).bookmarks;
      renderChips();
      render();
    } catch (e) {
      list.replaceChildren(stateBox("Gagal memuat bookmark. " + reason(e), load));
    }
  }
  return { el, mount: load };
}

// boot and polling

const VIEWS = {
  home: homeView,
  chat: chatView,
  kanban: kanbanView,
  approvals: approvalsView,
  workers: workersView,
  workflow: workflowView,
  library: libraryView,
  gallery: galleryView,
  links: linksView,
  bookmarks: bookmarksView,
};

async function tick() {
  if (document.visibilityState !== "visible") return;
  try {
    await refreshOverview();
  } catch (e) {
    return; // keep the screen as it is; the next tick retries
  }
  if (current && current.refresh) current.refresh();
}

window.addEventListener("hashchange", onRoute);
document.addEventListener("visibilitychange", tick);
setInterval(tick, POLL_MS);

(async function boot() {
  try {
    await refreshOverview();
  } catch (e) {
    $("boot").replaceChildren(h("span", "Gagal tersambung. " + reason(e) + " "), btn("Coba lagi", () => location.reload(), { cls: "sm" }));
    return;
  }
  if (!location.hash) history.replaceState(null, "", "#/home");
  onRoute();
})();
