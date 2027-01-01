// All copy and images start in reading order. Only pin the tour when both
// columns fit, and undo the enhancement if motion or viewport settings change.
export function motion() {
  const one = (selector) => document.querySelector(selector);
  const all = (selector) => [...document.querySelectorAll(selector)];
  const tour = one(".tour");
  const chapters = all(".chapter");
  const scenes = all(".scene");
  const tabs = all(".showcase a");
  const screens = one(".screens");
  const hero = one(".hero");
  const diagram = one(".converge");
  const stage = one(".stage-wrap");
  const wide = matchMedia("(min-width: 961px) and (min-height: 660px)");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (n) => Math.max(0, Math.min(1, n));
  let frame, tilt, pointer;
  let files = [];

  // Seek paused animations so the window moves in lockstep with scrolling.
  function scrub(element, from, to) {
    const animation = element.animate([from, to], { duration: 1000, fill: "both" });
    animation.pause();
    return animation;
  }

  function draw() {
    frame = 0;
    if (tilt && stage.classList.contains("live")) {
      const y = stage.getBoundingClientRect().top;
      tilt.currentTime = 1000 * clamp(1 - (y - 90) / (innerHeight * 0.66));
    }
    if (files.length && hero.classList.contains("live")) {
      files.forEach((file, i) => {
        file.currentTime = 1000 * clamp((scrollY - i * 18) / 145);
      });
    }
    if (!tour.classList.contains("pinned") || !tour.classList.contains("live")) return;
    const index = Math.max(0, chapters.findLastIndex((c) => c.getBoundingClientRect().top <= innerHeight * 0.52));
    if (scenes[index].classList.contains("current")) return;
    scenes.forEach((scene, i) => {
      scene.classList.toggle("current", index === i);
      if (index === i) tabs[i].setAttribute("aria-current", "location");
      else tabs[i].removeAttribute("aria-current");
    });
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      entry.target.classList.toggle("live", entry.isIntersecting);
      if (entry.isIntersecting) entry.target.classList.add("seen");
    }
    schedule();
  });
  const observed = all(".hero, .stage-wrap, .tour, .chapter, .example, .agent-row, .ledger, .split-head, .ways, .hub, .pair, .rules, .term, .video, .platforms, .closing");

  function parallax(event) {
    if (event.pointerType !== "mouse") return;
    const x = (event.clientX / innerWidth - 0.5) * 16;
    const y = (event.clientY / innerHeight - 0.5) * 12;
    const start = getComputedStyle(diagram).translate;
    pointer?.cancel();
    pointer = diagram.animate([{ translate: start }, { translate: `${x}px ${y}px` }], {
      duration: 300, easing: "ease-out", fill: "forwards",
    });
  }

  function setup() {
    const pin = wide.matches && !reduce.matches;
    tour.classList.toggle("pinned", pin);
    scenes.forEach((scene, i) => {
      const container = pin ? screens : chapters[i];
      if (scene.parentElement !== container) container.append(scene);
      scene.classList.remove("current");
    });
    tilt?.cancel();
    files.forEach((file) => file.cancel());
    files = [];
    pointer?.cancel();
    hero.removeEventListener("pointermove", parallax);
    if (pin) {
      tilt = scrub(one(".shot-hero"),
        { transform: "perspective(1350px) rotateX(19deg) scale(.86)" },
        { transform: "perspective(1350px) rotateX(0deg) scale(1)" },
      );
      files = all(".fragment").map((file) => {
        const { dx, dy } = file.dataset;
        return scrub(file, { transform: "none" }, { transform: `translate(${dx}px, ${dy}px) scale(.05)` });
      });
      hero.addEventListener("pointermove", parallax);
    } else {
      tilt = null;
    }
    observer.disconnect();
    removeEventListener("scroll", schedule);
    removeEventListener("resize", schedule);
    if (reduce.matches) return;
    observed.forEach((el) => observer.observe(el));
    if (pin) {
      addEventListener("scroll", schedule, { passive: true });
      addEventListener("resize", schedule);
      schedule();
    }
  }

  wide.addEventListener("change", setup);
  reduce.addEventListener("change", setup);
  setup();
}
