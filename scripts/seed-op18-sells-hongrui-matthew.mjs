/**
 * Seed OP18 sells: Hong Rui ($10) + Matthew ($31, mailing FOC) under TXN005.
 * Idempotent via seed tag in notes.
 * Usage: node scripts/seed-op18-sells-hongrui-matthew.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const SEED_TAG = "seed-op18-sells-hongrui-matthew";
const DISPLAY_ID = "TXN005";
const BATCH_LABEL = "OP18 case";
const SERIES = "OP18";
const SALE_DATE = dateUtc(2026, 12, 1);

function dateUtc(y, m, d) {
  return new Date(Date.UTC(y, m - 1, d));
}

function buildImportKey(displayId, date, transactionType, suffix = 1) {
  const datePart = date.toISOString().slice(0, 10);
  const base = `${displayId.trim()}|${datePart}|${transactionType.trim().toLowerCase()}`;
  return suffix <= 1 ? base : `${base}#${suffix}`;
}

function line(cardName, cardId, unitPrice, qty = 1, extra = {}) {
  return {
    cardName,
    cardId: cardId || cardName.replace(/\s+/g, "-").slice(0, 40),
    rarity: extra.rarity ?? "",
    variant: extra.variant ?? "",
    quantity: qty,
    unitPrice,
    notes: extra.notes ?? null,
  };
}

function linesTotal(rows) {
  return rows.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
}

/**
 * @type {Array<{ key: string; buyer: string; expectedTotal: number; smartpacFee: number | null; mailingFoc?: boolean; lines: ReturnType<typeof line>[] }>}
 */
const SELLS = [
  {
    key: "hong-rui",
    buyer: "Hong Rui",
    expectedTotal: 10,
    smartpacFee: null,
    lines: [line("Chopper AA", "OP18-Chopper-AA", 5, 2, { rarity: "AA", variant: "AA" })],
  },
  {
    key: "matthew",
    buyer: "Matthew",
    // Listed lines: 7+7+5+10 = 29. Stated total was $31 ($2 above); book line prices, mailing FOC.
    expectedTotal: 29,
    smartpacFee: null,
    mailingFoc: true,
    lines: [
      // Emoji colors; "Blue CUR" text treated as copy-paste (same as prior OP18 sale).
      line("Purple CUR", "OP18-Purple-CUR", 7, 1, { rarity: "CUR" }),
      line("Green CUR", "OP18-Green-CUR", 7, 1, { rarity: "CUR" }),
      line("Iceberg SR PS", "OP18-Iceberg-SR-PS", 5, 1, { rarity: "SR", variant: "PS" }),
      line("Franky AA", "OP18-Franky-AA", 5, 2, { rarity: "AA", variant: "AA" }),
    ],
  },
];

async function findOrCreateItem(tx, workspaceId, row) {
  const identity = {
    itemType: "card",
    cardId: row.cardId,
    series: SERIES,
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
  if (!seeded.length) return;
  console.log(`Reversing ${seeded.length} prior seeded transaction(s)...`);
  for (const txn of seeded) {
    for (const lineRow of txn.lines) {
      if (!lineRow.inventoryItemId) continue;
      await applyDelta(tx, lineRow.inventoryItemId, Number(lineRow.quantity));
    }
  }
  await tx.transaction.deleteMany({ where: { id: { in: seeded.map((t) => t.id) } } });
}

async function nextSellSuffix(tx, workspaceId, displayId, date) {
  const datePart = date.toISOString().slice(0, 10);
  const prefix = `${displayId}|${datePart}|sell`;
  const existing = await tx.transaction.findMany({
    where: {
      workspaceId,
      displayId,
      transactionType: "sell",
      importKey: { startsWith: prefix },
    },
    select: { importKey: true },
  });
  let suffix = 1;
  for (const row of existing) {
    const key = row.importKey || "";
    const hash = key.includes("#") ? Number(key.split("#").pop()) : 1;
    if (Number.isFinite(hash) && hash >= suffix) suffix = hash + 1;
  }
  return suffix;
}

async function main() {
  for (const sell of SELLS) {
    const computed = linesTotal(sell.lines);
    if (Math.abs(computed - sell.expectedTotal) > 0.001) {
      throw new Error(
        `${sell.buyer}: line total S$${computed.toFixed(2)} ≠ expected S$${sell.expectedTotal}`
      );
    }
  }

  const workspace = await prisma.workspace.findFirst();
  if (!workspace) throw new Error("No workspace found");

  const buy = await prisma.transaction.findFirst({
    where: { workspaceId: workspace.id, displayId: DISPLAY_ID, transactionType: "buy" },
  });
  if (!buy) throw new Error(`${DISPLAY_ID} OP18 case buy not found`);

  const report = [];

  await prisma.$transaction(
    async (tx) => {
      await reversePriorSeed(tx, workspace.id);

      let suffix = await nextSellSuffix(tx, workspace.id, DISPLAY_ID, SALE_DATE);

      for (const sell of SELLS) {
        const extras = [];
        if (sell.mailingFoc) extras.push("mailing FOC");
        const notes =
          `${SEED_TAG} — ${sell.buyer}` +
          (extras.length ? ` · ${extras.join(" · ")}` : "") +
          ` · total S$${sell.expectedTotal}`;

        const sellTxn = await tx.transaction.create({
          data: {
            workspaceId: workspace.id,
            displayId: DISPLAY_ID,
            importKey: buildImportKey(DISPLAY_ID, SALE_DATE, "sell", suffix++),
            batchLabel: BATCH_LABEL,
            transactionType: "sell",
            date: SALE_DATE,
            currency: "SGD",
            smartpacFee: sell.smartpacFee,
            notes,
          },
        });

        for (const row of sell.lines) {
          const item = await findOrCreateItem(tx, workspace.id, row);
          await applyDelta(tx, item.id, -row.quantity);
          await tx.transactionLine.create({
            data: {
              transactionId: sellTxn.id,
              inventoryItemId: item.id,
              itemType: "card",
              cardName: row.cardName,
              cardId: row.cardId,
              series: SERIES,
              rarity: row.rarity ?? "",
              variant: row.variant ?? "",
              quantity: row.quantity,
              unitPrice: row.unitPrice,
              smartpacFee: sell.smartpacFee,
              notes: row.notes,
            },
          });
        }

        const total = linesTotal(sell.lines);
        report.push({
          key: sell.key,
          buyer: sell.buyer,
          id: sellTxn.id,
          displayId: DISPLAY_ID,
          importKey: sellTxn.importKey,
          total,
          mailingFoc: Boolean(sell.mailingFoc),
        });
      }
    },
    { maxWait: 30000, timeout: 120000 }
  );

  for (const row of report) {
    console.log(
      `${row.buyer}: ${row.displayId} ${row.id} · S$${row.total.toFixed(2)}` +
        (row.mailingFoc ? " · mailing FOC" : "") +
        ` · ${row.importKey}`
    );
  }
  const grand = report.reduce((s, r) => s + r.total, 0);
  console.log(`Grand: S$${grand.toFixed(2)} on ${SALE_DATE.toISOString().slice(0, 10)}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
