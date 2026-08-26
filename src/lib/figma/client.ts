/**
 * Minimal typed surface over the two Figma REST endpoints Skopos needs.
 * Errors are translated into sentences a developer can act on, because the raw
 * API returns `403 {}` for both "bad token" and "no access to this file".
 */

import { cached, checkCooldown, noteRateLimit, RateLimitCooldown, type CacheStats } from "./cache";

const API = "https://api.figma.com/v1";

/**
 * Node payloads change only when the design changes, and the `version` guard
 * catches that exactly — so the TTL exists purely to bound unbounded growth.
 * Rendered images are keyed the same way and are the more expensive call, so
 * they get the longer life.
 */
const NODE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const IMAGE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const VERSION_TTL_MS = 5 * 60 * 1000;

export interface FigmaPaint {
  type: string;
  visible?: boolean;
  opacity?: number;
  color?: { r: number; g: number; b: number; a?: number };
  gradientStops?: Array<{ color: { r: number; g: number; b: number; a?: number }; position: number }>;
}

export interface FigmaTypeStyle {
  fills?: FigmaPaint[];
  fontFamily?: string;
  fontPostScriptName?: string;
  fontWeight?: number;
  fontSize?: number;
  letterSpacing?: number;
  lineHeightPx?: number;
  lineHeightPercent?: number;
  lineHeightUnit?: "PIXELS" | "FONT_SIZE_%" | "INTRINSIC_%";
  textCase?: "ORIGINAL" | "UPPER" | "LOWER" | "TITLE";
  textAlignHorizontal?: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED";
}

export interface FigmaNode {
  id: string;
  name: string;
  type: string;
  visible?: boolean;
  opacity?: number;
  characters?: string;
  style?: FigmaTypeStyle;
  /**
   * Per-character index into `styleOverrideTable`. 0 (or absent) means the
   * character uses the node's base `style`. This is how Figma represents a bold
   * word inside a regular sentence — there is no child node for it.
   */
  characterStyleOverrides?: number[];
  styleOverrideTable?: Record<string, FigmaTypeStyle>;
  fills?: FigmaPaint[];
  strokes?: FigmaPaint[];
  strokeWeight?: number;
  /**
   * Per-side widths, set when a designer gives a frame a border on some sides
   * only. When present it is authoritative and `strokeWeight` is not — Figma
   * leaves a scalar behind that is often a stale default, so mirroring that
   * scalar to four sides reports a full box at the wrong width.
   */
  individualStrokeWeights?: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  cornerRadius?: number;
  rectangleCornerRadii?: [number, number, number, number];
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number } | null;
  layoutMode?: "NONE" | "HORIZONTAL" | "VERTICAL";
  itemSpacing?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  clipsContent?: boolean;
  strokeAlign?: "INSIDE" | "OUTSIDE" | "CENTER";
  effects?: Array<{
    type: string;
    visible?: boolean;
    radius?: number;
    spread?: number;
    color?: { r: number; g: number; b: number; a?: number };
    offset?: { x: number; y: number };
  }>;
  children?: FigmaNode[];
}

export interface FigmaNodesResponse {
  name: string;
  nodes: Record<string, { document: FigmaNode } | undefined>;
}

/**
 * Typed failure for every Figma call, so the route can classify without
 * matching on message strings. The raw API returns a bare 403 for both "bad
 * token" and "no access to this file", which is why `hint` exists.
 */
export class FigmaApiError extends Error {
  constructor(
    readonly code:
      | "figma_unauthorized"
      | "figma_not_found"
      | "figma_rate_limited"
      | "figma_failed",
    message: string,
    readonly status: number,
    readonly hint?: string,
  ) {
    super(message);
    this.name = "FigmaApiError";
  }
}

function formatDuration(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)}s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  if (seconds < 172_800) return `${Math.round(seconds / 3600)} hours`;
  return `${Math.round(seconds / 86_400)} days`;
}

async function figmaFetch<T>(path: string, token: string, fileKey: string): Promise<T> {
  checkCooldown(token, fileKey);
  let res: Response;

  try {
    res = await fetch(`${API}${path}`, {
      headers: { "X-Figma-Token": token },
      cache: "no-store",
    });
  } catch {
    throw new FigmaApiError(
      "figma_failed",
      "Couldn't reach the Figma API.",
      502,
      "Check this machine's network access to api.figma.com.",
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new FigmaApiError(
      "figma_unauthorized",
      "Figma rejected the access token.",
      403,
      "Confirm the token hasn't expired and has file_content:read scope for this file's team.",
    );
  }
  if (res.status === 404) {
    throw new FigmaApiError(
      "figma_not_found",
      "Figma has no file at that key.",
      404,
      "The link may point to a file this token can't open.",
    );
  }
  if (res.status === 429) {
    // Figma answers with Retry-After and X-Figma-Rate-Limit-Type. Both matter:
    // the reset can be days away, and a `low` tier is the tell that the *file*
    // sits in a Starter/Free workspace — a plan problem, not a pacing problem,
    // and no amount of backoff will fix it.
    const retryAfter = Number(res.headers.get("retry-after")) || null;
    const limitType = res.headers.get("x-figma-rate-limit-type");
    const planTier = res.headers.get("x-figma-plan-tier");
    noteRateLimit(token, fileKey, retryAfter, limitType);

    throw new FigmaApiError(
      "figma_rate_limited",
      limitType === "low"
        ? "Figma is rate-limiting this file at its lowest tier."
        : "Figma is rate-limiting this token.",
      429,
      limitType === "low"
        ? `The file's own plan governs the limit, not your seat${planTier ? ` (token plan: ${planTier})` : ""}. A file in a Starter/Free workspace is capped at a handful of reads per month. Move the file into the paid team, or scan a duplicate that lives there.`
        : retryAfter
          ? `Figma says to retry in ${formatDuration(retryAfter)}. Cached frames still scan in the meantime.`
          : "Wait about a minute, then scan again.",
    );
  }
  if (!res.ok) {
    throw new FigmaApiError("figma_failed", `Figma returned ${res.status} ${res.statusText}.`, 502);
  }

  try {
    return (await res.json()) as T;
  } catch {
    throw new FigmaApiError("figma_failed", "Figma returned a malformed response.", 502);
  }
}

/**
 * Cheap probe for the file's current version string.
 *
 * `depth=1` returns the file's metadata without walking the document, which is
 * what makes it viable as a cache guard: one small request tells us whether the
 * much larger node payload is still valid. Short TTL because it is the thing
 * that detects change.
 *
 * If it fails we return null and fall back to age-based expiry rather than
 * failing the scan — a stale-but-usable spec beats no spec.
 */
export async function fetchFileVersion(fileKey: string, token: string): Promise<string | null> {
  try {
    const { value } = await cached<{ version?: string }>({
      parts: ["version", fileKey],
      ttlMs: VERSION_TTL_MS,
      token,
      fileKey,
      fetcher: () => figmaFetch<{ version?: string }>(`/files/${fileKey}?depth=1`, token, fileKey),
    });
    return value.version ?? null;
  } catch {
    // Never rethrow. This probe exists only to decide whether the cache is
    // still fresh; it is not the scan. Rethrowing a cooldown here meant a
    // throttled token failed at the very first call even when the node tree
    // and image were both cached — which is precisely the case the cache was
    // built for, and which the error message wrongly promised still worked.
    //
    // Returning null falls back to age-based expiry: a stale-but-usable spec
    // beats no spec, and the report labels where its data came from.
    return null;
  }
}

export async function fetchNodes(
  fileKey: string,
  nodeId: string,
  token: string,
  options: { version?: string | null; force?: boolean } = {},
): Promise<{ node: FigmaNode; stats: CacheStats }> {
  const { value: data, stats } = await cached<FigmaNodesResponse>({
    parts: ["nodes", fileKey, nodeId],
    token,
    fileKey,
    version: options.version ?? undefined,
    ttlMs: NODE_TTL_MS,
    force: options.force,
    fetcher: () =>
      figmaFetch<FigmaNodesResponse>(
        `/files/${fileKey}/nodes?ids=${encodeURIComponent(nodeId)}&geometry=paths`,
        token,
        fileKey,
      ),
  });
  const entry = data.nodes[nodeId];
  if (!entry?.document) {
    throw new FigmaApiError(
      "figma_not_found",
      `Node ${nodeId} isn't in this file.`,
      404,
      "It may have been deleted, or the link may have come from a different file.",
    );
  }
  return { node: entry.document, stats };
}

/**
 * Figma renders asynchronously and returns a short-lived S3 URL. We fetch the
 * bytes immediately and inline them, so the report stays valid after the URL
 * expires (roughly 30 days, but often much less in practice).
 */
export async function fetchNodeImage(
  fileKey: string,
  nodeId: string,
  token: string,
  scale = 2,
  options: { version?: string | null; force?: boolean } = {},
): Promise<{ dataUrl: string; width: number; height: number; stats: CacheStats }> {
  const cacheResult = await cached<{ dataUrl: string; width: number; height: number }>({
    parts: ["image", fileKey, nodeId, String(scale)],
    token,
    fileKey,
    version: options.version ?? undefined,
    ttlMs: IMAGE_TTL_MS,
    force: options.force,
    fetcher: () => renderNodeImage(fileKey, nodeId, token, scale),
  });

  return { ...cacheResult.value, stats: cacheResult.stats };
}

async function renderNodeImage(
  fileKey: string,
  nodeId: string,
  token: string,
  scale: number,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const data = await figmaFetch<{ images: Record<string, string | null>; err?: string }>(
    `/images/${fileKey}?ids=${encodeURIComponent(nodeId)}&format=png&scale=${scale}`,
    token,
    fileKey,
  );
  const url = data.images[nodeId];
  if (!url) {
    throw new FigmaApiError(
      "figma_failed",
      "Figma couldn't render that frame to an image.",
      502,
      "Very large frames sometimes time out. Try pointing at a child frame.",
    );
  }

  const img = await fetch(url, { cache: "no-store" });
  if (!img.ok) {
    throw new FigmaApiError("figma_failed", `Couldn't download the rendered frame (${img.status}).`, 502);
  }
  const buffer = Buffer.from(await img.arrayBuffer());

  return {
    dataUrl: `data:image/png;base64,${buffer.toString("base64")}`,
    ...readPngSize(buffer),
  };
}

/** PNG dimensions live at a fixed offset in the IHDR chunk. */
function readPngSize(buf: Buffer): { width: number; height: number } {
  if (buf.length < 24) return { width: 0, height: 0 };
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
