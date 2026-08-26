import { NextResponse } from "next/server";
import { crawl, CrawlError, checkBrowserAvailable } from "@/lib/crawler/crawl";
import { normalizeDom } from "@/lib/crawler/normalize";
import { fetchFileVersion, fetchNodeImage, fetchNodes, FigmaApiError } from "@/lib/figma/client";
import { RateLimitCooldown } from "@/lib/figma/cache";
import { readSuppressions } from "@/lib/suppressions/store";
import { recordAndDiff } from "@/lib/history/store";
import { parseFigmaTree } from "@/lib/figma/parse";
import { parseFigmaUrl, FigmaUrlError } from "@/lib/figma/url";
import { compare } from "@/lib/compare/engine";
import {
  BREAKPOINTS,
  type Breakpoint,
  type DqaError,
  type DqaReport,
  type DqaRequest,
} from "@/lib/types";

// Playwright needs the Node runtime — the Edge runtime has no child processes.
export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

/**
 * POST /api/dqa
 *
 * The contract is deliberately narrow: this handler returns either a DqaReport
 * or a DqaError, and never lets an exception escape. An unhandled throw here
 * doesn't just fail one scan — in dev it dumps a stack trace over the console
 * the user is watching, and in production it can take the route handler's
 * process down with a browser still attached.
 *
 * Every `throw` below is caught by the single try/catch at the bottom, which
 * classifies it into a typed code the client can branch on.
 */
export async function POST(request: Request): Promise<NextResponse<DqaReport | DqaError>> {
  const started = Date.now();

  try {
    const body = await parseBody(request);
    const target = parseFigmaUrl(body.figmaUrl);
    const breakpoint: Breakpoint = body.breakpoint ?? "desktop";
    const viewportWidth = BREAKPOINTS[breakpoint].width;

    // Check the browser before spending a Figma call. Figma rate-limits per
    // token, and there's no sense burning that budget on a scan that can't
    // finish anyway.
    const availability = checkBrowserAvailable();
    if (!availability.available) {
      return fail("browser_unavailable", availability.reason, availability.hint, 503);
    }

    // One cheap probe for the file's version string, then both expensive calls
    // are keyed on it. A re-scan after a code fix — the common case — touches
    // Figma zero times within the version TTL. That is the whole rate-limit fix.
    const version = await fetchFileVersion(target.fileKey, body.figmaToken);

    // Crawl and Figma fetch are independent — running them together roughly
    // halves wall-clock time on a cold browser.
    const [crawlResult, nodeResult, figmaImage] = await Promise.all([
      crawl({ url: body.devUrl, breakpoint, scopeSelector: body.scopeSelector }),
      fetchNodes(target.fileKey, target.nodeId, body.figmaToken, {
        version,
        force: body.refreshFigma,
      }),
      fetchNodeImage(target.fileKey, target.nodeId, body.figmaToken, 2, {
        version,
        force: body.refreshFigma,
      }),
    ]);

    const figmaSpec = parseFigmaTree(nodeResult.node, { viewportWidth });
    const domNodes = normalizeDom(crawlResult.snapshot);
    const sections = new Map(crawlResult.snapshot.nodes.map((node) => [node.id, node.section]));

    // Read from disk each scan rather than caching: the file is committable, so
    // a teammate's acceptance lands via git pull and must take effect without a
    // server restart.
    const suppressions = await readSuppressions();
    const result = compare(domNodes, figmaSpec.nodes, {
      sections,
      suppressions,
      breakpoint,
      viewportWidth,
    });

    const report: DqaReport = {
      meta: {
        devUrl: body.devUrl,
        figmaUrl: body.figmaUrl,
        fileKey: target.fileKey,
        nodeId: target.nodeId,
        breakpoint,
        viewportWidth,
        figmaFrameWidth: Math.round(figmaSpec.frame.width / figmaSpec.scale),
        scale: Math.round(figmaSpec.scale * 1000) / 1000,
        scannedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
        figmaCache: {
          spec: nodeResult.stats.source,
          image: figmaImage.stats.source,
          requestsSpent:
            nodeResult.stats.requestsSpent + figmaImage.stats.requestsSpent + (version ? 1 : 0),
        },
      },
      score: result.score,
      categories: result.categories,
      byCategory: result.byCategory,
      elements: result.elements,
      passingCount: result.passingCount,
      coverage: result.coverage,
      suppressedCount: result.suppressedCount,
      staleSuppressionCount: result.staleSuppressionCount,
      unmatched: result.unmatched,
      screenshots: {
        dev: crawlResult.screenshot.dataUrl,
        figma: figmaImage.dataUrl,
        devHeight: crawlResult.snapshot.documentHeight,
        figmaHeight: figmaSpec.frame.height,
      },
    };

    // History is recorded after the report is complete and never allowed to
    // fail the scan: a full-disk or read-only filesystem should cost the delta,
    // not the result the user waited thirty seconds for.
    const delta = await recordAndDiff(report).catch(() => null);

    return NextResponse.json({ ...report, delta });
  } catch (error) {
    return classify(error);
  }
}

class RequestError extends Error {}

/**
 * Blocks the obvious SSRF targets.
 *
 * The scanner fetches any URL it is handed, from the server, with the server's
 * network position. On a laptop that is harmless. The moment this is hosted so
 * a second designer can reach it, an unguarded devUrl is a request-forgery
 * primitive pointed at everything the host can see — including cloud metadata
 * endpoints, which hand out credentials to anyone who asks.
 *
 * localhost is exempted deliberately: scanning your own dev server is the
 * primary workflow. Remove that exemption before deploying anywhere shared.
 */
function assertScannableUrl(raw: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new RequestError("That dev URL isn't a valid URL.");
  }

  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1") return;

  const isPrivate =
    host === "169.254.169.254" ||
    host === "metadata.google.internal" ||
    host.endsWith(".internal") ||
    host.endsWith(".local") ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^127\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);

  if (isPrivate) {
    throw new RequestError(
      `${host} is a private or metadata address, which the scanner won't fetch. Use a public staging URL, or localhost for a local dev server.`,
    );
  }
}

async function parseBody(request: Request): Promise<DqaRequest> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new RequestError("The request body isn't valid JSON.");
  }

  const body = raw as Partial<DqaRequest>;

  if (!body?.devUrl || !body?.figmaUrl || !body?.figmaToken) {
    throw new RequestError("A dev URL, a Figma frame URL, and a Figma token are all required.");
  }
  if (!/^https?:\/\//i.test(body.devUrl)) {
    throw new RequestError("The dev URL needs an http:// or https:// scheme.");
  }
  assertScannableUrl(body.devUrl);
  if (body.breakpoint && !(body.breakpoint in BREAKPOINTS)) {
    throw new RequestError(`Unknown breakpoint "${body.breakpoint}".`);
  }

  return body as DqaRequest;
}

/** Maps any thrown value onto the typed error contract. */
function classify(error: unknown): NextResponse<DqaError> {
  if (error instanceof RequestError) {
    return fail("invalid_request", error.message, undefined, 400);
  }

  if (error instanceof FigmaUrlError) {
    return fail("invalid_figma_url", error.message, "Select a frame in Figma, then use Share → Copy link.", 400);
  }

  if (error instanceof CrawlError) {
    // 503 for a missing browser: it's an environment problem the user can fix,
    // not a bad request. 502 for a crawl failure: the upstream site misbehaved.
    const status = error.code === "browser_unavailable" ? 503 : 502;
    return fail(error.code, error.message, error.hint, status);
  }

  if (error instanceof RateLimitCooldown) {
    const remaining = Math.max(0, error.resetsAt - Date.now());
    const minutes = Math.ceil(remaining / 60_000);
    const when =
      minutes > 90 ? `about ${Math.round(minutes / 60)} hours` : `about ${minutes} minutes`;

    // A plan-tier limit needs a different instruction entirely: waiting does
    // not clear it, and neither does a different token, because the cap belongs
    // to the file. Telling someone to "wait it out" there sends them in a
    // circle — and telling them to try another account sends them to create one
    // that will fail identically.
    return fail(
      "figma_rate_limited",
      error.planLimited
        ? "This Figma file is capped at its lowest request tier."
        : "Skipping the Figma call — this token was rate-limited on this file recently.",
      error.planLimited
        ? `${error.message} Move the file into a paid team, or duplicate it into one and scan the copy. Another token on another account will hit the same cap. Cached frames still scan.`
        : `Not retrying for ${when}. Cached frames still scan, so re-running a frame you've scanned before works right now.`,
      429,
    );
  }

  if (error instanceof FigmaApiError) {
    return fail(error.code, error.message, error.hint, error.status);
  }

  // Anything left is a bug in this codebase rather than a user or upstream
  // problem, so it gets logged server-side and generalised for the client.
  console.error("[dqa] unhandled error:", error);
  return fail(
    "internal",
    "Something failed inside the scanner.",
    error instanceof Error ? error.message.split("\n")[0] : undefined,
    500,
  );
}

function fail(
  code: DqaError["code"],
  message: string,
  hint: string | undefined,
  status: number,
): NextResponse<DqaError> {
  return NextResponse.json({ error: true as const, code, message, hint }, { status });
}
