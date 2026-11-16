/** Inventory quantity change applied when a transaction line is created. */
export function quantityDeltaForType(type: string, qty: number): number {
  switch (type) {
    case "buy":
      return qty;
    case "sell":
    case "gift":
      return -qty;
    case "trade":
      return 0;
    default:
      return qty;
  }
}

/** How much to add to stock when a line's type and quantity change. */
export function inventoryAdjustment(
  oldType: string,
  oldQty: number,
  newType: string,
  newQty: number
): number {
  return quantityDeltaForType(newType, newQty) - quantityDeltaForType(oldType, oldQty);
}

export type InventoryQtyLine = {
  id: string;
  inventoryItemId: string | null;
  quantity: number;
};

/**
 * Stock deltas for a transaction-log edit.
 * Transaction type lives on the parent, so changing it retypes every line.
 */
export function inventoryDeltasForLineEdit(args: {
  lines: InventoryQtyLine[];
  editedLineId: string;
  editedInventoryItemId: string | null;
  oldType: string;
  newType: string;
  oldQty: number;
  newQty: number;
}): { inventoryItemId: string; delta: number }[] {
  const { lines, editedLineId, editedInventoryItemId, oldType, newType, oldQty, newQty } = args;
  const deltas: { inventoryItemId: string; delta: number }[] = [];

  if (oldType !== newType) {
    const seenEdited = lines.some((line) => line.id === editedLineId);
    for (const line of lines) {
      if (!line.inventoryItemId) continue;
      const prevQty = line.quantity;
      const nextQty = line.id === editedLineId ? newQty : prevQty;
      const delta = inventoryAdjustment(oldType, prevQty, newType, nextQty);
      if (delta !== 0) deltas.push({ inventoryItemId: line.inventoryItemId, delta });
    }
    if (!seenEdited && editedInventoryItemId) {
      const delta = inventoryAdjustment(oldType, oldQty, newType, newQty);
      if (delta !== 0) deltas.push({ inventoryItemId: editedInventoryItemId, delta });
    }
    return deltas;
  }

  const delta = inventoryAdjustment(oldType, oldQty, newType, newQty);
  if (delta !== 0 && editedInventoryItemId) {
    deltas.push({ inventoryItemId: editedInventoryItemId, delta });
  }
  return deltas;
}
