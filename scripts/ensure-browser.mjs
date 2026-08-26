import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";

// `require` does not exist in an ES module, so a bare `require("playwright")`
// throws ReferenceError — which the try/catch below would swallow as "not
// installed", making the skip check silently useless and re-downloading the
// browser on every install. createRequire is the ESM-safe equivalent.
const require = createRequire(import.meta.url);

/**
 * Ensures the Playwright browser is present after `npm install`.
 *
 * Wired to `postinstall` so the setup is two commands, not three. Three things
 * this does that the obvious one-liner (`"postinstall": "playwright install
 * chromium"`) does not:
 *
 * 1. **Skips when already installed.** Playwright's own installer is fast on a
 *    cache hit, but it still prints a wall of output that makes every install
 *    look like it's downloading 150MB again. Checking first keeps the common
 *    case silent.
 *
 * 2. **Never fails the install.** A `postinstall` that exits non-zero fails
 *    `npm install` entirely, so an offline laptop or a blocked CDN would leave
 *    someone with no node_modules at all — a much worse problem than a missing
 *    browser. This always exits 0 and prints what to run by hand.
 *
 * 3. **Works on Windows.** `cmd.exe` has no `true`, so the usual `|| true`
 *    guard is a syntax error there. Doing the branching in Node sidesteps the
 *    shell entirely.
 *
 * Set SKOPOS_SKIP_BROWSER=1 to opt out — useful in a CI image that bakes the
 * browser in, or in a container that already has one.
 */

if (process.env.SKOPOS_SKIP_BROWSER === "1") {
  console.log("[skopos] SKOPOS_SKIP_BROWSER=1 — skipping the browser check.");
  process.exit(0);
}

const MANUAL = "npx playwright install chromium";

function installedPath() {
  try {
    // Resolved lazily: during a fresh `npm install` this file can run before
    // playwright is fully linked, and a top-level import would throw.
    const { chromium } = require("playwright");
    const path = chromium.executablePath();
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

const existing = installedPath();
if (existing) {
  console.log("[skopos] Chromium already installed — skipping download.");
  process.exit(0);
}

console.log("[skopos] Installing Chromium for page scanning (one time, ~150MB)…");

const result = spawnSync(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["playwright", "install", "chromium"],
  { stdio: "inherit", shell: process.platform === "win32" },
);

if (result.status === 0) {
  console.log("[skopos] Chromium ready. Run `npm run dev`.");
  process.exit(0);
}

// Deliberately exit 0. See note 2 above.
console.warn(
  [
    "",
    "[skopos] Couldn't install Chromium automatically.",
    "         Everything else installed fine — scans just won't run until the",
    "         browser is present. When you're back online, run:",
    "",
    `             ${MANUAL}`,
    "",
  ].join("\n"),
);
process.exit(0);
