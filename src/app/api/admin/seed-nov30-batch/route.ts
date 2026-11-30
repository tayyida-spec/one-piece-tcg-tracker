import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { revalidateWorkspaceDashboard, revalidateWorkspaceExpenses } from "@/lib/cache-revalidate";
import { runNov30SalesExpenseSeed, SEED_TAG } from "@/lib/seed-nov30-sales-expense";

export const runtime = "nodejs";
export const maxDuration = 120;

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

function authorize(request: Request) {
  const expected = process.env.BATCH_SEED_TOKEN?.trim();
  if (!expected) return false;
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1]?.trim() ?? "";
  return token.length > 0 && token === expected;
}

/** One-shot prod seed — remove after use. Protected by BATCH_SEED_TOKEN. */
export async function POST(request: Request) {
  if (!authorize(request)) return unauthorized();

  try {
    const report = await runNov30SalesExpenseSeed(prisma);
    const invite = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";
    const workspace =
      (await prisma.workspace.findUnique({ where: { inviteCode: invite } })) ??
      (await prisma.workspace.findFirst());
    if (workspace) {
      revalidateWorkspaceDashboard(workspace.id);
      revalidateWorkspaceExpenses(workspace.id);
    }
    return NextResponse.json({ ok: true, seedTag: SEED_TAG, report });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Seed failed";
    console.error("[seed-nov30-batch]", e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(request: Request) {
  if (!authorize(request)) return unauthorized();
  return NextResponse.json({
    ok: true,
    seedTag: SEED_TAG,
    hint: "POST with Authorization: Bearer $BATCH_SEED_TOKEN to run the seed",
  });
}
