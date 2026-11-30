/**
 * Seed 30 Nov 2026 sales + supplies expense batch.
 * Idempotent via SEED_TAG notes / expense notes.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";

export const SEED_TAG = "seed-nov30-sales-expense";
export const ENTRY_DATE = new Date(Date.UTC(2026, 10, 30)); // 2026-11-30
export const OP17 = { displayId: "TXN003", batchLabel: "OP17 Aug 2026", series: "OP17" };
export const EXPECTED_SALES_TOTAL = 515;
export const EXPENSE_AMOUNT = 87.31;

type Db = Prisma.TransactionClient | PrismaClient;

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function buildImportKey(displayId: string, date: Date, transactionType: string, suffix = 1) {
  const datePart = date.toISOString().slice(0, 10);
  const base = `${displayId.trim()}|${datePart}|${transactionType.trim().toLowerCase()}`;
  return suffix <= 1 ? base : `${base}#${suffix}`;
}

type LineSpec = {
  cardName: string;
  cardId: string;
  rarity: string;
  variant: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  notes: string | null;
};

function line(cardName: string, cardId: string, lineTotal: number, qty = 1, extra: Partial<LineSpec> = {}): LineSpec {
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

export type SellGroup = {
  key: string;
  buyer: string;
  expectedTotal: number;
  smartpacFee: number | null;
  pending: "Pending Tuesday" | "Pending payment" | null;
  lines: LineSpec[];
};

export const SELLS: SellGroup[] = [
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
    lines: [
      line("Karoo Ldr", "Karoo-Ldr", 11, 1, { rarity: "L" }),
      line("Gold Don", "Gold-Don", 3),
    ],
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
    lines: [
      line("Nami SEC", "Nami-SEC", 7, 1, { rarity: "SEC" }),
      line("Bonnie AA", "Bonnie-AA", 11, 1, { rarity: "AA" }),
    ],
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
    lines: [
      line("Robin AA", "Robin-AA", 15, 1, { rarity: "AA" }),
      line("Mr 0", "Mr-0", 11),
      line("Sommers", "Sommers", 11),
    ],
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

function sellTotal(group: SellGroup) {
  const lines = group.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  return round2(lines + (group.smartpacFee ?? 0));
}

function sellNotes(group: SellGroup) {
  const extras: string[] = [];
  if (group.pending) extras.push(group.pending);
  return `${SEED_TAG} — ${group.buyer}${extras.length ? ` (${extras.join("; ")})` : ""}`;
}

export function validateSeedBatch() {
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

async function findOrCreateItem(tx: Db, workspaceId: string, row: LineSpec) {
  const identity = {
    itemType: "card",
    cardId: row.cardId,
    series: OP17.series,
    rarity: row.rarity ?? "",
    variant: row.variant ?? "",
    language: "JP",
  };
  const existing = await tx.inventoryItem.findUnique({
    where: {
      workspaceId_itemType_cardId_series_rarity_variant_language: { workspaceId, ...identity },
    },
  });
  if (existing) return existing;
  return tx.inventoryItem.create({
    data: {
      workspaceId,
      ...identity,
      cardName: row.cardName,
      quantity: 0,
      status: "sold_out",
    },
  });
}

async function applyDelta(tx: Db, itemId: string, delta: number) {
  const item = await tx.inventoryItem.findUniqueOrThrow({ where: { id: itemId } });
  const nextQty = Math.max(0, Number(item.quantity) + delta);
  return tx.inventoryItem.update({
    where: { id: itemId },
    data: { quantity: nextQty, status: nextQty <= 0 ? "sold_out" : "in_stock" },
  });
}

async function reversePriorSeed(tx: Db, workspaceId: string) {
  const seeded = await tx.transaction.findMany({
    where: { workspaceId, notes: { contains: SEED_TAG } },
    include: { lines: true },
  });
  if (seeded.length) {
    for (const txn of seeded) {
      for (const lineRow of txn.lines) {
        if (!lineRow.inventoryItemId) continue;
        await applyDelta(tx, lineRow.inventoryItemId, Number(lineRow.quantity));
      }
    }
    await tx.transaction.deleteMany({ where: { id: { in: seeded.map((t) => t.id) } } });
  }

  await tx.businessExpense.deleteMany({
    where: { workspaceId, notes: { contains: SEED_TAG } },
  });
}

async function nextExpenseCode(tx: Db, workspaceId: string) {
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

async function capitalSnapshot(tx: Db, workspaceId: string) {
  const expAgg = await tx.businessExpense.aggregate({
    where: { workspaceId },
    _sum: { amount: true },
    _count: true,
  });
  const expensesTotal = Number(expAgg._sum.amount ?? 0);

  const capAgg = await tx.capitalContribution.aggregate({
    where: { workspaceId },
    _sum: { amount: true },
    _count: true,
  });
  const pumpedIn =
    capAgg._count === 0
      ? Number(process.env.WORKSPACE_TOTAL_CAPITAL_SGD || 5000)
      : Number(capAgg._sum.amount ?? 0);

  const lines = await tx.transactionLine.findMany({
    where: { transaction: { workspaceId } },
    select: {
      quantity: true,
      unitPrice: true,
      transaction: { select: { transactionType: true, smartpacFee: true } },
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

  // Dashboard remaining capital excludes smartpac fees (line totals only).
  const remainingCapital = round2(pumpedIn - expensesTotal - buySpend + sellRevenue);

  return {
    pumpedIn: round2(pumpedIn),
    expensesTotal: round2(expensesTotal),
    expenseCount: expAgg._count,
    totalBuySpend: round2(buySpend),
    totalSellRevenue: round2(sellRevenue),
    remainingCapital,
    formula: `${round2(pumpedIn)} − ${round2(expensesTotal)} − ${round2(buySpend)} + ${round2(sellRevenue)} = ${remainingCapital}`,
  };
}

export type SeedReport = {
  date: string;
  displayId: string;
  sells: Array<{
    key: string;
    buyer: string;
    displayId: string;
    transactionId: string;
    importKey: string;
    total: number;
    cardTotal: number;
    smartpacFee: number | null;
    pending: string | null;
    lineCount: number;
  }>;
  expense: {
    id: string;
    expenseCode: string;
    amount: number;
    itemName: string;
  };
  salesGrandTotal: number;
  salesCardTotal: number;
  pendingTotal: number;
  capitalBefore: Awaited<ReturnType<typeof capitalSnapshot>>;
  capitalAfter: Awaited<ReturnType<typeof capitalSnapshot>>;
  capitalDelta: number;
};

export async function runNov30SalesExpenseSeed(
  client: PrismaClient = defaultPrisma,
): Promise<SeedReport> {
  validateSeedBatch();

  const invite = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";
  const workspace =
    (await client.workspace.findUnique({ where: { inviteCode: invite } })) ??
    (await client.workspace.findFirst());
  if (!workspace) throw new Error("No workspace found");

  const capitalBefore = await capitalSnapshot(client, workspace.id);

  const report = await client.$transaction(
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

      const sells: SeedReport["sells"] = [];
      let salesGrandTotal = 0;
      let salesCardTotal = 0;
      let pendingTotal = 0;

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
        const cardTotal = round2(group.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0));
        salesGrandTotal = round2(salesGrandTotal + total);
        salesCardTotal = round2(salesCardTotal + cardTotal);
        if (group.pending) pendingTotal = round2(pendingTotal + total);

        sells.push({
          key: group.key,
          buyer: group.buyer,
          displayId: OP17.displayId,
          transactionId: sellTxn.id,
          importKey,
          total,
          cardTotal,
          smartpacFee: group.smartpacFee,
          pending: group.pending,
          lineCount: group.lines.length,
        });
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

      return {
        date: ENTRY_DATE.toISOString().slice(0, 10),
        displayId: OP17.displayId,
        sells,
        expense: {
          id: expense.id,
          expenseCode: expense.expenseCode ?? expenseCode,
          amount: Number(expense.amount),
          itemName: expense.itemName,
        },
        salesGrandTotal,
        salesCardTotal,
        pendingTotal,
      };
    },
    { maxWait: 30000, timeout: 180000 },
  );

  const capitalAfter = await capitalSnapshot(client, workspace.id);

  return {
    ...report,
    capitalBefore,
    capitalAfter,
    capitalDelta: round2(capitalAfter.remainingCapital - capitalBefore.remainingCapital),
  };
}
