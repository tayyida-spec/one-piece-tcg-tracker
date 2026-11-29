/**
 * Record Boa grading business expense (S$300.30).
 * Chat (Sep 5): Ben reimbursed himself for Boa Grading — S$300.3
 *
 * Mirrors Apr 24 Oxley grading row field pattern:
 *   category Miscellaneous, owner Ben, reimbursement Yes, expenseCode null
 *
 * Idempotent: skips if a matching Boa grading / 300.3 expense already exists.
 * Usage: node scripts/seed-boa-grading-expense.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";

const AMOUNT = 300.3;
const DATE = "2026-09-05";
const ITEM_NAME = "Boa grading";
const NOTES =
  "Boa Hancock grading (PSA / grading fees). Ben reimbursed himself from business funds.";

async function main() {
  const workspace = await prisma.workspace.findUnique({ where: { inviteCode: INVITE } });
  if (!workspace) {
    console.error(`Workspace "${INVITE}" not found.`);
    process.exit(1);
  }

  const existing = await prisma.businessExpense.findMany({
    where: {
      workspaceId: workspace.id,
      amount: AMOUNT,
      OR: [
        { itemName: { contains: "Boa", mode: "insensitive" } },
        { notes: { contains: "Boa", mode: "insensitive" } },
        { vendor: { contains: "Boa", mode: "insensitive" } },
      ],
    },
  });

  if (existing.length > 0) {
    for (const row of existing) {
      console.log(
        `Already exists — skipped: id=${row.id} amount=S$${Number(row.amount).toFixed(2)} date=${row.date.toISOString().slice(0, 10)} item="${row.itemName}" owner=${row.owner} reimbursement=${row.reimbursement}`,
      );
    }
    return;
  }

  const created = await prisma.businessExpense.create({
    data: {
      workspaceId: workspace.id,
      expenseCode: null,
      category: "Miscellaneous",
      itemName: ITEM_NAME,
      vendor: "PSA",
      date: new Date(DATE),
      amount: AMOUNT,
      paymentMethod: null,
      recurring: false,
      frequency: null,
      owner: "Ben",
      reimbursement: "Yes",
      notes: NOTES,
    },
  });

  console.log("Created BusinessExpense:");
  console.log(
    JSON.stringify(
      {
        id: created.id,
        expenseCode: created.expenseCode,
        category: created.category,
        itemName: created.itemName,
        vendor: created.vendor,
        date: created.date.toISOString().slice(0, 10),
        amount: Number(created.amount),
        paymentMethod: created.paymentMethod,
        owner: created.owner,
        reimbursement: created.reimbursement,
        notes: created.notes,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
