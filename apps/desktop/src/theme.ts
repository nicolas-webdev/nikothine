export type ThemeChoice = "system" | "light" | "dark";

export function savedTheme(): ThemeChoice {
  const saved = localStorage.getItem("theme");
  return saved === "light" || saved === "dark" ? saved : "system";
}

export function applyTheme() {
  const preference = savedTheme();
  const root = document.documentElement;
  // All colours change at once. WebKit holds a fade while the window is covered, and half of the
  // window would keep the old colours.
  root.classList.add("no-fades");
  root.dataset.theme = preference !== "system"
    ? preference : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  void root.offsetHeight;
  root.classList.remove("no-fades");
}

export function chooseTheme(choice: ThemeChoice) {
  localStorage.setItem("theme", choice);
  applyTheme();
}
