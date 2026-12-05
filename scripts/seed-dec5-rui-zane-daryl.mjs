/**
 * Seed Dec 5 2026 sells: Rui Jie ($19), Zane ($16), Daryl ($8).
 * Prefer: node --env-file=.env scripts/seed-dec5-rui-zane-daryl.mjs
 * Prod one-shot also exposed via /api/admin/seed-dec5-rui-zane-daryl (Bearer BATCH_SEED_TOKEN).
 *
 * OP18 → TXN005; Zane's OP16 Blue CUR → TXN002. Skips buyers already present.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const SEED_TAG = "seed-dec5-rui-zane-daryl";
const ENTRY_DATE = new Date(Date.UTC(2026, 11, 5));
const EXPECTED_SALES_TOTAL = 43;

const CASES = {
  OP16: { displayId: "TXN002", batchLabel: "OP16 case break", series: "OP16" },
  OP18: { displayId: "TXN005", batchLabel: "OP18 case", series: "OP18" },
};

function round2(n) {
  return Math.round(n * 100) / 100;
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

const BUYERS = [
  {
    key: "rui-jie",
    buyer: "Rui Jie",
    expectedTotal: 19,
    parts: [
      {
        series: "OP18",
        smartpacFee: 3,
        lines: [
          line("Purple CUR", "OP18-Purple-CUR", 8, 1, { rarity: "CUR" }),
          line("Green CUR", "OP18-Green-CUR", 8, 1, { rarity: "CUR" }),
        ],
      },
    ],
  },
  {
    key: "zane",
    buyer: "Zane",
    expectedTotal: 16,
    parts: [
      {
        series: "OP18",
        smartpacFee: 3,
        lines: [line("Blue CUR", "OP18-Blue-CUR", 8, 1, { rarity: "CUR" })],
      },
      {
        series: "OP16",
        smartpacFee: null,
        lines: [line("Blue CUR", "Blue-CUR", 5, 1, { rarity: "CUR" })],
      },
    ],
  },
  {
    key: "daryl",
    buyer: "Daryl",
    expectedTotal: 8,
    parts: [
      {
        series: "OP18",
        smartpacFee: null,
        lines: [line("Blue CUR", "OP18-Blue-CUR", 8, 1, { rarity: "CUR" })],
      },
    ],
  },
];

function partTotal(part) {
  const lines = part.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  return round2(lines + (part.smartpacFee ?? 0));
}

function buyerTotal(buyer) {
  return round2(buyer.parts.reduce((s, p) => s + partTotal(p), 0));
}

function buyerNotes(buyer, partIndex) {
  const extras = [];
  if (buyer.parts.length > 1) {
    const part = buyer.parts[partIndex];
    extras.push(`split ${partIndex + 1}/${buyer.parts.length}: ${part.series} cards`);
  }
  const fee = buyer.parts[partIndex]?.smartpacFee;
  if (fee) extras.push(`mailer S$${fee}`);
  return (
    `${SEED_TAG} — ${buyer.buyer}` +
    (extras.length ? ` (${extras.join("; ")})` : "") +
    ` · total S$${buyer.expectedTotal}`
  );
}

function validate() {
  for (const buyer of BUYERS) {
    const total = buyerTotal(buyer);
    if (Math.abs(total - buyer.expectedTotal) > 0.001) {
      throw new Error(`${buyer.buyer}: computed S$${total.toFixed(2)} ≠ expected S$${buyer.expectedTotal}`);
    }
  }
  const grand = BUYERS.reduce((s, b) => s + buyerTotal(b), 0);
  if (Math.abs(grand - EXPECTED_SALES_TOTAL) > 0.001) {
    throw new Error(`Grand sales S$${grand.toFixed(2)} ≠ expected S$${EXPECTED_SALES_TOTAL}`);
  }
}

async function findOrCreateItem(tx, workspaceId, row, series) {
  const identity = {
    itemType: "card",
    cardId: row.cardId,
    series,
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
  validate();

  const invite = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";
  const workspace =
    (await prisma.workspace.findUnique({ where: { inviteCode: invite } })) ??
    (await prisma.workspace.findFirst());
  if (!workspace) throw new Error("No workspace found");

  for (const series of ["OP18", "OP16"]) {
    const { displayId } = CASES[series];
    const buy = await prisma.transaction.findFirst({
      where: { workspaceId: workspace.id, displayId, transactionType: "buy" },
    });
    if (!buy) throw new Error(`${displayId} ${series} case buy not found`);
  }

  const report = await prisma.$transaction(
    async (tx) => {
      const added = [];
      const skipped = [];
      const suffixByDisplayId = new Map();

      for (const buyer of BUYERS) {
        const existing = await tx.transaction.findMany({
          where: {
            workspaceId: workspace.id,
            notes: { contains: `${SEED_TAG} — ${buyer.buyer}` },
          },
          select: {
            id: true,
            displayId: true,
            importKey: true,
            smartpacFee: true,
            lines: { select: { quantity: true, unitPrice: true } },
          },
        });
        if (existing.length) {
          skipped.push({
            key: buyer.key,
            buyer: buyer.buyer,
            reason: "already present (seed tag + buyer)",
            existing: existing.map((row) => ({
              transactionId: row.id,
              displayId: row.displayId,
              importKey: row.importKey,
              total: round2(
                row.lines.reduce((s, l) => s + Number(l.quantity) * Number(l.unitPrice), 0) +
                  (row.smartpacFee != null ? Number(row.smartpacFee) : 0),
              ),
            })),
          });
          continue;
        }

        for (let p = 0; p < buyer.parts.length; p++) {
          const part = buyer.parts[p];
          const meta = CASES[part.series];
          let suffix = suffixByDisplayId.get(meta.displayId);
          if (suffix == null) {
            suffix = await nextSellSuffix(tx, workspace.id, meta.displayId, ENTRY_DATE);
          }
          const importKey = buildImportKey(meta.displayId, ENTRY_DATE, "sell", suffix);
          suffixByDisplayId.set(meta.displayId, suffix + 1);

          const sellTxn = await tx.transaction.create({
            data: {
              workspaceId: workspace.id,
              displayId: meta.displayId,
              importKey,
              batchLabel: meta.batchLabel,
              transactionType: "sell",
              date: ENTRY_DATE,
              currency: "SGD",
              smartpacFee: part.smartpacFee,
              notes: buyerNotes(buyer, p),
            },
          });

          for (const row of part.lines) {
            const item = await findOrCreateItem(tx, workspace.id, row, part.series);
            await applyDelta(tx, item.id, -row.quantity);
            await tx.transactionLine.create({
              data: {
                transactionId: sellTxn.id,
                inventoryItemId: item.id,
                itemType: "card",
                cardName: row.cardName,
                cardId: row.cardId,
                series: part.series,
                rarity: row.rarity ?? "",
                variant: row.variant ?? "",
                quantity: row.quantity,
                unitPrice: row.unitPrice,
                smartpacFee: part.smartpacFee,
                notes: row.notes,
              },
            });
          }

          added.push({
            key: buyer.key,
            buyer: buyer.buyer,
            displayId: meta.displayId,
            transactionId: sellTxn.id,
            importKey,
            partTotal: partTotal(part),
            smartpacFee: part.smartpacFee,
            series: part.series,
            lineCount: part.lines.length,
          });
        }
      }

      return {
        date: ENTRY_DATE.toISOString().slice(0, 10),
        seedTag: SEED_TAG,
        added,
        skipped,
        salesAddedTotal: round2(added.reduce((s, r) => s + r.partTotal, 0)),
        expectedBatchTotal: EXPECTED_SALES_TOTAL,
      };
    },
    { maxWait: 30000, timeout: 120000 },
  );

  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
