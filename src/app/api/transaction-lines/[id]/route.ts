import { NextResponse } from "next/server";
import { revalidateWorkspaceDataTags } from "@/lib/cache-revalidate";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { transactionLineEditSchema } from "@/lib/validations";
import { ensureUniqueImportKey } from "@/lib/transaction-import-key";
import { resolveDisplayIdAsync } from "@/lib/transaction-code-data";
import { recalcInventoryPurchasePrice } from "@/lib/inventory-cost-sync";
import { applyQuantityDelta } from "@/lib/inventory-service";
import { inventoryDeltasForLineEdit, quantityDeltaForType } from "@/lib/inventory-quantity";
import { parseApiDate, toIsoDateString } from "@/lib/date-format";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { workspaceId } = await requireUser();
    const { id } = await params;
    const body = await request.json();
    const parsed = transactionLineEditSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const existing = await prisma.transactionLine.findFirst({
      where: { id, transaction: { workspaceId } },
      include: { transaction: { include: { lines: true } } },
    });

    if (!existing) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const data = parsed.data;
    const isoDate = toIsoDateString(data.date);
    if (!isoDate) {
      return NextResponse.json({ error: "Invalid date — use DD/MM/YYYY" }, { status: 400 });
    }

    const itemType =
      data.itemType === "case" ? "sealed" : data.itemType === "card" ? "card" : data.itemType;

    const displayId = await resolveDisplayIdAsync(
      workspaceId,
      data.displayId,
      data.transactionType,
      itemType
    );

    const importKey = await ensureUniqueImportKey(
      workspaceId,
      displayId,
      isoDate,
      data.transactionType,
      prisma,
      existing.transactionId
    );

    const oldType = existing.transaction.transactionType;
    const newType = data.transactionType;
    const oldQty = Number(existing.quantity);
    const newQty = Number(data.quantity);
    const stockDeltas = inventoryDeltasForLineEdit({
      lines: existing.transaction.lines.map((line) => ({
        id: line.id,
        inventoryItemId: line.inventoryItemId,
        quantity: Number(line.quantity),
      })),
      editedLineId: existing.id,
      editedInventoryItemId: existing.inventoryItemId,
      oldType,
      newType,
      oldQty,
      newQty,
    });

    const line = await prisma.$transaction(async (tx) => {
      const updated = await tx.transactionLine.update({
        where: { id },
        data: {
          itemType,
          cardName: data.cardName,
          cardId: data.cardId,
          series: data.series ?? "",
          rarity: data.rarity ?? "",
          quantity: data.quantity,
          unitPrice: data.unitPrice,
          smartpacFee: data.smartpacFee ?? null,
          owner: data.owner ?? null,
          reimbursement: data.reimbursement ?? null,
          platform: data.platform ?? null,
          notes: data.notes ?? null,
          transaction: {
            update: {
              displayId,
              importKey,
              transactionType: data.transactionType,
              date: parseApiDate(isoDate),
            },
          },
        },
        include: { transaction: true },
      });

      for (const change of stockDeltas) {
        await applyQuantityDelta(change.inventoryItemId, change.delta, tx);
      }

      const priceIds = new Set<string>();
      if (existing.inventoryItemId) priceIds.add(existing.inventoryItemId);
      for (const change of stockDeltas) priceIds.add(change.inventoryItemId);
      for (const inventoryItemId of priceIds) {
        await recalcInventoryPurchasePrice(inventoryItemId, tx);
      }

      return updated;
    });

    revalidateWorkspaceDataTags(workspaceId);
    return NextResponse.json(line);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Update failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { workspaceId } = await requireUser();
    const { id } = await params;

    const existing = await prisma.transactionLine.findFirst({
      where: { id, transaction: { workspaceId } },
      include: { transaction: { include: { lines: true } } },
    });

    if (!existing) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const inventoryItemId = existing.inventoryItemId;
    const restore = inventoryItemId
      ? -quantityDeltaForType(existing.transaction.transactionType, Number(existing.quantity))
      : 0;

    await prisma.$transaction(async (tx) => {
      if (inventoryItemId && restore !== 0) {
        await applyQuantityDelta(inventoryItemId, restore, tx);
      }

      await tx.transactionLine.delete({ where: { id } });

      const remaining = await tx.transactionLine.count({
        where: { transactionId: existing.transactionId },
      });
      if (remaining === 0) {
        await tx.transaction.delete({ where: { id: existing.transactionId } });
      }

      if (inventoryItemId) {
        await recalcInventoryPurchasePrice(inventoryItemId, tx);
      }
    });

    revalidateWorkspaceDataTags(workspaceId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Delete failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
