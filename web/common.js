/* Shared helpers for the player and presenter pages. */
const API = (window.QUIZ_API || "").replace(/\/$/, "");
const LETTERS = ["A", "B", "C", "D", "E", "F"];
const OPTION_COLORS = ["var(--o0)", "var(--o1)", "var(--o2)", "var(--o3)", "var(--o4)"];

async function api(path, opts = {}) {
  const init = { method: opts.method || "GET", cache: "no-store" };
  if (opts.body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(API + path, init);
  let data = null;
  try { data = await res.json(); } catch (_) { /* empty body */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || "Something went wrong (" + res.status + ")");
    err.status = res.status;
    throw err;
  }
  return data;
}

function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k === "style") e.setAttribute("style", v);
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
}

function store(key, val) {
  try {
    if (val === undefined) {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    }
    if (val === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(val));
  } catch (_) { /* storage unavailable */ }
  return null;
}

function fmt(n) { return Number(n || 0).toLocaleString("en-US"); }

let toastTimer;
function toast(message) {
  let t = document.querySelector(".toast");
  if (!t) { t = el("div", { class: "toast", role: "status" }); document.body.append(t); }
  t.textContent = message;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 3500);
}

function credit() {
  return el("p", { class: "credit" }, "Created with ", el("span", { class: "heart", "aria-label": "love", text: "♥" }), " by Harsha");
}
