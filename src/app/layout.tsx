import type { Metadata } from "next";
import { Inter, Space_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { NO_FLASH_SCRIPT } from "@/components/theme-toggle";

// Space Grotesk for display: it has the slightly technical, drafted feel of
// spec sheets without tipping into novelty. Inter carries the body, JetBrains
// Mono carries every number — and in this product almost everything is a number.
const display = Space_Grotesk({ subsets: ["latin"], variable: "--font-display" });
const body = Inter({ subsets: ["latin"], variable: "--font-body" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Skopos",
  description: "Measures a build against the design it was made from.",
};

/**
 * Tells the browser which theme to expect before any CSS is parsed, so the
 * scrollbars and form controls don't paint in the wrong scheme for a frame.
 * The inline script below then narrows it to the user's actual choice.
 */
export const viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F8F9FB" },
    { media: "(prefers-color-scheme: dark)", color: "#0C0F16" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the inline script below mutates data-theme
    // before React hydrates, so the server markup and the live DOM legitimately
    // differ on this one attribute. Without it React logs a mismatch on every
    // load, which trains people to ignore console warnings.
    <html
      lang="en"
      data-theme="dark"
      suppressHydrationWarning
      className={`${display.variable} ${body.variable} ${mono.variable}`}
    >
      <head>
        {/* Blocking on purpose. An effect runs after first paint, which means a
            light-mode user sees a dark flash on every navigation. */}
        <script dangerouslySetInnerHTML={{ __html: NO_FLASH_SCRIPT }} />
      </head>
      <body className="font-sans">{children}</body>
    </html>
  );
}
