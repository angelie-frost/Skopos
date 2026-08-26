/**
 * Figma hands out at least four URL shapes depending on the year and the
 * surface (`/file/`, `/design/`, `/proto/`, `/board/`), and the node id in the
 * query string uses a hyphen while the REST API expects a colon. Both traps get
 * handled once, here.
 */

export interface FigmaTarget {
  fileKey: string;
  /** Colon form, e.g. `123:456` — what the REST API wants. */
  nodeId: string;
  /** Hyphen form, e.g. `123-456` — what the URL used. */
  nodeIdUrl: string;
  title: string | null;
}

export class FigmaUrlError extends Error {}

export function parseFigmaUrl(input: string): FigmaTarget {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new FigmaUrlError("That doesn't look like a URL. Paste the full link from Figma's Share dialog.");
  }

  if (!/(^|\.)figma\.com$/.test(url.hostname)) {
    throw new FigmaUrlError(`Expected a figma.com link, got ${url.hostname}.`);
  }

  const segments = url.pathname.split("/").filter(Boolean);
  const kindIndex = segments.findIndex((s) =>
    ["file", "design", "proto", "board", "slides"].includes(s),
  );
  if (kindIndex === -1 || !segments[kindIndex + 1]) {
    throw new FigmaUrlError("No file key in that link. Use Share → Copy link on the frame you want to check.");
  }

  const fileKey = segments[kindIndex + 1];
  const title = segments[kindIndex + 2] ? decodeURIComponent(segments[kindIndex + 2]) : null;

  const rawNode = url.searchParams.get("node-id");
  if (!rawNode) {
    throw new FigmaUrlError(
      "That link points at the whole file. Select a frame in Figma, then copy the link so it carries a node-id.",
    );
  }

  const nodeIdUrl = rawNode.replace(/:/g, "-");
  const nodeId = rawNode.replace(/-/g, ":");

  return { fileKey, nodeId, nodeIdUrl, title };
}

export function figmaNodeDeepLink(fileKey: string, nodeId: string): string {
  return `https://www.figma.com/design/${fileKey}?node-id=${nodeId.replace(/:/g, "-")}`;
}
