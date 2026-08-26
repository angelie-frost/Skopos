import type { Config } from "tailwindcss";

/**
 * Colours are declared once here and consumed as ordinary utilities
 * (`bg-panel`, `text-muted`, `border-line`, `bg-accent/10`). Components should
 * never reach for `bg-[var(--panel)]` — that form breaks opacity modifiers and
 * hides the palette from Tailwind IntelliSense.
 */
const channel = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-body)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-body)", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      colors: {
        ink: channel("ink"),
        panel: channel("panel"),
        line: channel("line"),
        muted: channel("muted"),
        fg: channel("fg"),
        pass: channel("pass"),
        close: channel("close"),
        fix: channel("fix"),
        accent: channel("accent"),
      },
      borderColor: {
        DEFAULT: channel("line"),
      },
      keyframes: {
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
      },
      animation: {
        "fade-in": "fade-in 200ms ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config;
