/**
 * Mark EXP006 OP17 cases pre-order as fully refunded.
 *
 * Conventions (no negative-expense pattern exists; API amount min is 0):
 * - Keep the expense row for audit trail
 * - Set amount to 0 so P&L no longer counts the spend
 * - Document original amount + refund in notes (same notes-based style as sell-line refunds)
 *
 * Idempotent. Usage: node scripts/refund-exp006-op17-preorder.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";

const EXPENSE_CODE = "EXP006";
const ORIGINAL_AMOUNT = 1080;
const REFUND_NOTES =
  "OP17 cases pre-order S$1,080 (6 cases) — REFUNDED in full. Original expense removed from books.";

async function main() {
  const workspace = await prisma.workspace.findUnique({ where: { inviteCode: INVITE } });
  if (!workspace) {
    console.error(`Workspace "${INVITE}" not found.`);
    process.exit(1);
  }

  const rows = await prisma.businessExpense.findMany({
    where: {
      workspaceId: workspace.id,
      expenseCode: EXPENSE_CODE,
      itemName: { contains: "OP17", mode: "insensitive" },
    },
  });

  if (rows.length === 0) {
    console.log("No EXP006 OP17 expense found — nothing to do.");
    return;
  }

  for (const row of rows) {
    const amount = Number(row.amount);
    const alreadyRefunded =
      amount === 0 && /REFUNDED/i.test(row.notes ?? "");

    if (alreadyRefunded) {
      console.log(`EXP006 ${row.id} already marked refunded (amount S$0) — skipped.`);
      continue;
    }

    const updated = await prisma.businessExpense.update({
      where: { id: row.id },
      data: {
        amount: 0,
        reimbursement: "No",
        notes: REFUND_NOTES,
      },
    });

    console.log(
      `Updated EXP006 ${updated.id}: amount S$${amount.toFixed(2)} → S$0.00 (was S$${ORIGINAL_AMOUNT.toFixed(2)} pre-order; now refunded).`,
    );
    console.log(`  notes: ${updated.notes}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
