import { motion } from "./motion.js";
import { search, snippet } from "./search.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const root = document.documentElement;

function announce(text) {
  const el = $("[data-announce]");
  if (!el) return;
  el.textContent = "";
  setTimeout(() => (el.textContent = text), 50);
}

// Theme
const media = matchMedia("(prefers-color-scheme: dark)");
const current = () => root.dataset.theme || (media.matches ? "dark" : "light");
function syncPictures() {
  const chosen = root.dataset.theme;
  for (const src of $$("picture[data-themed] source")) {
    src.media = chosen ? (chosen === "dark" ? "all" : "not all") : "(prefers-color-scheme: dark)";
  }
}
syncPictures();
const toggle = $("[data-theme-toggle]");
if (toggle) {
  toggle.hidden = false;
  toggle.addEventListener("click", () => {
    const next = current() === "dark" ? "light" : "dark";
    const system = media.matches ? "dark" : "light";
    try {
      if (next === system) localStorage.removeItem("theme");
      else localStorage.setItem("theme", next);
    } catch {}
    if (next === system) delete root.dataset.theme;
    else root.dataset.theme = next;
    syncPictures();
    announce(`${next === "dark" ? "Dark" : "Light"} theme`);
  });
}

// Copy buttons
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = Object.assign(document.createElement("textarea"), { value: text, className: "sr" });
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}
for (const btn of $$("[data-copy]")) {
  btn.hidden = false;
  let timer;
  btn.addEventListener("click", async () => {
    const text = btn.dataset.copy || btn.parentElement.querySelector("code").textContent;
    const ok = await copy(text);
    btn.classList.toggle("done", ok);
    if (btn.classList.contains("copy")) btn.textContent = ok ? "Copied" : "Press ⌘C";
    announce(ok ? "Copied to clipboard" : "Could not copy");
    clearTimeout(timer);
    timer = setTimeout(() => {
      btn.classList.remove("done");
      if (btn.classList.contains("copy")) btn.textContent = "Copy";
    }, 1800);
  });
}

// Menus close on outside click, Escape and navigation
for (const d of $$("details.menu, details.side-m")) {
  document.addEventListener("click", (e) => {
    if (d.open && (!d.contains(e.target) || e.target.closest("a"))) d.open = false;
  });
  d.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && d.open) {
      d.open = false;
      $("summary", d).focus();
    }
  });
}

// Trailer
for (const box of $$("[data-video]")) {
  const video = $("video", box);
  const play = $(".video-play", box);
  video.controls = false;
  play.hidden = false;
  play.addEventListener("click", () => {
    play.hidden = true;
    video.controls = true;
    video.focus();
    video.play()?.catch(() => {});
  });
}

// Highlight the section being read
const tocLinks = $$(".toc a");
if (tocLinks.length) {
  const heads = tocLinks.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1))));
  let queued = false;
  const mark = () => {
    queued = false;
    let at = 0;
    heads.forEach((h, i) => {
      if (h && h.getBoundingClientRect().top < 140) at = i;
    });
    tocLinks.forEach((a, i) => (i === at ? a.setAttribute("aria-current", "location") : a.removeAttribute("aria-current")));
  };
  addEventListener("scroll", () => !queued && (queued = requestAnimationFrame(mark)), { passive: true });
  mark();
}

// Search
const dialog = $("dialog.search");
if (dialog) {
  const input = $("input", dialog);
  const list = $("ul", dialog);
  const status = $(".search-status", dialog);
  let index;
  let active = 0;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  for (const k of $$(".search-open kbd")) k.textContent = mac ? "⌘K" : "Ctrl K";

  const load = () =>
    (index ??= fetch(dialog.dataset.index).then((r) => {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }));

  const select = (i) => {
    const items = $$("li", list);
    if (!items.length) return input.removeAttribute("aria-activedescendant");
    active = (i + items.length) % items.length;
    items.forEach((li, n) => li.setAttribute("aria-selected", String(n === active)));
    input.setAttribute("aria-activedescendant", items[active].id);
    items[active].scrollIntoView({ block: "nearest" });
  };

  const highlight = (el, text, q) => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!terms.length) return (el.textContent = text);
    text.split(new RegExp(`(${terms.join("|")})`, "gi")).forEach((part, i) => {
      if (i % 2) el.append(Object.assign(document.createElement("mark"), { textContent: part }));
      else el.append(part);
    });
  };

  const run = async () => {
    let data;
    try {
      data = await load();
    } catch {
      index = undefined;
      status.textContent = "Search could not load. Try again.";
      return;
    }
    const q = input.value.trim();
    const hits = q ? search(data, q) : data.filter((e) => !e.s).slice(0, 6);
    list.replaceChildren(
      ...hits.map((e, i) => {
        const li = document.createElement("li");
        li.id = `r${i}`;
        li.setAttribute("role", "option");
        const a = Object.assign(document.createElement("a"), { href: e.u, tabIndex: -1 });
        const title = document.createElement("strong");
        highlight(title, e.s || e.t, q);
        if (e.s) title.append(Object.assign(document.createElement("em"), { textContent: e.t }));
        const text = document.createElement("span");
        highlight(text, snippet(e.x, q), q);
        a.append(title, text);
        a.addEventListener("click", () => dialog.close());
        li.append(a);
        return li;
      }),
    );
    status.textContent = !q ? "" : hits.length ? `${hits.length} result${hits.length === 1 ? "" : "s"}` : `Nothing found for “${q}”.`;
    status.classList.toggle("sr", hits.length > 0);
    select(0);
  };

  const open = () => {
    if (dialog.open) return;
    dialog.showModal();
    input.select();
    run();
  };
  for (const b of $$("[data-search-open]")) {
    b.hidden = false;
    b.addEventListener("click", open);
  }
  input.addEventListener("input", run);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      select(active + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      $$("a", list)[active]?.click();
    } else if (e.key === "Escape") {
      e.preventDefault();
      dialog.close();
    }
  });
  dialog.addEventListener("click", (e) => e.target === dialog && dialog.close());
  addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
    if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
      e.preventDefault();
      open();
    }
  });
}

if (document.body.hasAttribute("data-live")) {
  new EventSource(`${root.dataset.base ?? ""}/__reload`).onmessage = () => location.reload();
}

if (document.body.classList.contains("is-home") && "IntersectionObserver" in window) motion();
