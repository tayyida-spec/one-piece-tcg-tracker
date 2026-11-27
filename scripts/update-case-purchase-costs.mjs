/**
 * Update / create sealed case purchase costs:
 * - TXN003 OP17: 2 cases @ S$4100 total → unit S$2050
 * - TXN004 EB05: verify S$1150; notes reflect ripping EB05; fix inventory avg cost
 * - TXN005 OP18: create 2 cases @ S$1975 total → unit S$987.50 (if missing)
 *
 * Idempotent. Usage: node scripts/update-case-purchase-costs.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";

function round2(n) {
  return Math.round(n * 100) / 100;
}

function buildImportKey(displayId, date, transactionType, suffix = 1) {
  const datePart = date.toISOString().slice(0, 10);
  const base = `${displayId.trim()}|${datePart}|${transactionType.trim().toLowerCase()}`;
  return suffix <= 1 ? base : `${base}#${suffix}`;
}

const OP17 = {
  displayId: "TXN003",
  importKey: "TXN003|2026-08-23|buy",
  qty: 2,
  totalCost: 4100,
  get unitPrice() {
    return round2(this.totalCost / this.qty);
  },
  txnNotes: "2 cases OP17 — S$4100 total",
  lineNotes: "S$4100 total / 2 cases",
};

const EB05 = {
  displayId: "TXN004",
  importKey: "TXN004|2026-11-27|buy",
  qty: 1,
  totalCost: 1150,
  get unitPrice() {
    return round2(this.totalCost / this.qty);
  },
  txnNotes: "seed-nov-entries — jas low; we ripped EB05",
  lineNotes: "jas low; ripped EB05",
};

const OP18 = {
  displayId: "TXN005",
  date: new Date("2026-11-27T00:00:00.000Z"),
  batchLabel: "OP18 case",
  qty: 2,
  totalCost: 1975,
  get unitPrice() {
    return round2(this.totalCost / this.qty);
  },
  get importKey() {
    return buildImportKey(this.displayId, this.date, "buy");
  },
  txnNotes: "2 cases OP18 — S$1975 total",
  lineNotes: "S$1975 total / 2 cases",
  sealedIdentity: {
    itemType: "sealed",
    cardId: "OP18",
    series: "OP18",
    rarity: "",
    variant: "",
    language: "JP",
  },
  cardName: "OP-18 Case",
};

async function recalcPurchasePrice(tx, inventoryItemId) {
  const buyLines = await tx.transactionLine.findMany({
    where: {
      inventoryItemId,
      transaction: { transactionType: "buy" },
    },
    select: { quantity: true, unitPrice: true },
  });

  let purchasePrice = null;
  let totalQty = 0;
  let totalCost = 0;
  for (const line of buyLines) {
    const qty = Number(line.quantity);
    if (qty <= 0) continue;
    totalQty += qty;
    totalCost += qty * Number(line.unitPrice);
  }
  if (totalQty > 0) purchasePrice = round2(totalCost / totalQty);

  return tx.inventoryItem.update({
    where: { id: inventoryItemId },
    data: { purchasePrice },
  });
}

function money(n) {
  return `S$${Number(n).toFixed(2)}`;
}

async function updateOp17(tx, workspaceId) {
  const buy = await tx.transaction.findFirst({
    where: { workspaceId, importKey: OP17.importKey },
    include: { lines: true },
  });
  if (!buy) throw new Error(`Missing ${OP17.displayId} buy (${OP17.importKey})`);

  const line =
    buy.lines.find((l) => l.itemType === "sealed" && l.cardId === "OP17") ?? buy.lines[0];
  if (!line) throw new Error(`${OP17.displayId} buy has no lines`);

  const before = {
    txnNotes: buy.notes,
    qty: Number(line.quantity),
    unitPrice: Number(line.unitPrice),
    lineTotal: Number(line.quantity) * Number(line.unitPrice),
    lineNotes: line.notes,
  };

  await tx.transaction.update({
    where: { id: buy.id },
    data: { notes: OP17.txnNotes },
  });
  await tx.transactionLine.update({
    where: { id: line.id },
    data: {
      quantity: OP17.qty,
      unitPrice: OP17.unitPrice,
      notes: OP17.lineNotes,
    },
  });

  let invBefore = null;
  let invAfter = null;
  if (line.inventoryItemId) {
    const inv = await tx.inventoryItem.findUniqueOrThrow({ where: { id: line.inventoryItemId } });
    invBefore = {
      qty: Number(inv.quantity),
      purchasePrice: inv.purchasePrice != null ? Number(inv.purchasePrice) : null,
    };
    invAfter = await recalcPurchasePrice(tx, line.inventoryItemId);
  }

  return {
    displayId: OP17.displayId,
    txnId: buy.id,
    before,
    after: {
      txnNotes: OP17.txnNotes,
      qty: OP17.qty,
      unitPrice: OP17.unitPrice,
      lineTotal: OP17.totalCost,
      lineNotes: OP17.lineNotes,
    },
    inventory: {
      id: line.inventoryItemId,
      before: invBefore,
      after: invAfter
        ? {
            qty: Number(invAfter.quantity),
            purchasePrice:
              invAfter.purchasePrice != null ? Number(invAfter.purchasePrice) : null,
          }
        : null,
    },
  };
}

async function updateEb05(tx, workspaceId) {
  const buy = await tx.transaction.findFirst({
    where: {
      workspaceId,
      OR: [{ importKey: EB05.importKey }, { displayId: EB05.displayId, transactionType: "buy" }],
    },
    include: { lines: true },
    orderBy: { date: "asc" },
  });
  if (!buy) throw new Error(`Missing ${EB05.displayId} buy`);

  const line =
    buy.lines.find((l) => l.itemType === "sealed" && (l.cardId === "EB05" || l.series === "EB05")) ??
    buy.lines[0];
  if (!line) throw new Error(`${EB05.displayId} buy has no lines`);

  const before = {
    txnNotes: buy.notes,
    qty: Number(line.quantity),
    unitPrice: Number(line.unitPrice),
    lineTotal: Number(line.quantity) * Number(line.unitPrice),
    lineNotes: line.notes,
  };

  await tx.transaction.update({
    where: { id: buy.id },
    data: { notes: EB05.txnNotes, batchLabel: buy.batchLabel ?? "EB05 case" },
  });
  await tx.transactionLine.update({
    where: { id: line.id },
    data: {
      quantity: EB05.qty,
      unitPrice: EB05.unitPrice,
      notes: EB05.lineNotes,
    },
  });

  let invBefore = null;
  let invAfter = null;
  if (line.inventoryItemId) {
    const inv = await tx.inventoryItem.findUniqueOrThrow({ where: { id: line.inventoryItemId } });
    invBefore = {
      qty: Number(inv.quantity),
      purchasePrice: inv.purchasePrice != null ? Number(inv.purchasePrice) : null,
      notes: inv.notes,
    };
    await tx.inventoryItem.update({
      where: { id: line.inventoryItemId },
      data: { notes: EB05.lineNotes },
    });
    invAfter = await recalcPurchasePrice(tx, line.inventoryItemId);
  }

  return {
    displayId: EB05.displayId,
    txnId: buy.id,
    before,
    after: {
      txnNotes: EB05.txnNotes,
      qty: EB05.qty,
      unitPrice: EB05.unitPrice,
      lineTotal: EB05.totalCost,
      lineNotes: EB05.lineNotes,
    },
    inventory: {
      id: line.inventoryItemId,
      before: invBefore,
      after: invAfter
        ? {
            qty: Number(invAfter.quantity),
            purchasePrice:
              invAfter.purchasePrice != null ? Number(invAfter.purchasePrice) : null,
            notes: EB05.lineNotes,
          }
        : null,
    },
  };
}

async function upsertOp18(tx, workspaceId) {
  const existing = await tx.transaction.findFirst({
    where: {
      workspaceId,
      OR: [{ importKey: OP18.importKey }, { displayId: OP18.displayId, transactionType: "buy" }],
    },
    include: { lines: true },
  });

  let sealedItem = await tx.inventoryItem.findUnique({
    where: {
      workspaceId_itemType_cardId_series_rarity_variant_language: {
        workspaceId,
        ...OP18.sealedIdentity,
      },
    },
  });

  if (existing) {
    const line =
      existing.lines.find((l) => l.itemType === "sealed" && l.cardId === "OP18") ??
      existing.lines[0];
    if (!line) throw new Error(`${OP18.displayId} buy has no lines`);

    const before = {
      txnNotes: existing.notes,
      qty: Number(line.quantity),
      unitPrice: Number(line.unitPrice),
      lineTotal: Number(line.quantity) * Number(line.unitPrice),
      lineNotes: line.notes,
      created: false,
    };

    const prevQty = Number(line.quantity);
    const qtyDelta = OP18.qty - prevQty;

    await tx.transaction.update({
      where: { id: existing.id },
      data: {
        notes: OP18.txnNotes,
        batchLabel: OP18.batchLabel,
        date: OP18.date,
      },
    });
    await tx.transactionLine.update({
      where: { id: line.id },
      data: {
        quantity: OP18.qty,
        unitPrice: OP18.unitPrice,
        notes: OP18.lineNotes,
        cardName: OP18.cardName,
        cardId: OP18.sealedIdentity.cardId,
        series: OP18.sealedIdentity.series,
        itemType: "sealed",
      },
    });

    let invBefore = null;
    let invAfter = null;
    const itemId = line.inventoryItemId ?? sealedItem?.id;
    if (itemId) {
      const inv = await tx.inventoryItem.findUniqueOrThrow({ where: { id: itemId } });
      invBefore = {
        qty: Number(inv.quantity),
        purchasePrice: inv.purchasePrice != null ? Number(inv.purchasePrice) : null,
      };
      if (qtyDelta !== 0) {
        const nextQty = Math.max(0, Number(inv.quantity) + qtyDelta);
        await tx.inventoryItem.update({
          where: { id: itemId },
          data: { quantity: nextQty, status: nextQty <= 0 ? "sold_out" : "in_stock" },
        });
      }
      invAfter = await recalcPurchasePrice(tx, itemId);
    }

    return {
      displayId: OP18.displayId,
      txnId: existing.id,
      created: false,
      before,
      after: {
        txnNotes: OP18.txnNotes,
        qty: OP18.qty,
        unitPrice: OP18.unitPrice,
        lineTotal: OP18.totalCost,
        lineNotes: OP18.lineNotes,
      },
      inventory: {
        id: itemId ?? null,
        before: invBefore,
        after: invAfter
          ? {
              qty: Number(invAfter.quantity),
              purchasePrice:
                invAfter.purchasePrice != null ? Number(invAfter.purchasePrice) : null,
            }
          : null,
      },
    };
  }

  // Create path
  if (!sealedItem) {
    sealedItem = await tx.inventoryItem.create({
      data: {
        workspaceId,
        ...OP18.sealedIdentity,
        cardName: OP18.cardName,
        quantity: 0,
        purchasePrice: null,
        status: "in_stock",
      },
    });
  }

  const invBefore = {
    qty: Number(sealedItem.quantity),
    purchasePrice: sealedItem.purchasePrice != null ? Number(sealedItem.purchasePrice) : null,
  };

  const buyTxn = await tx.transaction.create({
    data: {
      workspaceId,
      displayId: OP18.displayId,
      importKey: OP18.importKey,
      batchLabel: OP18.batchLabel,
      transactionType: "buy",
      date: OP18.date,
      currency: "SGD",
      notes: OP18.txnNotes,
    },
  });

  await tx.transactionLine.create({
    data: {
      transactionId: buyTxn.id,
      inventoryItemId: sealedItem.id,
      itemType: "sealed",
      cardName: OP18.cardName,
      cardId: OP18.sealedIdentity.cardId,
      series: OP18.sealedIdentity.series,
      rarity: "",
      variant: "",
      quantity: OP18.qty,
      unitPrice: OP18.unitPrice,
      notes: OP18.lineNotes,
    },
  });

  const nextQty = Number(sealedItem.quantity) + OP18.qty;
  await tx.inventoryItem.update({
    where: { id: sealedItem.id },
    data: { quantity: nextQty, status: "in_stock" },
  });
  const invAfter = await recalcPurchasePrice(tx, sealedItem.id);

  return {
    displayId: OP18.displayId,
    txnId: buyTxn.id,
    created: true,
    before: { txnNotes: null, qty: 0, unitPrice: 0, lineTotal: 0, lineNotes: null },
    after: {
      txnNotes: OP18.txnNotes,
      qty: OP18.qty,
      unitPrice: OP18.unitPrice,
      lineTotal: OP18.totalCost,
      lineNotes: OP18.lineNotes,
    },
    inventory: {
      id: sealedItem.id,
      before: invBefore,
      after: {
        qty: Number(invAfter.quantity),
        purchasePrice: invAfter.purchasePrice != null ? Number(invAfter.purchasePrice) : null,
      },
    },
  };
}

function printReport(label, report) {
  console.log(`\n=== ${label} ===`);
  console.log(`displayId: ${report.displayId}`);
  console.log(`txn id: ${report.txnId}${report.created ? " (created)" : ""}`);
  console.log(
    `line: qty ${report.before.qty} @ ${money(report.before.unitPrice)} (total ${money(report.before.lineTotal)})` +
      ` → qty ${report.after.qty} @ ${money(report.after.unitPrice)} (total ${money(report.after.lineTotal)})`,
  );
  console.log(`txn notes: ${JSON.stringify(report.before.txnNotes)} → ${JSON.stringify(report.after.txnNotes)}`);
  if (report.inventory?.before || report.inventory?.after) {
    const b = report.inventory.before;
    const a = report.inventory.after;
    console.log(
      `inventory ${report.inventory.id}: qty ${b?.qty ?? "n/a"} purchasePrice ${b?.purchasePrice != null ? money(b.purchasePrice) : "null"}` +
        ` → qty ${a?.qty ?? "n/a"} purchasePrice ${a?.purchasePrice != null ? money(a.purchasePrice) : "null"}`,
    );
  }
}

async function main() {
  const workspace = await prisma.workspace.findUnique({ where: { inviteCode: INVITE } });
  if (!workspace) {
    console.error(`Workspace "${INVITE}" not found.`);
    process.exit(1);
  }

  console.log(`Workspace: ${workspace.name} (${workspace.id})`);
  console.log(
    `Targets: OP17 ${money(OP17.totalCost)}/${OP17.qty}=${money(OP17.unitPrice)} | ` +
      `EB05 ${money(EB05.totalCost)} | OP18 ${money(OP18.totalCost)}/${OP18.qty}=${money(OP18.unitPrice)}`,
  );

  const results = await prisma.$transaction(
    async (tx) => {
      const op17 = await updateOp17(tx, workspace.id);
      const eb05 = await updateEb05(tx, workspace.id);
      const op18 = await upsertOp18(tx, workspace.id);
      return { op17, eb05, op18 };
    },
    { maxWait: 30000, timeout: 120000 },
  );

  printReport("TXN003 OP17", results.op17);
  printReport("TXN004 EB05", results.eb05);
  printReport("TXN005 OP18", results.op18);
  console.log("\nDone.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
