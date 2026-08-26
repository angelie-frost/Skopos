import { existsSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { extractComputedStyles, TRACKED_PROPERTIES, type RawDomSnapshot } from "./extractor";
import { BREAKPOINTS, type Breakpoint } from "../types";

/**
 * Node-side Playwright driver.
 *
 * Two responsibilities beyond "load a page":
 *
 * 1. **Failing legibly.** The most common first-run problem is running
 *    `npm install` without `npx playwright install chromium`. Playwright's own
 *    error for that is a wall of text ending in a stack trace. `checkBrowserAvailable`
 *    catches it before launch and turns it into one sentence and one command.
 *
 * 2. **Determinism.** If animations aren't frozen, two scans of the same URL
 *    produce different pixels, the overlay view shows phantom diffs, and people
 *    stop trusting the tool. `freezePage` handles that.
 */

export type CrawlFailureCode = "browser_unavailable" | "crawl_failed";

export class CrawlError extends Error {
  constructor(
    readonly code: CrawlFailureCode,
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = "CrawlError";
  }
}

export interface CrawlOptions {
  url: string;
  breakpoint: Breakpoint;
  scopeSelector?: string;
  /** Extra wait after network idle, for client-rendered apps. */
  settleMs?: number;
  maxNodes?: number;
  navigationTimeoutMs?: number;
}

export interface CrawlResult {
  snapshot: RawDomSnapshot;
  screenshot: { dataUrl: string; width: number; height: number };
}

/**
 * Verifies a browser can be launched, without launching one.
 *
 * Cheap enough to call before any other work, which matters: there's no point
 * spending a Figma API call and its rate-limit budget on a scan that will die
 * at the browser step anyway.
 */
export function checkBrowserAvailable():
  | { available: true }
  | { available: false; reason: string; hint: string } {
  if (process.env.BROWSER_WS_ENDPOINT) {
    // Remote browser — can't verify without connecting, and connecting is the
    // expensive thing we're avoiding. Trust it; launch() reports if it's wrong.
    return { available: true };
  }

  let executablePath: string | undefined;
  try {
    executablePath = chromium.executablePath();
  } catch {
    return {
      available: false,
      reason: "Playwright can't locate a Chromium build on this machine.",
      hint: "Run `npx playwright install chromium` in the project root, then scan again.",
    };
  }

  if (!executablePath || !existsSync(executablePath)) {
    return {
      available: false,
      reason:
        "Chromium isn't installed. `npm install` fetches the Playwright library but not the browser itself.",
      hint: "Run `npx playwright install chromium` in the project root, then scan again.",
    };
  }

  return { available: true };
}

export async function crawl(opts: CrawlOptions): Promise<CrawlResult> {
  const availability = checkBrowserAvailable();
  if (!availability.available) {
    throw new CrawlError("browser_unavailable", availability.reason, availability.hint);
  }

  const { width, height } = BREAKPOINTS[opts.breakpoint];
  const navigationTimeout = opts.navigationTimeoutMs ?? 30_000;

  let browser: Browser | undefined;
  let context: BrowserContext | undefined;

  try {
    browser = await launch();
    context = await browser.newContext({
      viewport: { width, height },
      // 1x, not 2x. The screenshot is a comparison aid, not an asset: at 2x a
      // 1440x6000 page becomes a 2880x12000 PNG — tens of megabytes before
      // base64 inflates it another third, all inside one JSON response that
      // React then holds in state. Measurements come from the DOM, so nothing
      // downstream loses precision.
      deviceScaleFactor: 1,
      // A real UA keeps CDN bot walls and adaptive serving out of the results.
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      // Figma frames are light unless stated otherwise. Matching the scheme
      // avoids grading an entire dark-mode render as broken.
      colorScheme: "light",
      reducedMotion: "reduce",
      ignoreHTTPSErrors: true, // self-signed certs are normal on staging
    });

    const page = await context.newPage();
    page.setDefaultTimeout(navigationTimeout);

    await navigate(page, opts.url, navigationTimeout);

    // Best-effort settling. None of these are fatal: a page holding a websocket
    // never reaches network idle, and a page with no webfonts may never resolve
    // `document.fonts.ready`.
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
    await autoScroll(page);
    await freezePage(page);
    await page.waitForTimeout(opts.settleMs ?? 400);

    const snapshot = await page.evaluate(extractComputedStyles, {
      properties: [...TRACKED_PROPERTIES],
      scopeSelector: opts.scopeSelector || "body",
      minSize: 4,
      maxNodes: opts.maxNodes ?? 1500,
    });

    if (!snapshot.nodes.length) {
      throw new CrawlError(
        "crawl_failed",
        "The page loaded but no visible elements were found.",
        opts.scopeSelector
          ? `Nothing matched the scope selector "${opts.scopeSelector}". Try removing it.`
          : "The page may render inside a canvas or an iframe, or sit behind a login wall.",
      );
    }

    // JPEG at 82 is visually indistinguishable for this purpose and typically
    // an order of magnitude smaller than a full-page PNG.
    const buffer = await page.screenshot({
      fullPage: true,
      type: "jpeg",
      quality: 82,
      animations: "disabled",
    });

    return {
      snapshot,
      screenshot: {
        dataUrl: `data:image/jpeg;base64,${buffer.toString("base64")}`,
        width,
        height: snapshot.documentHeight,
      },
    };
  } catch (error) {
    throw asCrawlError(error, opts.url);
  } finally {
    // Both best-effort: a failed close must not mask the original error, and
    // must not leak a browser process either.
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
}

/**
 * Local dev uses the bundled Chromium. Serverless (Vercel, Lambda) has no
 * browser binary and the layer size limit makes shipping one impractical, so
 * BROWSER_WS_ENDPOINT points at a remote grid instead.
 */
async function launch(): Promise<Browser> {
  const endpoint = process.env.BROWSER_WS_ENDPOINT;

  if (endpoint) {
    try {
      return await chromium.connect(endpoint, { timeout: 20_000 });
    } catch {
      throw new CrawlError(
        "browser_unavailable",
        "Couldn't reach the remote browser at BROWSER_WS_ENDPOINT.",
        "Check the endpoint URL and its token, or unset the variable to use a local Chromium.",
      );
    }
  }

  try {
    return await chromium.launch({
      headless: true,
      args: [
        "--disable-dev-shm-usage", // /dev/shm is tiny inside containers
        "--font-render-hinting=none", // stable glyph metrics across machines
      ],
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message.split("\n")[0] : "unknown error";
    throw new CrawlError(
      "browser_unavailable",
      `Chromium failed to start: ${detail}`,
      "Run `npx playwright install chromium`. On Linux you may also need `npx playwright install-deps`.",
    );
  }
}

async function navigate(page: Page, url: string, timeout: number): Promise<void> {
  let response;

  try {
    response = await page.goto(url, { waitUntil: "domcontentloaded", timeout });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";

    if (/ERR_NAME_NOT_RESOLVED|getaddrinfo/i.test(message)) {
      throw new CrawlError(
        "crawl_failed",
        `Couldn't resolve ${hostOf(url)}.`,
        "Check the URL for typos, and that the host is reachable from this machine.",
      );
    }
    if (/ERR_CONNECTION_REFUSED|ECONNREFUSED/i.test(message)) {
      throw new CrawlError(
        "crawl_failed",
        `Nothing is listening at ${hostOf(url)}.`,
        "If this is a local dev server, confirm it's running on that port.",
      );
    }
    if (/Timeout|timed out/i.test(message)) {
      throw new CrawlError(
        "crawl_failed",
        `${hostOf(url)} didn't respond within ${timeout / 1000}s.`,
        "The site may be slow to boot, or blocking headless browsers.",
      );
    }
    throw new CrawlError("crawl_failed", `Couldn't load ${hostOf(url)}.`, message.split("\n")[0]);
  }

  // A 404 page still renders, and comparing it against a design frame produces
  // a confidently wrong report. Fail loudly instead.
  const status = response?.status();
  if (status && status >= 400) {
    throw new CrawlError(
      "crawl_failed",
      `${hostOf(url)} returned HTTP ${status}.`,
      status === 401 || status === 403
        ? "The page is behind auth. Scans currently run unauthenticated."
        : "Check the path — scanning an error page produces a meaningless report.",
    );
  }
}

/** Step down the page so IntersectionObserver-driven content mounts, then return to the top. */
async function autoScroll(page: Page): Promise<void> {
  await page
    .evaluate(async () => {
      const step = window.innerHeight * 0.8;
      let y = 0;
      let guard = 0;

      // The guard bounds infinite-scroll pages, which grow faster than this
      // loop can walk them.
      while (y < document.body.scrollHeight && guard < 40) {
        window.scrollTo(0, y);
        await new Promise((resolve) => setTimeout(resolve, 180));
        y += step;
        guard++;
      }

      window.scrollTo(0, 0);
      await new Promise((resolve) => setTimeout(resolve, 300));
    })
    .catch(() => {});

  // Wait on images that began loading during the scroll, with a per-image cap
  // so one broken asset can't stall the scan.
  await page
    .evaluate(() =>
      Promise.all(
        Array.from(document.images)
          .filter((img) => !img.complete)
          .map(
            (img) =>
              new Promise<void>((resolve) => {
                img.onload = () => resolve();
                img.onerror = () => resolve();
                setTimeout(resolve, 3000);
              }),
          ),
      ).then(() => undefined),
    )
    .catch(() => {});
}

/** Freeze the page so two scans of the same URL produce identical pixels. */
async function freezePage(page: Page): Promise<void> {
  await page
    .addStyleTag({
      content: `
        *, *::before, *::after {
          animation-play-state: paused !important;
          animation-delay: 0s !important;
          transition: none !important;
          caret-color: transparent !important;
          scroll-behavior: auto !important;
        }
        /* A sticky header re-renders at every scroll offset during a full-page
           screenshot, appearing once per viewport height in the output. */
        [style*="position: sticky"], .sticky { position: relative !important; }
      `,
    })
    .catch(() => {});

  await page.evaluate(() => document.fonts?.ready).catch(() => {});
}

function asCrawlError(error: unknown, url: string): CrawlError {
  if (error instanceof CrawlError) return error;

  const message = error instanceof Error ? error.message : String(error);

  if (/Target (page|closed)|browser has been closed/i.test(message)) {
    return new CrawlError(
      "crawl_failed",
      "The browser closed unexpectedly mid-scan.",
      "Very large pages can exhaust memory. Try a narrower scope selector.",
    );
  }

  return new CrawlError("crawl_failed", `The scan of ${hostOf(url)} failed.`, message.split("\n")[0]);
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
