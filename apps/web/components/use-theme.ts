"use client";

import { useCallback, useEffect, useState } from "react";
import {
  persistTheme,
  resolveInitialTheme,
  type Theme,
} from "@/lib/theme";

/**
 * Shared theme controller used by the workspace shell and the auth screens.
 *
 * The *painted* theme is decided by the inline head script in the document
 * before first paint, so this hook only needs to (a) sync its React state to
 * whatever the DOM already shows and (b) write the choice back to storage on an
 * explicit toggle. That keeps the initial render flash-free on every route.
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>("light");

  // Adopt the theme that the inline head script already applied.
  useEffect(() => {
    setThemeState(resolveInitialTheme());
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    persistTheme(next);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setThemeState(next);
    persistTheme(next);
  }, [theme]);

  return { theme, setTheme, toggleTheme };
}
