import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const DRY = process.argv.includes("--dry-run");

async function main() {
  const ws = await prisma.workspace.findFirst({ orderBy: { createdAt: "asc" } });
  if (!ws) throw new Error("No workspace");

  const inv = await prisma.inventoryItem.findMany({
    where: { workspaceId: ws.id },
    select: {
      id: true,
      cardName: true,
      cardId: true,
      series: true,
      rarity: true,
      variant: true,
      status: true,
      quantity: true,
      itemType: true,
      currentMarketPrice: true,
    },
  });

  const lines = await prisma.transactionLine.findMany({
    where: { transaction: { workspaceId: ws.id } },
    select: {
      inventoryItemId: true,
      cardName: true,
      transaction: { select: { displayId: true, transactionType: true } },
    },
  });

  const bcInvIds = new Set();
  const nonBcInvIds = new Set();
  for (const l of lines) {
    if (!l.inventoryItemId) continue;
    const id = l.transaction.displayId || "";
    if (/^BC/i.test(id)) bcInvIds.add(l.inventoryItemId);
    else nonBcInvIds.add(l.inventoryItemId);
  }

  // Keep: any inventory linked to a BC* transaction (even if also linked to TXN).
  // Soft-remove: everything else (TXN-only pulls, sealed cases, unlinked placeholders).
  const keep = inv.filter((i) => bcInvIds.has(i.id));
  const remove = inv.filter((i) => !bcInvIds.has(i.id));

  console.log(
    JSON.stringify(
      {
        dryRun: DRY,
        total: inv.length,
        keepCount: keep.length,
        removeCount: remove.length,
        keep: keep.map((i) => ({
          id: i.id,
          name: i.cardName,
          series: i.series,
          rarity: i.rarity,
          variant: i.variant,
          qty: Number(i.quantity),
          status: i.status,
          market: i.currentMarketPrice != null ? Number(i.currentMarketPrice) : null,
        })),
        removeSample: remove.slice(0, 25).map((i) => ({
          name: i.cardName,
          series: i.series,
          type: i.itemType,
          qty: Number(i.quantity),
          status: i.status,
        })),
      },
      null,
      2
    )
  );

  if (DRY) {
    console.log("Dry run only — no changes.");
    return;
  }

  // Soft reset: unlink non-BC inventory from lines, then delete the items.
  // SetNull on inventoryItemId keeps transaction history intact.
  const removeIds = remove.map((i) => i.id);
  if (removeIds.length === 0) {
    console.log("Nothing to remove.");
    return;
  }

  const unlinked = await prisma.transactionLine.updateMany({
    where: { inventoryItemId: { in: removeIds } },
    data: { inventoryItemId: null },
  });

  const deleted = await prisma.inventoryItem.deleteMany({
    where: { id: { in: removeIds }, workspaceId: ws.id },
  });

  const remaining = await prisma.inventoryItem.count({ where: { workspaceId: ws.id } });
  console.log(
    JSON.stringify(
      {
        unlinkedLines: unlinked.count,
        deletedInventory: deleted.count,
        remainingInventory: remaining,
      },
      null,
      2
    )
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
