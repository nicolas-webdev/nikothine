import { motion } from "./motion.js";
import { search, snippet, terms } from "./search.js";
import { messagesFor } from "./i18n.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const root = document.documentElement;

// One 404.html answers every miss. Under another language it shows that
// language's page, before anything below looks at the document.
const lost = document.body.classList.contains("is-lost") && root.lang === "en"
  && $$("[data-lang-switch]").find((a) => location.pathname.startsWith(a.pathname));
if (lost) {
  try {
    const response = await fetch(new URL("404.html", lost.href));
    if (response.ok) {
      const page = new DOMParser().parseFromString(await response.text(), "text/html");
      for (const part of ["body > .skip", "body > header", "body > main", "body > footer"]) $(part)?.replaceWith($(part, page));
      root.lang = page.documentElement.lang;
      document.title = page.title;
    }
  } catch {
    // The English page stays, and it links to the other languages.
  }
}
const text = messagesFor(root.lang);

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
    announce(next === "dark" ? text.darkTheme : text.lightTheme);
  });
}

// The language switch keeps the reader at the same place. Headings of the docs
// name their counterpart; ids written by the templates are the same everywhere.
const switches = $$("[data-lang-switch]").map((a) => [a, a.getAttribute("href")]);
function keepPlace() {
  let id = "";
  try {
    id = decodeURIComponent(location.hash.slice(1));
  } catch {}
  const at = id && document.getElementById(id);
  const fallback = at && /^H[1-6]$/.test(at.tagName) && at.closest(".prose") ? "" : id;
  for (const [a, href] of switches) {
    const other = at && (at.getAttribute("data-alt-" + a.hreflang) ?? fallback);
    a.setAttribute("href", other ? `${href}#${encodeURIComponent(other)}` : href);
  }
}
addEventListener("hashchange", keepPlace);
keepPlace();

// Copy buttons
async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = Object.assign(document.createElement("textarea"), { value, className: "sr" });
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
    const ok = await copy(btn.dataset.copy || btn.parentElement.querySelector("code").textContent);
    btn.classList.toggle("done", ok);
    if (btn.classList.contains("copy")) btn.textContent = ok ? text.copiedButton : text.pressCopy;
    announce(ok ? text.copied : text.copyFailed);
    clearTimeout(timer);
    timer = setTimeout(() => {
      btn.classList.remove("done");
      if (btn.classList.contains("copy")) btn.textContent = text.copy;
    }, 1800);
  });
}

// Menus close on outside click, Escape and navigation
for (const d of $$("details.menu, details.side-m")) {
  document.addEventListener("click", (e) => {
    if (d.open && (!d.contains(e.target) || e.target.closest("a"))) d.open = false;
  });
  d.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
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
    // WebKit can leave every track disabled even with a default subtitle.
    // Honor any selection already made by the browser or the viewer.
    const subtitles = $("track[default]", video);
    if (subtitles && !Array.from(video.textTracks).some((track) => track.mode === "showing")) {
      subtitles.track.mode = "showing";
    }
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

  const highlight = (el, value, q) => {
    const found = terms(q).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!found.length) return (el.textContent = value);
    value.split(new RegExp(`(${found.join("|")})`, "gi")).forEach((part, i) => {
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
      status.textContent = text.searchFailed;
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
        const excerpt = document.createElement("span");
        highlight(excerpt, snippet(e.x, q), q);
        a.append(title, excerpt);
        a.addEventListener("click", () => dialog.close());
        li.append(a);
        return li;
      }),
    );
    status.textContent = !q ? "" : hits.length ? text.results(hits.length) : text.nothingFound(q);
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
    // While an input method is composing, Return and the arrows belong to it.
    if (e.isComposing || e.keyCode === 229) return;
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
    if (e.isComposing || e.keyCode === 229) return;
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
