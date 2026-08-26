import { NextResponse } from "next/server";
import { clearCooldown } from "@/lib/figma/cache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Manual cooldown reset.
 *
 * The local cooldown is a guess about what Figma will do next, and a guess can
 * be wrong — a limit may have cleared upstream, or the hold may have been set
 * against a token the user has since replaced. Without a way to clear it the
 * only recourse was restarting the dev server, which is not something a
 * designer should need to know.
 */
export async function POST() {
  clearCooldown();
  return NextResponse.json({ ok: true });
}
