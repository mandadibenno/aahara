export type ThemeChoice = "system" | "light" | "dark";
const KEY = "aahara-theme";

/** Ojas is designed dark-first ("dark luxe"), so dark is the default until someone picks otherwise. */
export function getTheme(): ThemeChoice {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "system" || v === "dark" ? v : "dark";
}

export function applyTheme(choice: ThemeChoice = getTheme()): void {
  const dark = choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  // Match the browser/status bar to the app background.
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", dark ? "#000000" : "#f7f4ee"));
}

export function setTheme(choice: ThemeChoice): void {
  localStorage.setItem(KEY, choice);
  applyTheme(choice);
}

export function watchSystemTheme(): () => void {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const fn = () => getTheme() === "system" && applyTheme("system");
  mq.addEventListener("change", fn);
  return () => mq.removeEventListener("change", fn);
}
