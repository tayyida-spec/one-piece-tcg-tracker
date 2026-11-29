import { prisma } from "@/lib/prisma";
import type { InventoryRow } from "@/components/inventory-table";

/** Prefer BC buy tags; fall back to any BC displayId linked to this inventory row. */
function resolveBcTag(
  lines: {
    transaction: { displayId: string; transactionType: string };
  }[]
): string | null {
  if (!lines.length) return null;
  const buys = lines.filter((l) => l.transaction.transactionType.toLowerCase() === "buy");
  const pool = buys.length ? buys : lines;
  const ids = [...new Set(pool.map((l) => l.transaction.displayId))];
  ids.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return ids.join(", ");
}

async function loadInventoryRows(workspaceId: string): Promise<InventoryRow[]> {
  const items = await prisma.inventoryItem.findMany({
    where: { workspaceId },
    orderBy: [{ status: "asc" }, { cardName: "asc" }],
    select: {
      id: true,
      itemType: true,
      cardName: true,
      cardId: true,
      series: true,
      rarity: true,
      language: true,
      variant: true,
      condition: true,
      quantity: true,
      location: true,
      purchasePrice: true,
      currentMarketPrice: true,
      owner: true,
      status: true,
      notes: true,
      transactionLines: {
        where: {
          transaction: {
            displayId: { startsWith: "BC", mode: "insensitive" },
          },
        },
        select: {
          transaction: {
            select: { displayId: true, transactionType: true },
          },
        },
      },
    },
  });

  const rows = items.map((item) => ({
    id: item.id,
    bcTag: resolveBcTag(item.transactionLines),
    itemType: item.itemType,
    cardName: item.cardName,
    cardId: item.cardId,
    series: item.series,
    rarity: item.rarity,
    language: item.language,
    variant: item.variant,
    condition: item.condition,
    quantity: Number(item.quantity),
    location: item.location,
    purchasePrice: Number(item.purchasePrice ?? 0),
    currentMarketPrice: Number(item.currentMarketPrice ?? 0),
    owner: item.owner,
    status: item.status,
    notes: item.notes,
  }));

  // Keep dashboard feel: BC-tagged first (numeric), then the rest.
  rows.sort((a, b) => {
    if (a.bcTag && b.bcTag) {
      return a.bcTag.localeCompare(b.bcTag, undefined, { numeric: true });
    }
    if (a.bcTag) return -1;
    if (b.bcTag) return 1;
    return a.cardName.localeCompare(b.cardName);
  });

  return rows;
}

export { loadInventoryRows };
