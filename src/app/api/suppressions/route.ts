import { NextResponse } from "next/server";
import {
  addSuppression,
  readSuppressions,
  removeSuppression,
  type SuppressionInput,
} from "@/lib/suppressions/store";
import { BREAKPOINTS } from "@/lib/types";

// Touches the filesystem, so it cannot run on the Edge runtime.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ suppressions: await readSuppressions() });
}

export async function POST(request: Request) {
  let body: Partial<SuppressionInput>;
  try {
    body = (await request.json()) as Partial<SuppressionInput>;
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }

  // The reason is mandatory, and enforced here rather than only in the UI. A
  // suppression without a stated rationale is indistinguishable from a bug
  // someone hid, and six months later nobody can tell which it was.
  const reason = body.reason?.trim();
  if (!reason || reason.length < 4) {
    return NextResponse.json(
      { error: "A reason is required — it's what makes this reviewable later." },
      { status: 400 },
    );
  }
  if (!body.figmaNodeId || !body.property) {
    return NextResponse.json(
      { error: "figmaNodeId and property identify the check being accepted." },
      { status: 400 },
    );
  }
  if (body.breakpoint && body.breakpoint !== "all" && !(body.breakpoint in BREAKPOINTS)) {
    return NextResponse.json({ error: `Unknown breakpoint "${body.breakpoint}".` }, { status: 400 });
  }

  try {
    const created = await addSuppression({
      figmaNodeId: body.figmaNodeId,
      property: body.property,
      layerName: body.layerName ?? "",
      acceptedExpected: body.acceptedExpected ?? "",
      acceptedFound: body.acceptedFound ?? "",
      reason,
      author: body.author?.trim() || "unattributed",
      expiresAt: body.expiresAt ?? null,
      breakpoint: body.breakpoint ?? "all",
    });
    return NextResponse.json({ suppression: created });
  } catch (error) {
    return NextResponse.json(
      {
        error: "Couldn't write .skopos/suppressions.json.",
        hint: error instanceof Error ? error.message.split("\n")[0] : undefined,
      },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "An id is required." }, { status: 400 });

  const removed = await removeSuppression(id);
  if (!removed) return NextResponse.json({ error: "No suppression with that id." }, { status: 404 });

  return NextResponse.json({ ok: true });
}
