/**
 * Seed 30 Nov 2026 sales + supplies expense (toploaders/Smartpac).
 * Prefer: node --env-file=.env scripts/seed-nov30-sales-expense.mjs
 * Prod one-shot also exposed via /api/admin/seed-nov30-batch (Bearer BATCH_SEED_TOKEN).
 *
 * OP17 singles → TXN003. Pending buyers tagged in notes.
 * Idempotent via seed-nov30-sales-expense notes tag.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const SEED_TAG = "seed-nov30-sales-expense";
const ENTRY_DATE = new Date(Date.UTC(2026, 10, 30));
const OP17 = { displayId: "TXN003", batchLabel: "OP17 Aug 2026", series: "OP17" };
const EXPECTED_SALES_TOTAL = 515;
const EXPENSE_AMOUNT = 87.31;

function round2(n) {
  return Math.round(n * 100) / 100;
}

function buildImportKey(displayId, date, transactionType, suffix = 1) {
  const datePart = date.toISOString().slice(0, 10);
  const base = `${displayId.trim()}|${datePart}|${transactionType.trim().toLowerCase()}`;
  return suffix <= 1 ? base : `${base}#${suffix}`;
}

function line(cardName, cardId, lineTotal, qty = 1, extra = {}) {
  return {
    cardName,
    cardId: cardId || cardName.replace(/\s+/g, "-").slice(0, 40),
    rarity: extra.rarity ?? "",
    variant: extra.variant ?? "",
    quantity: qty,
    unitPrice: Math.round((lineTotal / qty) * 100) / 100,
    lineTotal,
    notes: extra.notes ?? null,
  };
}

const SELLS = [
  {
    key: "wwdidek-hello",
    buyer: "wwdIdek / Hello",
    expectedTotal: 115,
    smartpacFee: null,
    pending: null,
    lines: [line("Gunko Event AA", "Gunko-Event-AA", 115, 1, { rarity: "AA" })],
  },
  {
    key: "rhyan-tan",
    buyer: "Rhyan Tan",
    expectedTotal: 213,
    smartpacFee: 3,
    pending: null,
    lines: [line("Gunko SP", "Gunko-SP", 210, 2, { rarity: "SP" })],
  },
  {
    key: "jan-lee",
    buyer: "Jan Lee",
    expectedTotal: 17,
    smartpacFee: 3,
    pending: null,
    lines: [line("Karoo Ldr", "Karoo-Ldr", 11, 1, { rarity: "L" }), line("Gold Don", "Gold-Don", 3)],
  },
  {
    key: "hazel-tan",
    buyer: "Hazel Tan",
    expectedTotal: 26,
    smartpacFee: 3,
    pending: null,
    lines: [
      line("Robin Ldr AA", "Robin-Ldr-AA", 11, 1, { rarity: "L AA" }),
      line("Iceberg AA", "Iceberg-AA", 5, 1, { rarity: "AA" }),
      line("Franky AA", "Franky-AA", 7, 1, { rarity: "AA" }),
    ],
  },
  {
    key: "oneil",
    buyer: "Oneil",
    expectedTotal: 21,
    smartpacFee: 3,
    pending: null,
    lines: [line("Nami SEC", "Nami-SEC", 7, 1, { rarity: "SEC" }), line("Bonnie AA", "Bonnie-AA", 11, 1, { rarity: "AA" })],
  },
  {
    key: "jing-kiat",
    buyer: "Jing Kiat",
    expectedTotal: 36,
    smartpacFee: 3,
    pending: null,
    lines: [
      line("Robin Ldr AA", "Robin-Ldr-AA", 19, 1, { rarity: "L AA" }),
      line("Karoo Ldr AA", "Karoo-Ldr-AA", 11, 1, { rarity: "L AA" }),
      line("Gold Don", "Gold-Don", 3),
    ],
  },
  {
    key: "ajiz-lapok",
    buyer: "Ajiz Lapok",
    expectedTotal: 9,
    smartpacFee: null,
    pending: "Pending Tuesday",
    lines: [line("Gloriosa AA", "Gloriosa-AA", 9, 1, { rarity: "AA" })],
  },
  {
    key: "jun-hao",
    buyer: "Jun Hao",
    expectedTotal: 13,
    smartpacFee: null,
    pending: "Pending Tuesday",
    lines: [line("Killingham TR", "Killingham-TR", 13, 1, { rarity: "TR" })],
  },
  {
    key: "bulai-en",
    buyer: "Bulai En",
    expectedTotal: 40,
    smartpacFee: 3,
    pending: "Pending payment",
    lines: [line("Robin AA", "Robin-AA", 15, 1, { rarity: "AA" }), line("Mr 0", "Mr-0", 11), line("Sommers", "Sommers", 11)],
  },
  {
    key: "andy-redfield",
    buyer: "Andy Redfield",
    expectedTotal: 25,
    smartpacFee: 3,
    pending: "Pending payment",
    lines: [
      line("Karoo AA", "Karoo-AA", 5, 1, { rarity: "AA" }),
      line("Kaku", "Kaku", 10, 2, { notes: "2× @ S$5" }),
      line("Kalifa", "Kalifa", 7),
    ],
  },
];

function sellTotal(group) {
  return round2(group.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0) + (group.smartpacFee ?? 0));
}

function sellNotes(group) {
  const extras = [];
  if (group.pending) extras.push(group.pending);
  return `${SEED_TAG} — ${group.buyer}${extras.length ? ` (${extras.join("; ")})` : ""}`;
}

function validate() {
  for (const group of SELLS) {
    for (const row of group.lines) {
      if (Math.abs(row.quantity * row.unitPrice - row.lineTotal) > 0.001) {
        throw new Error(`${group.key}: ${row.cardName} qty × unit ≠ line total`);
      }
    }
    const total = sellTotal(group);
    if (Math.abs(total - group.expectedTotal) > 0.001) {
      throw new Error(`${group.key}: computed S$${total.toFixed(2)} ≠ expected S$${group.expectedTotal}`);
    }
  }
  const grand = SELLS.reduce((s, g) => s + sellTotal(g), 0);
  if (Math.abs(grand - EXPECTED_SALES_TOTAL) > 0.001) {
    throw new Error(`Grand sales S$${grand.toFixed(2)} ≠ expected S$${EXPECTED_SALES_TOTAL}`);
  }
}

async function findOrCreateItem(tx, workspaceId, row) {
  const identity = {
    itemType: "card",
    cardId: row.cardId,
    series: OP17.series,
    rarity: row.rarity ?? "",
    variant: row.variant ?? "",
    language: "JP",
  };
  const existing = await tx.inventoryItem.findUnique({
    where: { workspaceId_itemType_cardId_series_rarity_variant_language: { workspaceId, ...identity } },
  });
  if (existing) return existing;
  return tx.inventoryItem.create({
    data: { workspaceId, ...identity, cardName: row.cardName, quantity: 0, status: "sold_out" },
  });
}

async function applyDelta(tx, itemId, delta) {
  const item = await tx.inventoryItem.findUniqueOrThrow({ where: { id: itemId } });
  const nextQty = Math.max(0, Number(item.quantity) + delta);
  return tx.inventoryItem.update({
    where: { id: itemId },
    data: { quantity: nextQty, status: nextQty <= 0 ? "sold_out" : "in_stock" },
  });
}

async function reversePriorSeed(tx, workspaceId) {
  const seeded = await tx.transaction.findMany({
    where: { workspaceId, notes: { contains: SEED_TAG } },
    include: { lines: true },
  });
  if (seeded.length) {
    console.log(`Reversing ${seeded.length} prior seeded sell(s)...`);
    for (const txn of seeded) {
      for (const lineRow of txn.lines) {
        if (!lineRow.inventoryItemId) continue;
        await applyDelta(tx, lineRow.inventoryItemId, Number(lineRow.quantity));
      }
    }
    await tx.transaction.deleteMany({ where: { id: { in: seeded.map((t) => t.id) } } });
  }
  const deletedExp = await tx.businessExpense.deleteMany({
    where: { workspaceId, notes: { contains: SEED_TAG } },
  });
  if (deletedExp.count) console.log(`Removed ${deletedExp.count} prior seeded expense(s)...`);
}

async function nextExpenseCode(tx, workspaceId) {
  const rows = await tx.businessExpense.findMany({
    where: { workspaceId, expenseCode: { startsWith: "EXP" } },
    select: { expenseCode: true },
  });
  let max = 0;
  for (const row of rows) {
    const m = /EXP(\d+)/i.exec(row.expenseCode ?? "");
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `EXP${String(max + 1).padStart(3, "0")}`;
}

async function capitalSnapshot(workspaceId) {
  const expAgg = await prisma.businessExpense.aggregate({
    where: { workspaceId },
    _sum: { amount: true },
    _count: true,
  });
  const expensesTotal = Number(expAgg._sum.amount ?? 0);
  const capAgg = await prisma.capitalContribution.aggregate({
    where: { workspaceId },
    _sum: { amount: true },
    _count: true,
  });
  const pumpedIn =
    capAgg._count === 0
      ? Number(process.env.WORKSPACE_TOTAL_CAPITAL_SGD || 5000)
      : Number(capAgg._sum.amount ?? 0);
  const lines = await prisma.transactionLine.findMany({
    where: { transaction: { workspaceId } },
    select: { quantity: true, unitPrice: true, transaction: { select: { transactionType: true } } },
  });
  let buySpend = 0;
  let sellRevenue = 0;
  for (const l of lines) {
    const amt = Number(l.quantity) * Number(l.unitPrice);
    const t = (l.transaction.transactionType || "").toLowerCase();
    if (t === "buy") buySpend += amt;
    else if (t === "sell") sellRevenue += amt;
  }
  const remainingCapital = round2(pumpedIn - expensesTotal - buySpend + sellRevenue);
  return {
    pumpedIn: round2(pumpedIn),
    expensesTotal: round2(expensesTotal),
    totalBuySpend: round2(buySpend),
    totalSellRevenue: round2(sellRevenue),
    remainingCapital,
    formula: `${round2(pumpedIn)} − ${round2(expensesTotal)} − ${round2(buySpend)} + ${round2(sellRevenue)} = ${remainingCapital}`,
  };
}

async function main() {
  validate();
  const invite = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";
  const workspace =
    (await prisma.workspace.findUnique({ where: { inviteCode: invite } })) ??
    (await prisma.workspace.findFirst());
  if (!workspace) throw new Error("No workspace found");

  const before = await capitalSnapshot(workspace.id);
  console.log("Capital before:", JSON.stringify(before));

  const report = { sells: [], expense: null };

  await prisma.$transaction(
    async (tx) => {
      await reversePriorSeed(tx, workspace.id);

      let sellSuffix = 1;
      const existingKeys = await tx.transaction.findMany({
        where: {
          workspaceId: workspace.id,
          displayId: OP17.displayId,
          date: ENTRY_DATE,
          transactionType: "sell",
        },
        select: { importKey: true },
      });
      for (const row of existingKeys) {
        const m = row.importKey.match(/#(\d+)$/);
        const n = m ? Number(m[1]) : 1;
        if (n >= sellSuffix) sellSuffix = n + 1;
      }

      for (const group of SELLS) {
        const importKey = buildImportKey(OP17.displayId, ENTRY_DATE, "sell", sellSuffix++);
        const sellTxn = await tx.transaction.create({
          data: {
            workspaceId: workspace.id,
            displayId: OP17.displayId,
            importKey,
            batchLabel: OP17.batchLabel,
            transactionType: "sell",
            date: ENTRY_DATE,
            currency: "SGD",
            smartpacFee: group.smartpacFee,
            notes: sellNotes(group),
          },
        });
        for (const row of group.lines) {
          const item = await findOrCreateItem(tx, workspace.id, row);
          await applyDelta(tx, item.id, -row.quantity);
          await tx.transactionLine.create({
            data: {
              transactionId: sellTxn.id,
              inventoryItemId: item.id,
              itemType: "card",
              cardName: row.cardName,
              cardId: row.cardId,
              series: OP17.series,
              rarity: row.rarity ?? "",
              variant: row.variant ?? "",
              quantity: row.quantity,
              unitPrice: row.unitPrice,
              smartpacFee: group.smartpacFee,
              notes: row.notes,
            },
          });
        }
        const total = sellTotal(group);
        report.sells.push({
          key: group.key,
          buyer: group.buyer,
          displayId: OP17.displayId,
          transactionId: sellTxn.id,
          importKey,
          total,
          smartpacFee: group.smartpacFee,
          pending: group.pending,
        });
        console.log(
          `Sell ${OP17.displayId} ${group.key}: S$${total.toFixed(2)}` +
            (group.pending ? ` [${group.pending}]` : "") +
            (group.smartpacFee ? ` (mailer S$${group.smartpacFee})` : ""),
        );
      }

      const expenseCode = await nextExpenseCode(tx, workspace.id);
      const expense = await tx.businessExpense.create({
        data: {
          workspaceId: workspace.id,
          expenseCode,
          category: "Card Supplies",
          itemName: "200 Toploaders + 600 Smartpac mailers",
          vendor: null,
          date: ENTRY_DATE,
          amount: EXPENSE_AMOUNT,
          paymentMethod: null,
          recurring: false,
          frequency: null,
          owner: null,
          reimbursement: "Yes",
          notes: `${SEED_TAG} — supplies / packaging restock S$${EXPENSE_AMOUNT.toFixed(2)}`,
        },
      });
      report.expense = {
        id: expense.id,
        expenseCode,
        amount: Number(expense.amount),
        itemName: expense.itemName,
      };
      console.log(`Expense ${expenseCode}: S$${EXPENSE_AMOUNT.toFixed(2)} (${expense.itemName})`);
    },
    { maxWait: 30000, timeout: 180000 },
  );

  const after = await capitalSnapshot(workspace.id);
  const salesGrand = report.sells.reduce((s, x) => s + x.total, 0);
  const pendingTotal = report.sells.filter((s) => s.pending).reduce((s, x) => s + x.total, 0);
  console.log("\n=== REPORT ===");
  console.log(JSON.stringify({
    date: ENTRY_DATE.toISOString().slice(0, 10),
    displayId: OP17.displayId,
    sells: report.sells,
    expense: report.expense,
    salesGrandTotal: round2(salesGrand),
    pendingTotal: round2(pendingTotal),
    capitalBefore: before,
    capitalAfter: after,
    capitalDelta: round2(after.remainingCapital - before.remainingCapital),
  }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
