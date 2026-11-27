/**
 * One-off: dump OP17-related buys, expenses, capital, refunds.
 * Usage: node scripts/_query-op17-cases.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";

async function main() {
  const ws = await prisma.workspace.findUnique({ where: { inviteCode: INVITE } });
  if (!ws) {
    console.log("NO WORKSPACE");
    return;
  }
  console.log("WS", ws.id, ws.name);
  const wid = ws.id;

  const expenses = await prisma.businessExpense.findMany({
    where: {
      workspaceId: wid,
      OR: [
        { expenseCode: { contains: "EXP006", mode: "insensitive" } },
        { itemName: { contains: "OP17", mode: "insensitive" } },
        { notes: { contains: "OP17", mode: "insensitive" } },
        { notes: { contains: "op17", mode: "insensitive" } },
        { itemName: { contains: "pre-order", mode: "insensitive" } },
        { notes: { contains: "refund", mode: "insensitive" } },
        { itemName: { contains: "refund", mode: "insensitive" } },
        { category: { contains: "Pre-order", mode: "insensitive" } },
      ],
    },
    orderBy: { date: "asc" },
  });
  console.log("\n=== EXPENSES (OP17 / pre-order / refund) ===");
  for (const e of expenses) {
    console.log(
      JSON.stringify({
        id: e.id,
        code: e.expenseCode,
        cat: e.category,
        item: e.itemName,
        date: e.date.toISOString().slice(0, 10),
        amount: Number(e.amount),
        notes: e.notes,
        reimb: e.reimbursement,
      }),
    );
  }

  const buys = await prisma.transaction.findMany({
    where: {
      workspaceId: wid,
      OR: [
        { displayId: "TXN003" },
        { notes: { contains: "OP17", mode: "insensitive" } },
        { notes: { contains: "op17", mode: "insensitive" } },
        { batchLabel: { contains: "OP17", mode: "insensitive" } },
        {
          lines: {
            some: {
              OR: [
                { cardName: { contains: "OP-17", mode: "insensitive" } },
                { cardName: { contains: "OP17", mode: "insensitive" } },
                { cardId: { contains: "OP17", mode: "insensitive" } },
                { series: { equals: "OP17", mode: "insensitive" } },
                { notes: { contains: "OP17", mode: "insensitive" } },
                { notes: { contains: "refund", mode: "insensitive" } },
              ],
            },
          },
        },
      ],
    },
    include: { lines: true },
    orderBy: { date: "asc" },
  });
  console.log("\n=== TRANSACTIONS (OP17-related / TXN003) ===");
  for (const t of buys) {
    console.log(
      JSON.stringify({
        id: t.id,
        displayId: t.displayId,
        type: t.transactionType,
        date: t.date.toISOString().slice(0, 10),
        batch: t.batchLabel,
        notes: t.notes,
        lines: t.lines.map((l) => ({
          name: l.cardName,
          cardId: l.cardId,
          series: l.series,
          qty: Number(l.quantity),
          price: Number(l.unitPrice),
          notes: l.notes,
          itemType: l.itemType,
        })),
      }),
    );
  }

  const sealedBuys = await prisma.transaction.findMany({
    where: {
      workspaceId: wid,
      transactionType: "buy",
      lines: {
        some: {
          OR: [
            { itemType: "sealed" },
            { cardName: { contains: "case", mode: "insensitive" } },
          ],
        },
      },
    },
    include: { lines: true },
    orderBy: { date: "asc" },
  });
  console.log("\n=== ALL SEALED/CASE BUYS ===");
  for (const t of sealedBuys) {
    const sealed = t.lines.filter(
      (l) => l.itemType === "sealed" || /case/i.test(l.cardName),
    );
    console.log(
      JSON.stringify({
        displayId: t.displayId,
        date: t.date.toISOString().slice(0, 10),
        notes: t.notes,
        batch: t.batchLabel,
        sealed: sealed.map((l) => ({
          name: l.cardName,
          series: l.series,
          qty: Number(l.quantity),
          unit: Number(l.unitPrice),
          notes: l.notes,
        })),
      }),
    );
  }

  const capital = await prisma.capitalContribution.findMany({
    where: {
      workspaceId: wid,
      OR: [
        { notes: { contains: "OP17", mode: "insensitive" } },
        { notes: { contains: "op17", mode: "insensitive" } },
        { notes: { contains: "case", mode: "insensitive" } },
      ],
    },
    orderBy: { date: "asc" },
  });
  console.log("\n=== CAPITAL (OP17 / case) ===");
  for (const c of capital) {
    console.log(
      JSON.stringify({
        id: c.id,
        date: c.date.toISOString().slice(0, 10),
        amount: Number(c.amount),
        contributor: c.contributor,
        notes: c.notes,
      }),
    );
  }

  const allNegExp = await prisma.businessExpense.findMany({
    where: { workspaceId: wid, amount: { lt: 0 } },
    orderBy: { date: "asc" },
  });
  console.log("\n=== NEGATIVE EXPENSES (any) ===");
  console.log(allNegExp.length ? allNegExp : "(none)");

  const refundTx = await prisma.transaction.findMany({
    where: {
      workspaceId: wid,
      OR: [
        { notes: { contains: "refund", mode: "insensitive" } },
        { lines: { some: { notes: { contains: "refund", mode: "insensitive" } } } },
      ],
    },
    include: { lines: true },
  });
  console.log("\n=== REFUND-NOTED TRANSACTIONS ===");
  for (const t of refundTx) {
    console.log(
      JSON.stringify({
        displayId: t.displayId,
        type: t.transactionType,
        date: t.date.toISOString().slice(0, 10),
        notes: t.notes,
        lines: t.lines.map((l) => ({
          name: l.cardName,
          qty: Number(l.quantity),
          price: Number(l.unitPrice),
          notes: l.notes,
        })),
      }),
    );
  }

  const inv = await prisma.inventoryItem.findMany({
    where: {
      workspaceId: wid,
      OR: [
        { cardId: { equals: "OP17", mode: "insensitive" } },
        { cardName: { contains: "OP-17", mode: "insensitive" } },
        { series: { equals: "OP17", mode: "insensitive" } },
      ],
      itemType: "sealed",
    },
  });
  console.log("\n=== SEALED OP17 INVENTORY ===");
  for (const i of inv) {
    console.log(
      JSON.stringify({
        id: i.id,
        name: i.cardName,
        qty: Number(i.quantity),
        purchasePrice: Number(i.purchasePrice),
        status: i.status,
      }),
    );
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
