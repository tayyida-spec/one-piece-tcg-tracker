import assert from "node:assert/strict";
import test from "node:test";
import {
  inventoryAdjustment,
  inventoryDeltasForLineEdit,
  quantityDeltaForType,
} from "./inventory-quantity.ts";

test("buy, sell, gift, and trade move stock the same way creates do", () => {
  assert.equal(quantityDeltaForType("buy", 4), 4);
  assert.equal(quantityDeltaForType("sell", 2), -2);
  assert.equal(quantityDeltaForType("gift", 1), -1);
  assert.equal(quantityDeltaForType("trade", 3), 0);
  assert.equal(quantityDeltaForType("adjustment", 5), 5);
});

test("editing a buy quantity removes the extra units from stock", () => {
  assert.equal(inventoryAdjustment("buy", 4, "buy", 1), -3);
});

test("editing a sell quantity takes the additional units out of stock", () => {
  assert.equal(inventoryAdjustment("sell", 1, "sell", 3), -2);
});

test("turning a buy into a sell reverses the purchase and applies the sale", () => {
  assert.equal(inventoryAdjustment("buy", 4, "sell", 4), -8);
});

test("deleting a line restores the quantity that create applied", () => {
  assert.equal(-quantityDeltaForType("sell", 2), 2);
  assert.equal(-quantityDeltaForType("buy", 4), -4);
  assert.equal(-quantityDeltaForType("adjustment", 5), -5);
  assert.ok(-quantityDeltaForType("trade", 2) === 0);
});

test("changing the parent type updates every line, including siblings", () => {
  const deltas = inventoryDeltasForLineEdit({
    lines: [
      { id: "a", inventoryItemId: "item-a", quantity: 2 },
      { id: "b", inventoryItemId: "item-b", quantity: 1 },
    ],
    editedLineId: "a",
    editedInventoryItemId: "item-a",
    oldType: "buy",
    newType: "sell",
    oldQty: 2,
    newQty: 2,
  });

  assert.deepEqual(deltas, [
    { inventoryItemId: "item-a", delta: -4 },
    { inventoryItemId: "item-b", delta: -2 },
  ]);
});

test("a quantity-only edit does not touch sibling lines", () => {
  const deltas = inventoryDeltasForLineEdit({
    lines: [
      { id: "a", inventoryItemId: "item-a", quantity: 4 },
      { id: "b", inventoryItemId: "item-b", quantity: 1 },
    ],
    editedLineId: "a",
    editedInventoryItemId: "item-a",
    oldType: "buy",
    newType: "buy",
    oldQty: 4,
    newQty: 1,
  });

  assert.deepEqual(deltas, [{ inventoryItemId: "item-a", delta: -3 }]);
});
