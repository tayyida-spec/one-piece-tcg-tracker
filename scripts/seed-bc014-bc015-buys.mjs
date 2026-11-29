/**
 * Register BC buys for cards that already have inventory but no BC* transaction,
 * so they appear on the BC — by transaction dashboard.
 *
 * - BC013: verify Luffy SP sell @ S$880 (created by migrate-luffy-sp-to-bc013)
 * - BC014: Gear 5 Manga (OP05-119 SEC-SP) buy @ S$0, market from inventory (8500)
 * - BC015: Robin SP (EB05) buy @ S$0, market from inventory (1000)
 *
 * Purchase cost unknown → unitPrice 0; inventory.purchasePrice left null.
 * Does not bump inventory quantity (items already in stock from seed scripts).
 * Idempotent: skips create when displayId + card line already exists; repairs
 * inventory link / market price if needed.
 *
 * Usage: node --env-file=.env scripts/seed-bc014-bc015-buys.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";
const SEED_TAG = "seed-bc014-bc015-buys";
const ENTRY_DATE = new Date(Date.UTC(2026, 10, 29)); // 2026-11-29

const BC013 = {
  displayId: "BC013",
  cardName: "Luffy SP",
  expectedType: "sell",
  expectedPrice: 880,
};

const BUYS = [
  {
    displayId: "BC014",
    inventoryIdHint: "cmwyx2tp20001tbmckash42zl",
    cardName: "Gear 5 Manga",
    cardId: "OP05-119",
    series: "OP05",
    rarity: "SEC-SP",
    variant: "Manga",
    language: "JP",
    unitPrice: 0,
    marketPrice: 8500,
    notes: `${SEED_TAG} — OP05-119 SEC-SP Manga; purchase unknown (S$0 placeholder)`,
  },
  {
    displayId: "BC015",
    inventoryIdHint: "cmx17ljds0001tbf4g5ut2oca",
    cardName: "Robin SP",
    cardId: "Robin-SP",
    series: "EB05",
    rarity: "SP",
    variant: "",
    language: "JP",
    unitPrice: 0,
    marketPrice: 1000,
    notes: `${SEED_TAG} — EB05 Robin SP; purchase unknown (S$0 placeholder); distinct from BC008 OP16 Robin`,
  },
];

function buildImportKey(displayId, date, transactionType, suffix = 1) {
  const datePart = date.toISOString().slice(0, 10);
  const base = `${displayId.trim()}|${datePart}|${transactionType.trim().toLowerCase()}`;
  return suffix <= 1 ? base : `${base}#${suffix}`;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

async function resolveInventory(tx, workspaceId, spec) {
  if (spec.inventoryIdHint) {
    const byId = await tx.inventoryItem.findFirst({
      where: { id: spec.inventoryIdHint, workspaceId },
    });
    if (byId) return byId;
  }

  const byIdentity = await tx.inventoryItem.findUnique({
    where: {
      workspaceId_itemType_cardId_series_rarity_variant_language: {
        workspaceId,
        itemType: "card",
        cardId: spec.cardId,
        series: spec.series,
        rarity: spec.rarity,
        variant: spec.variant,
        language: spec.language,
      },
    },
  });
  if (byIdentity) return byIdentity;

  throw new Error(
    `Inventory not found for ${spec.cardName} (${spec.cardId} ${spec.series} ${spec.rarity}/${spec.variant}). Run inventory seed first.`,
  );
}

async function ensureMarketPrice(tx, item, marketPrice) {
  const current =
    item.currentMarketPrice != null ? Number(item.currentMarketPrice) : null;
  if (current != null && Math.abs(current - marketPrice) < 0.0001) {
    return { item, marketUpdated: false };
  }
  const updated = await tx.inventoryItem.update({
    where: { id: item.id },
    data: {
      currentMarketPrice: marketPrice,
      marketPriceUpdatedAt: new Date(),
    },
  });
  return { item: updated, marketUpdated: true };
}

async function ensureBcBuy(tx, workspaceId, spec) {
  const item = await resolveInventory(tx, workspaceId, spec);
  const { item: inv, marketUpdated } = await ensureMarketPrice(tx, item, spec.marketPrice);

  const existingLines = await tx.transactionLine.findMany({
    where: {
      transaction: {
        workspaceId,
        displayId: spec.displayId,
      },
    },
    include: { transaction: true },
  });

  const matching = existingLines.find(
    (l) =>
      (l.cardId || "").toLowerCase() === spec.cardId.toLowerCase() &&
      (l.series || "").toLowerCase() === spec.series.toLowerCase() &&
      (l.rarity || "").toLowerCase() === spec.rarity.toLowerCase() &&
      (l.variant || "") === spec.variant,
  );

  if (matching) {
    const repairs = [];
    if (matching.inventoryItemId !== inv.id) {
      await tx.transactionLine.update({
        where: { id: matching.id },
        data: { inventoryItemId: inv.id },
      });
      repairs.push("linked-inventory");
    }
    if (Math.abs(Number(matching.unitPrice) - spec.unitPrice) >= 0.01) {
      await tx.transactionLine.update({
        where: { id: matching.id },
        data: { unitPrice: spec.unitPrice },
      });
      repairs.push("unitPrice→0");
    }
    if ((matching.transaction.transactionType || "").toLowerCase() !== "buy") {
      repairs.push(`warn-type=${matching.transaction.transactionType}`);
    }
    return {
      action: repairs.length ? "repaired" : "already-exists",
      displayId: spec.displayId,
      cardName: spec.cardName,
      inventoryId: inv.id,
      unitPrice: Number(matching.unitPrice),
      marketPrice: Number(inv.currentMarketPrice),
      marketUpdated,
      repairs,
      txnId: matching.transactionId,
      lineId: matching.id,
    };
  }

  // displayId may exist with different card — refuse to collide
  if (existingLines.length > 0) {
    throw new Error(
      `${spec.displayId} already has line(s) for other card(s): ${existingLines
        .map((l) => l.cardName)
        .join(", ")}`,
    );
  }

  const importKey = buildImportKey(spec.displayId, ENTRY_DATE, "buy");
  const keyClash = await tx.transaction.findFirst({
    where: { workspaceId, importKey },
  });
  if (keyClash) {
    throw new Error(
      `importKey ${importKey} already used by txn ${keyClash.id} (displayId ${keyClash.displayId})`,
    );
  }

  const buyTxn = await tx.transaction.create({
    data: {
      workspaceId,
      displayId: spec.displayId,
      importKey,
      batchLabel: null,
      transactionType: "buy",
      date: ENTRY_DATE,
      currency: "SGD",
      notes: spec.notes,
    },
  });

  const line = await tx.transactionLine.create({
    data: {
      transactionId: buyTxn.id,
      inventoryItemId: inv.id,
      itemType: "card",
      cardName: spec.cardName,
      cardId: spec.cardId,
      series: spec.series,
      rarity: spec.rarity,
      variant: spec.variant,
      language: spec.language,
      quantity: 1,
      unitPrice: spec.unitPrice,
      notes: spec.notes,
    },
  });

  // Leave inventory.quantity and purchasePrice untouched (already seeded; cost unknown).
  return {
    action: "created",
    displayId: spec.displayId,
    cardName: spec.cardName,
    inventoryId: inv.id,
    unitPrice: spec.unitPrice,
    marketPrice: Number(inv.currentMarketPrice),
    marketUpdated,
    txnId: buyTxn.id,
    lineId: line.id,
  };
}

async function verifyBc013(workspaceId) {
  const lines = await prisma.transactionLine.findMany({
    where: {
      transaction: { workspaceId, displayId: BC013.displayId },
    },
    include: {
      transaction: {
        select: {
          displayId: true,
          transactionType: true,
          date: true,
          notes: true,
          importKey: true,
        },
      },
    },
  });

  const sell = lines.find(
    (l) =>
      (l.transaction.transactionType || "").toLowerCase() === "sell" &&
      ((l.cardName || "").toLowerCase().includes("luffy") ||
        (l.cardId || "").toLowerCase() === "luffy-sp"),
  );

  if (!sell) {
    return {
      ok: false,
      displayId: BC013.displayId,
      error: "BC013 Luffy SP sell not found — run migrate-luffy-sp-to-bc013.mjs",
      lines: lines.length,
    };
  }

  const price = Number(sell.unitPrice);
  return {
    ok: Math.abs(price - BC013.expectedPrice) < 0.01,
    displayId: BC013.displayId,
    cardName: sell.cardName,
    type: sell.transaction.transactionType,
    unitPrice: price,
    expectedPrice: BC013.expectedPrice,
    inventoryItemId: sell.inventoryItemId,
    date: sell.transaction.date.toISOString().slice(0, 10),
    notes: sell.transaction.notes,
  };
}

/** Mimic BC — by transaction: all displayIds with BC* prefix. */
async function bcByTransactionSnapshot(workspaceId) {
  const txns = await prisma.transaction.findMany({
    where: {
      workspaceId,
      displayId: { startsWith: "BC", mode: "insensitive" },
    },
    include: {
      lines: {
        include: {
          inventoryItem: {
            select: {
              id: true,
              cardName: true,
              currentMarketPrice: true,
              purchasePrice: true,
              marketPriceUpdatedAt: true,
            },
          },
        },
      },
    },
    orderBy: { displayId: "asc" },
  });

  const byId = new Map();
  for (const t of txns) {
    const key = t.displayId;
    const row = byId.get(key) ?? {
      displayId: key,
      buyTotal: 0,
      sellTotal: 0,
      qtyBuy: 0,
      qtySell: 0,
      cards: new Set(),
      market: null,
      inventoryIds: new Set(),
    };
    for (const l of t.lines) {
      const amt = Number(l.quantity) * Number(l.unitPrice);
      const type = (t.transactionType || "").toLowerCase();
      if (type === "buy") {
        row.buyTotal += amt;
        row.qtyBuy += Number(l.quantity);
      } else if (type === "sell") {
        row.sellTotal += amt;
        row.qtySell += Number(l.quantity);
      }
      row.cards.add(l.cardName);
      if (l.inventoryItemId) row.inventoryIds.add(l.inventoryItemId);
      const m =
        l.inventoryItem?.currentMarketPrice != null
          ? Number(l.inventoryItem.currentMarketPrice)
          : null;
      if (m != null && m > 0) row.market = m;
    }
    byId.set(key, row);
  }

  return [...byId.values()]
    .map((r) => {
      const buyTotal = round2(r.buyTotal);
      const sellTotal = round2(r.sellTotal);
      const qty = Math.max(r.qtyBuy, r.qtySell);
      const remainingQty = Math.max(0, r.qtyBuy - r.qtySell);
      const costBasis = r.qtyBuy > 0 ? (buyTotal / r.qtyBuy) * remainingQty : 0;
      const hasMarket = r.market != null && r.market > 0;
      const unrealized =
        remainingQty > 0 && hasMarket
          ? round2(r.market * remainingQty - costBasis)
          : remainingQty > 0
            ? null
            : null;
      return {
        displayId: r.displayId,
        subtitle: [...r.cards][0] ?? null,
        qty,
        purchases: buyTotal,
        sales: sellTotal,
        realizedPl: sellTotal > 0 ? round2(sellTotal - buyTotal) : null,
        currentMarketPrice: hasMarket ? r.market : null,
        unrealizedPl: unrealized,
        netCash: round2(sellTotal - buyTotal),
        inventoryIds: [...r.inventoryIds],
      };
    })
    .sort((a, b) => a.displayId.localeCompare(b.displayId));
}

async function main() {
  const workspace = await prisma.workspace.findUnique({ where: { inviteCode: INVITE } });
  if (!workspace) {
    console.error(`Workspace "${INVITE}" not found.`);
    process.exit(1);
  }

  console.log("=== BC013 VERIFY ===");
  const bc013 = await verifyBc013(workspace.id);
  console.log(JSON.stringify(bc013, null, 2));
  if (!bc013.ok) {
    console.error("BC013 missing or wrong price — aborting BC014/BC015 seed.");
    process.exit(1);
  }

  const results = [];
  await prisma.$transaction(async (tx) => {
    for (const spec of BUYS) {
      const result = await ensureBcBuy(tx, workspace.id, spec);
      results.push(result);
      console.log(
        `${result.action.toUpperCase()} ${result.displayId} (${result.cardName}) ` +
          `inv=${result.inventoryId} unitPrice=${result.unitPrice} market=${result.marketPrice}` +
          (result.marketUpdated ? " [market refreshed]" : "") +
          (result.repairs?.length ? ` repairs=${result.repairs.join(",")}` : ""),
      );
    }
  });

  console.log("\n=== RESULTS ===");
  console.log(JSON.stringify(results, null, 2));

  const snapshot = await bcByTransactionSnapshot(workspace.id);
  console.log("\n=== BC — BY TRANSACTION (query snapshot) ===");
  for (const row of snapshot) {
    console.log(
      JSON.stringify({
        displayId: row.displayId,
        subtitle: row.subtitle,
        qty: row.qty,
        purchases: row.purchases,
        sales: row.sales,
        realizedPl: row.realizedPl,
        currentMarketPrice: row.currentMarketPrice,
        unrealizedPl: row.unrealizedPl,
        netCash: row.netCash,
      }),
    );
  }

  const needed = ["BC013", "BC014", "BC015"];
  const present = new Set(snapshot.map((r) => r.displayId.toUpperCase()));
  const missing = needed.filter((id) => !present.has(id));
  console.log("\n=== INCLUSION CHECK ===");
  console.log(
    JSON.stringify(
      {
        required: needed,
        present: needed.filter((id) => present.has(id)),
        missing,
        totalBcBatches: snapshot.length,
        bc014: snapshot.find((r) => r.displayId === "BC014") ?? null,
        bc015: snapshot.find((r) => r.displayId === "BC015") ?? null,
        bc013: snapshot.find((r) => r.displayId === "BC013") ?? null,
      },
      null,
      2,
    ),
  );

  if (missing.length) {
    console.error(`Missing from BC query: ${missing.join(", ")}`);
    process.exit(1);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
