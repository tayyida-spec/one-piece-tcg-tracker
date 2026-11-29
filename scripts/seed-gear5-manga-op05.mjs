/**
 * Add OP05-119 Gear 5 SEC-SP (Comic Parallel / Manga) to inventory at S$8500 market.
 * Distinct from BC011 Gear 5 AA PSA9 slab (purchase S$128) and raw Gear 5 AA (SEC-star/AA).
 * Idempotent: upserts by identity key.
 * Usage: node --env-file=.env scripts/seed-gear5-manga-op05.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = process.env.WORKSPACE_INVITE_CODE ?? "three-hats-2026";
const SEED_TAG = "seed-gear5-manga-op05";

/** Matches existing manga naming: "Luffy Snakeman Manga", "Boa Hancock Manga", "Gear 5 AA". */
const CARD = {
  itemType: "card",
  cardName: "Gear 5 Manga",
  cardId: "OP05-119",
  series: "OP05",
  rarity: "SEC-SP",
  variant: "Manga",
  language: "JP",
  quantity: 1,
  currentMarketPrice: 8500,
  notes: `${SEED_TAG} — OP05-119 SEC-SP Comic Parallel; marked market S$8500`,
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

  const existing = await prisma.inventoryItem.findUnique({ where: whereUnique });
  const priceBefore =
    existing?.currentMarketPrice != null ? Number(existing.currentMarketPrice) : null;
  const marketChanged =
    existing == null ||
    existing.currentMarketPrice == null ||
    Math.abs(Number(existing.currentMarketPrice) - CARD.currentMarketPrice) > 0.0001;

  const item = await prisma.inventoryItem.upsert({
    where: whereUnique,
    create: {
      workspaceId: workspace.id,
      ...identity,
      cardName: CARD.cardName,
      quantity: CARD.quantity,
      status: "in_stock",
      currentMarketPrice: CARD.currentMarketPrice,
      marketPriceUpdatedAt: new Date(),
      notes: CARD.notes,
      // purchasePrice left null — cost unknown; not the BC011 S$128 PSA9 buy
    },
    update: {
      cardName: CARD.cardName,
      quantity: CARD.quantity,
      status: "in_stock",
      currentMarketPrice: CARD.currentMarketPrice,
      ...(marketChanged ? { marketPriceUpdatedAt: new Date() } : {}),
      notes: CARD.notes,
    },
  });

  // Sanity: confirm we did not touch the PSA9 slab or raw AA
  const siblings = await prisma.inventoryItem.findMany({
    where: {
      workspaceId: workspace.id,
      cardId: "OP05-119",
    },
    orderBy: [{ rarity: "asc" }, { variant: "asc" }],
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
        op05_119_siblings: siblings.map((s) => ({
          id: s.id,
          name: s.cardName,
          rarity: s.rarity,
          variant: s.variant,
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
