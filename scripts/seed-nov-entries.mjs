/**
 * Seed 27 Nov 2026 financial entries: Buyee sponsor revenue, slab/case buys, and sells.
 * Idempotent: removes prior rows tagged seed-nov-entries, then re-inserts.
 * Usage: node scripts/seed-nov-entries.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const SEED_TAG = "seed-nov-entries";
const ENTRY_DATE = dateUtc(2026, 11, 27);
const OP17 = { displayId: "TXN003", batchLabel: "OP17 Aug 2026", series: "OP17" };

/** Next free codes at time of writing (max BC=10, max TXN=3). */
const SLAB_BUY_ID = "BC011";
const BUYEE_SELL_ID = "BC012";
/** OP17 Luffy SP filed under BC (user request) — not TXN003 case-break. */
const LUFFY_SP_SELL_ID = "BC013";
const LUFFY_SP_AMOUNT = 880;
const EB05_BUY_ID = "TXN004";
const BUYEE_AMOUNT = 325;

function dateUtc(y, m, d) {
  return new Date(Date.UTC(y, m - 1, d));
}

function buildImportKey(displayId, date, transactionType, suffix = 1) {
  const datePart = date.toISOString().slice(0, 10);
  const base = `${displayId.trim()}|${datePart}|${transactionType.trim().toLowerCase()}`;
  return suffix <= 1 ? base : `${base}#${suffix}`;
}

/** Quoted price is the line total; unit price = total ÷ qty. */
function line(cardName, cardId, lineTotal, qty = 1, extra = {}) {
  return {
    cardName,
    cardId: cardId || cardName.replace(/\s+/g, "-").slice(0, 40),
    series: extra.series ?? OP17.series,
    rarity: extra.rarity ?? "",
    variant: extra.variant ?? "",
    itemType: extra.itemType ?? "card",
    quantity: qty,
    unitPrice: Math.round((lineTotal / qty) * 100) / 100,
    lineTotal,
    notes: extra.notes ?? null,
    condition: extra.condition ?? null,
  };
}

/**
 * Benjamin Cheng — S$38 total.
 * Assumption: "Name SR -1" = Name SR ×1; Mailer = S$3 (matches Dennis/Oct smartpac);
 * remaining S$35 split equally across 5 cards (S$7 each).
 */
const BENJAMIN_MAILER = 3;
const BENJAMIN_CARD_LINES = [
  line("Name SR", "Name-SR", 7, 1, { notes: "Assumed Name SR ×1 from 'Name SR -1'" }),
  line("Nami AA", "Nami-AA", 7, 1, { rarity: "AA", notes: "Nami AA (normal)" }),
  line("Nami SEC", "Nami-SEC", 7, 1, { rarity: "SEC" }),
  line("Nami SEC*", "Nami-SEC-star", 7, 1, { rarity: "SEC*" }),
  line("Maid Don", "Maid-Don", 7),
];

/**
 * Kwanghui — S$65 for four cards; individual prices not given.
 * Assumption: equal-ish split 16+16+16+17 = 65.
 */
const KWANGHUI_LINES = [
  line("Robin L AA", "Robin-L-AA", 16, 1, { rarity: "L AA" }),
  line("Bonnie L AA", "Bonnie-L-AA", 16, 1, { rarity: "L AA" }),
  line("Rebecca L AA", "Rebecca-L-AA", 16, 1, { rarity: "L AA" }),
  line("Gold Don", "Gold-Don", 17, 1, { notes: "Equal-ish split assumption (16+16+16+17=65)" }),
];

const SELLS = [
  {
    key: "luffy-sp",
    buyer: null,
    displayId: LUFFY_SP_SELL_ID,
    batchLabel: null,
    series: OP17.series,
    expectedTotal: LUFFY_SP_AMOUNT,
    smartpacFee: null,
    notes: `${SEED_TAG} — OP17 Luffy SP`,
    lines: [
      line("Luffy SP", "Luffy-SP", LUFFY_SP_AMOUNT, 1, {
        rarity: "SP",
        series: OP17.series,
      }),
    ],
  },
  {
    key: "kwanghui",
    buyer: "Kwanghui",
    displayId: OP17.displayId,
    batchLabel: OP17.batchLabel,
    series: OP17.series,
    expectedTotal: 65,
    smartpacFee: null,
    notes: `${SEED_TAG} — Kwanghui (equal-ish split 16+16+16+17; filed under TXN003)`,
    lines: KWANGHUI_LINES,
  },
  {
    key: "benjamin-cheng",
    buyer: "Benjamin Cheng",
    displayId: OP17.displayId,
    batchLabel: OP17.batchLabel,
    series: OP17.series,
    expectedTotal: 38,
    smartpacFee: BENJAMIN_MAILER,
    notes: `${SEED_TAG} — Benjamin Cheng (mailer S$${BENJAMIN_MAILER} assumed; Name SR ×1)`,
    lines: BENJAMIN_CARD_LINES,
  },
  {
    key: "marcus-chin",
    buyer: "Marcus Chin",
    displayId: OP17.displayId,
    batchLabel: OP17.batchLabel,
    series: OP17.series,
    expectedTotal: 5,
    smartpacFee: null,
    notes: `${SEED_TAG} — Marcus Chin`,
    lines: [line("Blue CUR", "Blue-CUR", 5)],
  },
  {
    key: "dennis-aw",
    buyer: "Dennis Aw",
    displayId: OP17.displayId,
    batchLabel: OP17.batchLabel,
    series: OP17.series,
    expectedTotal: 18,
    smartpacFee: 3,
    notes: `${SEED_TAG} — Dennis Aw`,
    lines: [
      line("Purple CUR", "Purple-CUR", 5, 1, { notes: "OP17 Purple CUR" }),
      line("Black CUR", "Black-CUR", 5, 1, { notes: "OP17 Black CUR" }),
      line("Green CUR", "Green-CUR", 5, 1, { notes: "OP17 Green CUR" }),
    ],
  },
];

function sellTotal(group) {
  const lines = group.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  return lines + (group.smartpacFee ?? 0);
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
  const benjaminCards = BENJAMIN_CARD_LINES.reduce((s, l) => s + l.lineTotal, 0);
  if (Math.abs(benjaminCards + BENJAMIN_MAILER - 38) > 0.001) {
    throw new Error("Benjamin Cheng cards + mailer must equal 38");
  }
  const kwanghui = KWANGHUI_LINES.reduce((s, l) => s + l.lineTotal, 0);
  if (Math.abs(kwanghui - 65) > 0.001) {
    throw new Error("Kwanghui lines must equal 65");
  }
}

async function findOrCreateItem(tx, workspaceId, row) {
  const identity = {
    itemType: row.itemType ?? "card",
    cardId: row.cardId,
    series: row.series ?? "",
    rarity: row.rarity ?? "",
    variant: row.variant ?? "",
    language: "JP",
  };
  const existing = await tx.inventoryItem.findUnique({
    where: {
      workspaceId_itemType_cardId_series_rarity_variant_language: { workspaceId, ...identity },
    },
  });
  if (existing) {
    if (row.condition && !existing.condition) {
      return tx.inventoryItem.update({
        where: { id: existing.id },
        data: { condition: row.condition },
      });
    }
    return existing;
  }
  return tx.inventoryItem.create({
    data: {
      workspaceId,
      ...identity,
      cardName: row.cardName,
      condition: row.condition ?? null,
      quantity: 0,
      status: "in_stock",
      notes: row.notes ?? null,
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
  const seededTxns = await tx.transaction.findMany({
    where: { workspaceId, notes: { contains: SEED_TAG } },
    include: { lines: true },
  });
  if (seededTxns.length) {
    console.log(`Reversing ${seededTxns.length} prior seeded transaction(s)...`);
    for (const txn of seededTxns) {
      for (const lineRow of txn.lines) {
        if (!lineRow.inventoryItemId) continue;
        const type = txn.transactionType.toLowerCase();
        const qty = Number(lineRow.quantity);
        // Undo prior effect: buy had +qty, sell had −qty
        const undoDelta = type === "buy" ? -qty : type === "sell" ? qty : 0;
        if (undoDelta !== 0) await applyDelta(tx, lineRow.inventoryItemId, undoDelta);
      }
    }
    await tx.transaction.deleteMany({ where: { id: { in: seededTxns.map((t) => t.id) } } });
  }

  // Clean up legacy Buyee capital row(s) from earlier seed versions
  const seededCapital = await tx.capitalContribution.deleteMany({
    where: {
      workspaceId,
      OR: [
        { notes: { contains: SEED_TAG } },
        { contributor: "Buyee", notes: { contains: "Buyee marketing sponsor" } },
      ],
    },
  });
  if (seededCapital.count) {
    console.log(`Removed ${seededCapital.count} prior Buyee capital contribution(s)...`);
  }
}

async function createBuy(tx, workspaceId, opts) {
  const { displayId, batchLabel, notes, lines, importSuffix = 1 } = opts;
  const importKey = buildImportKey(displayId, ENTRY_DATE, "buy", importSuffix);
  const buyTxn = await tx.transaction.create({
    data: {
      workspaceId,
      displayId,
      importKey,
      batchLabel: batchLabel ?? null,
      transactionType: "buy",
      date: ENTRY_DATE,
      currency: "SGD",
      notes,
    },
  });

  let total = 0;
  for (const row of lines) {
    const item = await findOrCreateItem(tx, workspaceId, row);
    await applyDelta(tx, item.id, row.quantity);
    const lineCost = row.quantity * row.unitPrice;
    total += lineCost;

    // purchasePrice is average unit cost (matches inventory-cost-sync), not cumulative total.
    await tx.inventoryItem.update({
      where: { id: item.id },
      data: { purchasePrice: row.unitPrice },
    });

    await tx.transactionLine.create({
      data: {
        transactionId: buyTxn.id,
        inventoryItemId: item.id,
        itemType: row.itemType ?? "card",
        cardName: row.cardName,
        cardId: row.cardId,
        series: row.series ?? "",
        rarity: row.rarity ?? "",
        variant: row.variant ?? "",
        quantity: row.quantity,
        unitPrice: row.unitPrice,
        notes: row.notes,
      },
    });
  }

  return { displayId, total };
}

async function main() {
  validate();

  const workspace = await prisma.workspace.findFirst();
  if (!workspace) throw new Error("No workspace found");

  const report = {
    date: ENTRY_DATE.toISOString().slice(0, 10),
    buyee: null,
    buys: [],
    sells: [],
  };

  await prisma.$transaction(
    async (tx) => {
      await reversePriorSeed(tx, workspace.id);

      // 1. Buyee marketing sponsor → sell/revenue (not capital).
      // P/L remaining capital uses sell revenue; transaction log only lists buy/sell.
      // No inventory link — pure cash income.
      const buyeeImportKey = buildImportKey(BUYEE_SELL_ID, ENTRY_DATE, "sell");
      const buyeeTxn = await tx.transaction.create({
        data: {
          workspaceId: workspace.id,
          displayId: BUYEE_SELL_ID,
          importKey: buyeeImportKey,
          batchLabel: null,
          transactionType: "sell",
          date: ENTRY_DATE,
          currency: "SGD",
          notes: `${SEED_TAG} — Buyee marketing sponsor`,
        },
      });
      await tx.transactionLine.create({
        data: {
          transactionId: buyeeTxn.id,
          inventoryItemId: null,
          itemType: "merchandise",
          cardName: "Buyee marketing sponsor",
          cardId: "BUYEE-SPONSOR",
          series: "",
          rarity: "",
          variant: "",
          quantity: 1,
          unitPrice: BUYEE_AMOUNT,
          notes: "Buyee marketing sponsor",
        },
      });
      report.buyee = {
        id: buyeeTxn.id,
        displayId: BUYEE_SELL_ID,
        amount: BUYEE_AMOUNT,
        transactionType: "sell",
      };
      console.log(`Sell ${BUYEE_SELL_ID}: Buyee marketing sponsor +S$${BUYEE_AMOUNT.toFixed(2)}`);

      // 2. OP05 G5 AA PSA9 slab buy → BC011
      // Variant "PSA9" keeps identity distinct from existing raw Gear 5 AA (BC004).
      const slabBuy = await createBuy(tx, workspace.id, {
        displayId: SLAB_BUY_ID,
        batchLabel: null,
        notes: `${SEED_TAG} — OP05 G5 AA PSA9 slab`,
        lines: [
          line("Gear 5 AA", "OP05-119", 128, 1, {
            series: "OP05",
            rarity: "AA",
            variant: "PSA9",
            condition: "PSA9",
            notes: "OP05 G5 AA PSA9 slab",
          }),
        ],
      });
      report.buys.push({ ...slabBuy, label: "OP05 G5 AA PSA9 slab" });
      console.log(`Buy ${SLAB_BUY_ID}: OP05 G5 AA PSA9 slab S$${slabBuy.total.toFixed(2)}`);

      // 3. EB05 case buy → TXN004 (ripped)
      const eb05Buy = await createBuy(tx, workspace.id, {
        displayId: EB05_BUY_ID,
        batchLabel: "EB05 case",
        notes: `${SEED_TAG} — jas low; we ripped EB05`,
        lines: [
          line("EB-05 Case", "EB05", 1150, 1, {
            itemType: "sealed",
            series: "EB05",
            notes: "jas low; ripped EB05",
          }),
        ],
      });
      report.buys.push({ ...eb05Buy, label: "EB05 case (jas low; ripped)" });
      console.log(`Buy ${EB05_BUY_ID}: EB05 case S$${eb05Buy.total.toFixed(2)} (ripped; jas low)`);

      // 4–8. Sells under TXN003 (OP17 case-break convention)
      let sellSuffix = 1;
      // Find existing sell suffixes on this date so we don't collide with older seeds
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
        const importKey = buildImportKey(group.displayId, ENTRY_DATE, "sell", sellSuffix++);
        const sellTxn = await tx.transaction.create({
          data: {
            workspaceId: workspace.id,
            displayId: group.displayId,
            importKey,
            batchLabel: group.batchLabel,
            transactionType: "sell",
            date: ENTRY_DATE,
            currency: "SGD",
            smartpacFee: group.smartpacFee,
            notes: group.notes,
          },
        });

        for (const row of group.lines) {
          const item = await findOrCreateItem(tx, workspace.id, row);
          await applyDelta(tx, item.id, -row.quantity);
          await tx.transactionLine.create({
            data: {
              transactionId: sellTxn.id,
              inventoryItemId: item.id,
              itemType: row.itemType ?? "card",
              cardName: row.cardName,
              cardId: row.cardId,
              series: row.series ?? "",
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
          displayId: group.displayId,
          total,
          smartpacFee: group.smartpacFee,
          lineCount: group.lines.length,
        });
        console.log(
          `Sell ${group.displayId} ${group.key}: S$${total.toFixed(2)}` +
            (group.smartpacFee ? ` (incl. mailer S$${group.smartpacFee})` : "")
        );
      }
    },
    { maxWait: 30000, timeout: 180000 }
  );

  const sellGrand = report.sells.reduce((s, x) => s + x.total, 0);
  const buyGrand = report.buys.reduce((s, x) => s + x.total, 0);
  console.log(`\nDate used: ${report.date}`);
  console.log(
    `Buyee revenue +S$${BUYEE_AMOUNT.toFixed(2)} (${BUYEE_SELL_ID}) | Buys S$${buyGrand.toFixed(2)} | Card sells S$${sellGrand.toFixed(2)}`
  );
  console.log(
    `Expected card sells: S$1006.00 (${LUFFY_SP_AMOUNT}+65+38+5+18; Luffy SP under ${LUFFY_SP_SELL_ID})`,
  );
  console.log(`Card sell difference: S$${(sellGrand - 1006).toFixed(2)}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
