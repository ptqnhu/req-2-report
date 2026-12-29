// The app's look: light mode is "coast" (a light beach day with Pantone's Aqua Splash as the accent), dark mode is
// "cosmos" (deep night blue around Aqua Splash). A choice made with the menu's switch is kept in this browser; until
// then the look follows the computer's light or dark setting. Set on <html data-theme> before the first paint
// (index.html) so the page doesn't flash.

const KEY = "app.theme";
export const THEMES = ["coast", "cosmos"];
export const THEME_NAME = { coast: "Coast", cosmos: "Cosmos" };
export const THEME_MODE = { coast: "light mode", cosmos: "dark mode" };
export const THEME_ICON = { coast: "coast", cosmos: "planet" };
/** The menu switch's names for the two looks: what they are, not their theme names */
export const THEME_LABEL = { coast: "Light", cosmos: "Dark" };

export function loadTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    if (THEMES.includes(saved)) return saved;
  } catch { /* private mode: fall back to the computer's setting */ }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "cosmos" : "coast";
}

/** Shows a look. Only the switch passes save, so a look picked from the computer's setting isn't kept. */
export function applyTheme(theme, { save = false } = {}) {
  document.documentElement.dataset.theme = theme;
  if (save) try { localStorage.setItem(KEY, theme); } catch { /* private mode: the choice lasts this visit only */ }
}
