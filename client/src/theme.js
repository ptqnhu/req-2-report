// The app's look: "space" (deep night blue around Pantone's Aqua Splash, the default) or "chocomint" (Choco mint: the
// light greys with mint and choco). Kept in this browser, and set on <html data-theme> before the first paint so the
// page doesn't flash. "classic" is its old name, still read so a saved choice carries over.

const KEY = "app.theme";
export const THEMES = ["space", "chocomint"];
export const THEME_NAME = { space: "Space", chocomint: "Choco mint" };

export function loadTheme() {
  try {
    const saved = localStorage.getItem(KEY) === "classic" ? "chocomint" : localStorage.getItem(KEY);
    return THEMES.includes(saved) ? saved : "space";
  } catch { return "space"; }
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(KEY, theme); } catch { /* private mode: the choice lasts this visit only */ }
}
