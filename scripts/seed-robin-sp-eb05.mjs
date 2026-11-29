/**
 * Add EB05 Robin SP to inventory at S$1000 market.
 * Distinct from BC008 Robin SP (OP16 / OP-14, buy @$690).
 * Idempotent: upserts by identity key; does not overwrite purchasePrice.
 * Usage: node --env-file=.env scripts/seed-robin-sp-eb05.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";
const SEED_TAG = "seed-robin-sp-eb05";
const MARKET_PRICE = 1000;

/** Matches app SP naming: "Luffy SP", "Sabo SP". */
const CARD = {
  itemType: "card",
  cardName: "Robin SP",
  cardId: "Robin-SP",
  series: "EB05",
  rarity: "SP",
  variant: "",
  language: "JP",
  quantity: 1,
  currentMarketPrice: MARKET_PRICE,
  notes: `${SEED_TAG} — EB05 Robin SP; marked market S$${MARKET_PRICE}`,
};

async function main() {
  const workspace = await prisma.workspace.findUnique({ where: { inviteCode: INVITE } });
  if (!workspace) throw new Error(`Workspace not found for invite ${INVITE}`);

  const identity = {
    itemType: CARD.itemType,
    cardId: CARD.cardId,
    series: CARD.series,
    rarity: CARD.rarity,
    variant: CARD.variant,
    language: CARD.language,
  };

  const whereUnique = {
    workspaceId_itemType_cardId_series_rarity_variant_language: {
      workspaceId: workspace.id,
      ...identity,
    },
  };

  // BC008 = OP16 Robin SP (OP-14) @ S$690 — different physical card
  const bc008Robin = await prisma.inventoryItem.findFirst({
    where: {
      workspaceId: workspace.id,
      OR: [
        {
          transactionLines: {
            some: {
              transaction: { displayId: "BC008", workspaceId: workspace.id },
            },
          },
        },
        {
          cardId: "OP-14",
          rarity: { equals: "SP", mode: "insensitive" },
        },
      ],
    },
  });

  const existing = await prisma.inventoryItem.findUnique({ where: whereUnique });
  const priceBefore =
    existing?.currentMarketPrice != null ? Number(existing.currentMarketPrice) : null;
  const marketChanged =
    existing == null ||
    existing.currentMarketPrice == null ||
    Math.abs(Number(existing.currentMarketPrice) - CARD.currentMarketPrice) > 0.0001;

  // Keep existing qty if already stocked; only seed qty=1 on create
  const quantityOnCreate = CARD.quantity;
  const quantityOnUpdate =
    existing != null && Number(existing.quantity) > 0
      ? Number(existing.quantity)
      : CARD.quantity;

  const item = await prisma.inventoryItem.upsert({
    where: whereUnique,
    create: {
      workspaceId: workspace.id,
      ...identity,
      cardName: CARD.cardName,
      quantity: quantityOnCreate,
      status: "in_stock",
      currentMarketPrice: CARD.currentMarketPrice,
      marketPriceUpdatedAt: new Date(),
      notes: CARD.notes,
      // purchasePrice left null — cost unknown; not the BC008 OP16 @$690 buy
    },
    update: {
      cardName: CARD.cardName,
      quantity: quantityOnUpdate,
      status: "in_stock",
      currentMarketPrice: CARD.currentMarketPrice,
      ...(marketChanged ? { marketPriceUpdatedAt: new Date() } : {}),
      notes: CARD.notes,
      // do not touch purchasePrice
    },
  });

  const robinSiblings = await prisma.inventoryItem.findMany({
    where: {
      workspaceId: workspace.id,
      OR: [
        { cardName: { contains: "Robin", mode: "insensitive" } },
        { cardId: { contains: "Robin", mode: "insensitive" } },
        { cardId: "OP-14" },
      ],
    },
    orderBy: [{ series: "asc" }, { rarity: "asc" }],
  });

  const priceAfter =
    item.currentMarketPrice != null ? Number(item.currentMarketPrice) : null;

  console.log(
    JSON.stringify(
      {
        action: existing ? "updated" : "created",
        id: item.id,
        cardName: item.cardName,
        cardId: item.cardId,
        series: item.series,
        rarity: item.rarity,
        variant: item.variant,
        status: item.status,
        quantity: Number(item.quantity),
        purchasePrice: item.purchasePrice != null ? Number(item.purchasePrice) : null,
        currentMarketPrice: priceAfter,
        marketPriceBefore: priceBefore,
        marketPriceAfter: priceAfter,
        notes: item.notes,
        relationToBc008: {
          samePhysicalCard: false,
          reason: "BC008 is OP16 Robin SP (OP-14) buy @$690; this row is EB05 Robin SP",
          bc008Inventory: bc008Robin
            ? {
                id: bc008Robin.id,
                cardName: bc008Robin.cardName,
                cardId: bc008Robin.cardId,
                series: bc008Robin.series,
                rarity: bc008Robin.rarity,
                purchase:
                  bc008Robin.purchasePrice != null
                    ? Number(bc008Robin.purchasePrice)
                    : null,
                market:
                  bc008Robin.currentMarketPrice != null
                    ? Number(bc008Robin.currentMarketPrice)
                    : null,
              }
            : null,
        },
        robin_siblings: robinSiblings.map((s) => ({
          id: s.id,
          name: s.cardName,
          cardId: s.cardId,
          series: s.series,
          rarity: s.rarity,
          qty: Number(s.quantity),
          purchase: s.purchasePrice != null ? Number(s.purchasePrice) : null,
          market: s.currentMarketPrice != null ? Number(s.currentMarketPrice) : null,
        })),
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
