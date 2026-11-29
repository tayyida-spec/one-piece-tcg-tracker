/**
 * Move OP17 Luffy SP sell from TXN003 @ S$888 → BC013 @ S$880.
 *
 * Dashboard groups by displayId prefix (BC vs TXN). User wants this sale under
 * BC — by transaction (purchase 0 / sales 880), with no double-count under TXN003.
 *
 * Idempotent:
 * - Reassigns the existing TXN003 Luffy SP sell txn when present
 * - Creates BC013 sell if missing and no TXN003 row to move
 * - Removes any leftover TXN003 Luffy SP duplicate after BC013 exists
 *
 * Usage: node --env-file=.env scripts/migrate-luffy-sp-to-bc013.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";

const BC_ID = "BC013";
const OLD_DISPLAY_ID = "TXN003";
const OLD_PRICE = 888;
const NEW_PRICE = 880;
const CARD_NAME = "Luffy SP";
const CARD_ID = "Luffy-SP";
const SERIES = "OP17";
const RARITY = "SP";
const ENTRY_DATE = new Date(Date.UTC(2026, 10, 27)); // 2026-11-27
const SEED_TAG = "seed-nov-entries";
const MIGRATE_TAG = "migrate-luffy-sp-to-bc013";

function round2(n) {
  return Math.round(n * 100) / 100;
}

function buildImportKey(displayId, date, transactionType, suffix = 1) {
  const datePart = date.toISOString().slice(0, 10);
  const base = `${displayId.trim()}|${datePart}|${transactionType.trim().toLowerCase()}`;
  return suffix <= 1 ? base : `${base}#${suffix}`;
}

async function findLuffySpSells(tx, workspaceId) {
  return tx.transactionLine.findMany({
    where: {
      transaction: { workspaceId },
      OR: [
        { cardName: { equals: CARD_NAME, mode: "insensitive" } },
        { cardId: { equals: CARD_ID, mode: "insensitive" } },
      ],
      series: { equals: SERIES, mode: "insensitive" },
    },
    include: {
      transaction: true,
    },
  });
}

async function remainingCapitalSnapshot(workspaceId) {
  const expAgg = await prisma.businessExpense.aggregate({
    where: { workspaceId },
    _sum: { amount: true },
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
    select: {
      quantity: true,
      unitPrice: true,
      transaction: { select: { transactionType: true, displayId: true } },
    },
  });

  let buySpend = 0;
  let sellRevenue = 0;
  let bcSell = 0;
  let bc013Sell = 0;
  let txn003Luffy = 0;

  for (const l of lines) {
    const amt = Number(l.quantity) * Number(l.unitPrice);
    const t = (l.transaction.transactionType || "").toLowerCase();
    if (t === "buy") buySpend += amt;
    else if (t === "sell") {
      sellRevenue += amt;
      if (l.transaction.displayId.toUpperCase().startsWith("BC")) bcSell += amt;
      if (l.transaction.displayId.toUpperCase() === BC_ID) bc013Sell += amt;
    }
  }

  return {
    pumpedIn: round2(pumpedIn),
    expensesTotal: round2(expensesTotal),
    totalBuySpend: round2(buySpend),
    totalSellRevenue: round2(sellRevenue),
    bcSellRevenue: round2(bcSell),
    bc013SellRevenue: round2(bc013Sell),
    remainingCapital: round2(pumpedIn - expensesTotal - buySpend + sellRevenue),
  };
}

async function ensureInventoryItem(tx, workspaceId) {
  const identity = {
    itemType: "card",
    cardId: CARD_ID,
    series: SERIES,
    rarity: RARITY,
    variant: "",
    language: "JP",
  };
  const existing = await tx.inventoryItem.findUnique({
    where: {
      workspaceId_itemType_cardId_series_rarity_variant_language: {
        workspaceId,
        ...identity,
      },
    },
  });
  if (existing) return existing;
  return tx.inventoryItem.create({
    data: {
      workspaceId,
      ...identity,
      cardName: CARD_NAME,
      quantity: 0,
      status: "sold_out",
      notes: `${MIGRATE_TAG} — inventory stub for sell-only BC013`,
    },
  });
}

async function main() {
  const workspace = await prisma.workspace.findUnique({ where: { inviteCode: INVITE } });
  if (!workspace) {
    console.error(`Workspace "${INVITE}" not found.`);
    process.exit(1);
  }

  const before = await remainingCapitalSnapshot(workspace.id);
  console.log("=== BEFORE ===");
  console.log(JSON.stringify(before, null, 2));

  const result = await prisma.$transaction(async (tx) => {
    const rows = await findLuffySpSells(tx, workspace.id);
    const sellRows = rows.filter(
      (r) => (r.transaction.transactionType || "").toLowerCase() === "sell",
    );

    const bc013 = sellRows.filter((r) => r.transaction.displayId.toUpperCase() === BC_ID);
    const txn003Luffy = sellRows.filter(
      (r) =>
        r.transaction.displayId.toUpperCase() === OLD_DISPLAY_ID &&
        (Math.abs(Number(r.unitPrice) - OLD_PRICE) < 0.01 ||
          Math.abs(Number(r.unitPrice) - NEW_PRICE) < 0.01 ||
          (r.transaction.notes || "").includes("Luffy SP")),
    );

    console.log(
      `\nFound ${sellRows.length} Luffy SP sell line(s): BC013=${bc013.length}, TXN003=${txn003Luffy.length}`,
    );

    // Case A: BC013 already correct — clean any TXN003 duplicate
    const goodBc013 = bc013.find((r) => Math.abs(Number(r.unitPrice) - NEW_PRICE) < 0.01);
    if (goodBc013) {
      let removed = 0;
      for (const dup of txn003Luffy) {
        // Only delete if this is a dedicated single-line Luffy SP txn (seed-nov pattern)
        const siblingCount = await tx.transactionLine.count({
          where: { transactionId: dup.transactionId },
        });
        if (siblingCount === 1) {
          await tx.transaction.delete({ where: { id: dup.transactionId } });
          removed += 1;
          console.log(`Removed duplicate TXN003 Luffy SP txn ${dup.transactionId}`);
        } else {
          await tx.transactionLine.delete({ where: { id: dup.id } });
          removed += 1;
          console.log(`Removed duplicate TXN003 Luffy SP line ${dup.id} (siblings kept)`);
        }
      }
      // Fix price if somehow wrong on BC013
      for (const row of bc013) {
        if (Math.abs(Number(row.unitPrice) - NEW_PRICE) >= 0.01) {
          await tx.transactionLine.update({
            where: { id: row.id },
            data: { unitPrice: NEW_PRICE },
          });
          console.log(`Updated BC013 line ${row.id} unitPrice → ${NEW_PRICE}`);
        }
      }
      return {
        action: "already-bc013",
        displayId: BC_ID,
        amount: NEW_PRICE,
        removedTxn003Duplicates: removed,
        txnId: goodBc013.transactionId,
      };
    }

    // Case B: TXN003 Luffy SP exists — reassign to BC013 @ 880
    if (txn003Luffy.length > 0) {
      const primary = txn003Luffy[0];
      const txn = primary.transaction;
      const targetKey = buildImportKey(BC_ID, ENTRY_DATE, "sell");

      const keyClash = await tx.transaction.findFirst({
        where: {
          workspaceId: workspace.id,
          importKey: targetKey,
          NOT: { id: txn.id },
        },
      });
      if (keyClash) {
        throw new Error(`importKey ${targetKey} already used by txn ${keyClash.id}`);
      }

      await tx.transaction.update({
        where: { id: txn.id },
        data: {
          displayId: BC_ID,
          importKey: targetKey,
          batchLabel: null,
          notes: `${SEED_TAG} — OP17 Luffy SP (moved ${OLD_DISPLAY_ID}→${BC_ID}; ${MIGRATE_TAG})`,
        },
      });

      await tx.transactionLine.update({
        where: { id: primary.id },
        data: {
          unitPrice: NEW_PRICE,
          cardName: CARD_NAME,
          cardId: CARD_ID,
          series: SERIES,
          rarity: RARITY,
          notes: `OP17 Luffy SP sold S$${NEW_PRICE} (${MIGRATE_TAG})`,
        },
      });

      // Remove any extra TXN003 Luffy SP lines/txns
      for (const extra of txn003Luffy.slice(1)) {
        const siblingCount = await tx.transactionLine.count({
          where: { transactionId: extra.transactionId },
        });
        if (siblingCount === 1) {
          await tx.transaction.delete({ where: { id: extra.transactionId } });
        } else {
          await tx.transactionLine.delete({ where: { id: extra.id } });
        }
        console.log(`Removed extra TXN003 Luffy SP ${extra.id}`);
      }

      console.log(
        `Reassigned ${OLD_DISPLAY_ID} → ${BC_ID}: Luffy SP S$${OLD_PRICE} → S$${NEW_PRICE}`,
      );
      return {
        action: "reassigned",
        displayId: BC_ID,
        amount: NEW_PRICE,
        oldDisplayId: OLD_DISPLAY_ID,
        oldAmount: OLD_PRICE,
        txnId: txn.id,
        lineId: primary.id,
      };
    }

    // Case C: nothing found — create sell-only BC013 (purchase 0)
    const item = await ensureInventoryItem(tx, workspace.id);
    const importKey = buildImportKey(BC_ID, ENTRY_DATE, "sell");
    const existingKey = await tx.transaction.findFirst({
      where: { workspaceId: workspace.id, importKey },
    });
    if (existingKey) {
      throw new Error(`BC013 importKey exists but no Luffy SP line — inspect txn ${existingKey.id}`);
    }

    const sellTxn = await tx.transaction.create({
      data: {
        workspaceId: workspace.id,
        displayId: BC_ID,
        importKey,
        batchLabel: null,
        transactionType: "sell",
        date: ENTRY_DATE,
        currency: "SGD",
        notes: `${SEED_TAG} — OP17 Luffy SP (${MIGRATE_TAG})`,
      },
    });

    const line = await tx.transactionLine.create({
      data: {
        transactionId: sellTxn.id,
        inventoryItemId: item.id,
        itemType: "card",
        cardName: CARD_NAME,
        cardId: CARD_ID,
        series: SERIES,
        rarity: RARITY,
        variant: "",
        quantity: 1,
        unitPrice: NEW_PRICE,
        notes: `OP17 Luffy SP sold S$${NEW_PRICE} (${MIGRATE_TAG})`,
      },
    });

    // Keep inventory non-negative; sell-only with no prior buy stays at 0
    const qty = Number(item.quantity);
    if (qty > 0) {
      await tx.inventoryItem.update({
        where: { id: item.id },
        data: {
          quantity: Math.max(0, qty - 1),
          status: qty - 1 <= 0 ? "sold_out" : "in_stock",
        },
      });
    }

    console.log(`Created ${BC_ID} sell: OP17 Luffy SP S$${NEW_PRICE}`);
    return {
      action: "created",
      displayId: BC_ID,
      amount: NEW_PRICE,
      txnId: sellTxn.id,
      lineId: line.id,
    };
  });

  const after = await remainingCapitalSnapshot(workspace.id);
  console.log("\n=== RESULT ===");
  console.log(JSON.stringify(result, null, 2));
  console.log("\n=== AFTER ===");
  console.log(JSON.stringify(after, null, 2));
  console.log(
    `\nCapital delta: S$${round2(after.remainingCapital - before.remainingCapital).toFixed(2)} (expected −8.00 if 888→880)`,
  );

  // Verify BC013 appears in BC aggregates
  const bc013Lines = await prisma.transactionLine.findMany({
    where: {
      transaction: { workspaceId: workspace.id, displayId: BC_ID },
    },
    include: {
      transaction: {
        select: { displayId: true, transactionType: true, date: true, notes: true, importKey: true },
      },
    },
  });
  console.log("\n=== BC013 LINES ===");
  for (const l of bc013Lines) {
    console.log(
      JSON.stringify({
        cardName: l.cardName,
        unitPrice: Number(l.unitPrice),
        qty: Number(l.quantity),
        type: l.transaction.transactionType,
        date: l.transaction.date.toISOString().slice(0, 10),
        notes: l.transaction.notes,
        importKey: l.transaction.importKey,
      }),
    );
  }

  const leftover = await prisma.transactionLine.findMany({
    where: {
      transaction: { workspaceId: workspace.id, displayId: OLD_DISPLAY_ID },
      OR: [
        { cardName: { equals: CARD_NAME, mode: "insensitive" } },
        { cardId: { equals: CARD_ID, mode: "insensitive" } },
      ],
    },
  });
  console.log(`\nTXN003 Luffy SP leftovers: ${leftover.length} (want 0)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
