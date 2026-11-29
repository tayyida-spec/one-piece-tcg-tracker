/**
 * Query Boa/grading expenses + remaining-capital aggregates.
 * Usage: node --env-file=.env scripts/_query-grading-expenses.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";

function round2(n) {
  return Math.round(n * 100) / 100;
}

async function main() {
  const ws = await prisma.workspace.findUnique({ where: { inviteCode: INVITE } });
  if (!ws) {
    console.log("NO WORKSPACE");
    return;
  }
  const wid = ws.id;
  console.log("WS", wid, ws.name);

  const grading = await prisma.businessExpense.findMany({
    where: {
      workspaceId: wid,
      OR: [
        { itemName: { contains: "Boa", mode: "insensitive" } },
        { itemName: { contains: "grading", mode: "insensitive" } },
        { notes: { contains: "Boa", mode: "insensitive" } },
        { notes: { contains: "grading", mode: "insensitive" } },
        { vendor: { contains: "PSA", mode: "insensitive" } },
        { vendor: { contains: "Oxley", mode: "insensitive" } },
      ],
    },
    orderBy: { date: "asc" },
  });

  console.log("\n=== GRADING / BOA / PSA EXPENSES ===");
  for (const e of grading) {
    console.log(
      JSON.stringify({
        id: e.id,
        code: e.expenseCode,
        category: e.category,
        itemName: e.itemName,
        vendor: e.vendor,
        date: e.date.toISOString().slice(0, 10),
        amount: Number(e.amount),
        owner: e.owner,
        reimbursement: e.reimbursement,
        notes: e.notes,
      }),
    );
  }

  const boaExact = await prisma.businessExpense.findMany({
    where: {
      workspaceId: wid,
      amount: 300.3,
      OR: [
        { itemName: { contains: "Boa", mode: "insensitive" } },
        { notes: { contains: "Boa", mode: "insensitive" } },
        { vendor: { contains: "Boa", mode: "insensitive" } },
      ],
    },
  });
  console.log("\n=== BOA ~300.3 MATCHES ===", boaExact.length);
  for (const e of boaExact) {
    console.log(JSON.stringify({ id: e.id, itemName: e.itemName, amount: Number(e.amount), date: e.date.toISOString().slice(0, 10) }));
  }

  const expAgg = await prisma.businessExpense.aggregate({
    where: { workspaceId: wid },
    _sum: { amount: true },
    _count: true,
  });
  const expensesTotal = Number(expAgg._sum.amount ?? 0);

  const capAgg = await prisma.capitalContribution.aggregate({
    where: { workspaceId: wid },
    _sum: { amount: true },
    _count: true,
  });
  const pumpedIn =
    capAgg._count === 0
      ? Number(process.env.WORKSPACE_TOTAL_CAPITAL_SGD || 5000)
      : Number(capAgg._sum.amount ?? 0);

  const lines = await prisma.transactionLine.findMany({
    where: { transaction: { workspaceId: wid } },
    select: {
      quantity: true,
      unitPrice: true,
      transaction: { select: { transactionType: true } },
    },
  });

  let buySpend = 0;
  let sellRevenue = 0;
  for (const l of lines) {
    const amt = Number(l.quantity) * Number(l.unitPrice);
    const t = (l.transaction.transactionType || "").toLowerCase();
    if (t === "buy") buySpend += amt;
    else if (t === "sell") sellRevenue += amt;
  }

  const remaining = round2(pumpedIn - expensesTotal - buySpend + sellRevenue);

  console.log("\n=== REMAINING CAPITAL ===");
  console.log(
    JSON.stringify(
      {
        pumpedIn: round2(pumpedIn),
        capitalContributionCount: capAgg._count,
        expensesTotal: round2(expensesTotal),
        expenseCount: expAgg._count,
        totalBuySpend: round2(buySpend),
        totalSellRevenue: round2(sellRevenue),
        remainingCapital: remaining,
        formula: `${round2(pumpedIn)} − ${round2(expensesTotal)} − ${round2(buySpend)} + ${round2(sellRevenue)} = ${remaining}`,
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
