/**
 * Seed OP18 singles sale (30 Nov 2026) under TXN005.
 * Mailing FOC. Idempotent via seed tag in notes.
 * Usage: node scripts/seed-op18-sale-155.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const SEED_TAG = "seed-op18-sale-155";
const DISPLAY_ID = "TXN005";
const BATCH_LABEL = "OP18 case";
const SERIES = "OP18";
const SALE_DATE = dateUtc(2026, 11, 30);
const EXPECTED_TOTAL = 155;

function dateUtc(y, m, d) {
  return new Date(Date.UTC(y, m - 1, d));
}

function buildImportKey(displayId, date, transactionType, suffix = 1) {
  const datePart = date.toISOString().slice(0, 10);
  const base = `${displayId.trim()}|${datePart}|${transactionType.trim().toLowerCase()}`;
  return suffix <= 1 ? base : `${base}#${suffix}`;
}

/** unitPrice is per copy; line total = qty × unitPrice. */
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

const LINES = [
  // Color emojis in the source list map to OP18 colored CURs (all "Blue CUR" was copy-paste).
  line("Blue CUR", "OP18-Blue-CUR", 7, 1, { rarity: "CUR" }),
  line("Black CUR", "OP18-Black-CUR", 7, 1, { rarity: "CUR" }),
  line("Purple CUR", "OP18-Purple-CUR", 7, 1, { rarity: "CUR" }),
  line("Yellow CUR", "OP18-Yellow-CUR", 7, 1, { rarity: "CUR" }),
  line("Green CUR", "OP18-Green-CUR", 7, 1, { rarity: "CUR" }),
  line("Red CUR", "OP18-Red-CUR", 7, 1, { rarity: "CUR" }),
  line("Nefertari SR", "OP18-Nefertari-SR", 5, 1, { rarity: "SR", notes: "Listed as Nefetari" }),
  line("Robin SR", "OP18-Robin-SR", 6, 1, { rarity: "SR" }),
  line("Franky SR", "OP18-Franky-SR", 5, 1, { rarity: "SR" }),
  line("Mr 0 SR", "OP18-Mr0-SR", 6, 1, { rarity: "SR" }),
  line("Mr 1 SR", "OP18-Mr1-SR", 5, 1, { rarity: "SR" }),
  line("Iceberg SR", "OP18-Iceberg-SR", 5, 1, { rarity: "SR" }),
  line("Gunko 10c", "OP18-Gunko-10c", 2.5, 2, { notes: "2x Gunko 10c $5 total" }),
  line("Gunko 1c", "OP18-Gunko-1c", 2, 1, { notes: "$2ea" }),
  line("Kalifa SR", "OP18-Kalifa-SR", 5, 1, { rarity: "SR" }),
  line("Lucci SR", "OP18-Lucci-SR", 5, 1, { rarity: "SR" }),
  line("Luffy PS", "OP18-Luffy-PS", 40, 1, { rarity: "PS", variant: "PS" }),
  line("Shamrock SEC", "OP18-Shamrock-SEC", 19, 1, { rarity: "SEC" }),
  line("Don PS", "OP18-Don-PS", 5, 1, { rarity: "PS", variant: "PS" }),
];

function linesTotal(rows) {
  return rows.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
}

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
  const computed = linesTotal(LINES);
  if (Math.abs(computed - EXPECTED_TOTAL) > 0.001) {
    throw new Error(`Line total S$${computed.toFixed(2)} ≠ expected S$${EXPECTED_TOTAL}`);
  }

  const workspace = await prisma.workspace.findFirst();
  if (!workspace) throw new Error("No workspace found");

  const buy = await prisma.transaction.findFirst({
    where: { workspaceId: workspace.id, displayId: DISPLAY_ID, transactionType: "buy" },
  });
  if (!buy) throw new Error(`${DISPLAY_ID} OP18 case buy not found — run case cost seed first`);

  let createdId = null;
  await prisma.$transaction(
    async (tx) => {
      await reversePriorSeed(tx, workspace.id);

      const suffix = await nextSellSuffix(tx, workspace.id, DISPLAY_ID, SALE_DATE);
      const sellTxn = await tx.transaction.create({
        data: {
          workspaceId: workspace.id,
          displayId: DISPLAY_ID,
          importKey: buildImportKey(DISPLAY_ID, SALE_DATE, "sell", suffix),
          batchLabel: BATCH_LABEL,
          transactionType: "sell",
          date: SALE_DATE,
          currency: "SGD",
          smartpacFee: null,
          notes: `${SEED_TAG} — OP18 singles sale · mailing FOC · total S$${EXPECTED_TOTAL}`,
        },
      });
      createdId = sellTxn.id;

      for (const row of LINES) {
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
            smartpacFee: null,
            notes: row.notes,
          },
        });
      }
    },
    { maxWait: 30000, timeout: 120000 }
  );

  console.log(`Inserted ${DISPLAY_ID} sell ${createdId} on ${SALE_DATE.toISOString().slice(0, 10)}.`);
  console.log(`Sales total: S$${computed.toFixed(2)} (mailing FOC)`);
  console.log(`Lines: ${LINES.length}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
