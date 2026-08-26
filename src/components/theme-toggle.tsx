"use client";

import { useCallback, useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

/**
 * Theme control.
 *
 * Three states, not two. "System" is the default because a designer running
 * this beside Figma has already told their OS which they want, and a tool that
 * ignores that setting is a tool they have to correct every morning. It is also
 * the only option that follows a mid-session switch — macOS flipping to dark at
 * sunset should take the report with it.
 *
 * The applied theme is written to `data-theme` on <html> rather than a class,
 * so the value is inspectable in devtools and CSS can key off it without
 * specificity games. `color-scheme` rides along in globals.css, which is what
 * makes native scrollbars, form controls and the browser's own UI match.
 */

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "skopos:theme";

/**
 * Runs before first paint. Inlined into <head> as a blocking script, which is
 * the only way to avoid a flash of the wrong theme: React hydration happens
 * after the browser has already painted, so setting the attribute in an effect
 * shows the default theme for a frame or two first. That flash is most obvious
 * for the people most likely to notice it — anyone who chose light mode.
 */
export const NO_FLASH_SCRIPT = `
(function () {
  try {
    var stored = localStorage.getItem('${THEME_STORAGE_KEY}');
    var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    var resolved = stored === 'light' || stored === 'dark' ? stored : (prefersDark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', resolved);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
})();
`;

function systemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>("system");
  const [resolved, setResolved] = useState<ResolvedTheme>("dark");
  // Until this flips, the toggle renders a neutral state rather than guessing —
  // otherwise the server-rendered markup disagrees with the client and React
  // logs a hydration mismatch.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem(THEME_STORAGE_KEY) as ThemePreference | null;
    const initial: ThemePreference =
      stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
    setPreference(initial);
    setResolved(initial === "system" ? systemTheme() : initial);
    setReady(true);
  }, []);

  // Follow the OS while the preference is "system". Without this the theme is
  // only correct at load, and a sunset switch leaves the tool out of step.
  useEffect(() => {
    if (preference !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setResolved(media.matches ? "dark" : "light");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [preference]);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.setAttribute("data-theme", resolved);
  }, [resolved, ready]);

  const choose = useCallback((next: ThemePreference) => {
    setPreference(next);
    setResolved(next === "system" ? systemTheme() : next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Private browsing. The theme still applies for this session.
    }
  }, []);

  return { preference, resolved, ready, choose };
}

const OPTIONS: Array<{ value: ThemePreference; icon: typeof Sun; label: string }> = [
  { value: "light", icon: Sun, label: "Light" },
  { value: "system", icon: Monitor, label: "Match system" },
  { value: "dark", icon: Moon, label: "Dark" },
];

export function ThemeToggle() {
  const { preference, ready, choose } = useTheme();

  return (
    <div
      className="flex items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5"
      role="radiogroup"
      aria-label="Colour theme"
    >
      {OPTIONS.map(({ value, icon: Icon, label }) => {
        const active = ready && preference === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={label}
            onClick={() => choose(value)}
            className={`rounded-md p-1.5 transition-colors ${
              active ? "bg-accent/15 text-accent" : "text-muted hover:text-fg"
            }`}
          >
            <Icon className="size-3.5" />
          </button>
        );
      })}
    </div>
  );
}
