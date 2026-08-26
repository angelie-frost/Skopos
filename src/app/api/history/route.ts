import { NextResponse } from "next/server";
import { clearHistory, listRuns } from "@/lib/history/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const targetKey = new URL(request.url).searchParams.get("targetKey") ?? undefined;
  return NextResponse.json({ runs: await listRuns(targetKey) });
}

export async function DELETE() {
  await clearHistory();
  return NextResponse.json({ ok: true });
}
