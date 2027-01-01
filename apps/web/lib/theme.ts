/**
 * Single source of truth for the VERITAS light/dark theme.
 *
 * The workspace ships exactly two themes. The active one is expressed on the
 * document element as both `class="dark"` (for the Tailwind `dark:` variant and
 * the CSS token remap in globals.css) and `data-theme="light|dark"` (for
 * directly authored selectors). The choice is persisted under a single
 * localStorage key so it survives navigation and full page reloads.
 *
 * This module is intentionally free of a "use client" directive and of any
 * module-level browser access so it can be imported from both the server
 * `RootLayout` (for {@link THEME_INIT_SCRIPT}) and client components (via the
 * {@link useTheme} hook).
 */

export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "veritas.theme";

/**
 * Resolve the theme to use on first paint: the user's saved preference when it
 * is a valid value, otherwise the operating-system colour scheme.
 */
export function resolveInitialTheme(): Theme {
  if (typeof window === "undefined") return "light";
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    /* storage unavailable (private mode) — fall through to the OS preference */
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Reflect a theme on the document element without persisting it. */
export function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.dataset.theme = theme;
}

/** Reflect a theme on the document element and remember the choice. */
export function persistTheme(theme: Theme): void {
  applyTheme(theme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* storage unavailable — the in-memory choice still applies for this session */
  }
}

/**
 * Render-blocking script injected into <head>. It applies the resolved theme to
 * <html> before the browser paints the body, which removes the "wrong theme"
 * flash on first load. Kept as a plain string (not a React component) so the
 * server layout can inline it verbatim.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var k="${THEME_STORAGE_KEY}";var s=localStorage.getItem(k);var t=(s==="dark"||s==="light")?s:(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");var r=document.documentElement;r.classList.toggle("dark",t==="dark");r.dataset.theme=t;r.style.colorScheme=t;}catch(e){}})();`;
