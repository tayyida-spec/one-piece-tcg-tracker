import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const ws = await prisma.workspace.findFirst();
  if (!ws) throw new Error("No workspace");

  const bcSells = await prisma.transaction.findMany({
    where: { workspaceId: ws.id, transactionType: "sell", displayId: { startsWith: "BC" } },
    take: 8,
    include: { lines: { take: 3 } },
  });
  console.log(
    "bc sells",
    bcSells.length,
    JSON.stringify(
      bcSells.map((s) => ({
        id: s.displayId,
        notes: s.notes,
        lines: s.lines.map((l) => l.cardName),
      })),
      null,
      2
    )
  );

  const maxBc = await prisma.$queryRaw`
    SELECT MAX(CAST(SUBSTRING("displayId" FROM 3) AS INTEGER)) AS m
    FROM "Transaction"
    WHERE "workspaceId" = ${ws.id} AND "displayId" ~* '^BC[0-9]+$'
  `;
  const maxTxn = await prisma.$queryRaw`
    SELECT MAX(CAST(SUBSTRING("displayId" FROM 4) AS INTEGER)) AS m
    FROM "Transaction"
    WHERE "workspaceId" = ${ws.id} AND "displayId" ~* '^TXN[0-9]+$'
  `;
  console.log("maxBc", maxBc, "maxTxn", maxTxn);

  // PSA / slab style inventory
  const slabs = await prisma.inventoryItem.findMany({
    where: {
      workspaceId: ws.id,
      OR: [
        { condition: { contains: "PSA", mode: "insensitive" } },
        { cardName: { contains: "PSA", mode: "insensitive" } },
        { notes: { contains: "PSA", mode: "insensitive" } },
        { variant: { contains: "PSA", mode: "insensitive" } },
      ],
    },
    take: 10,
  });
  console.log(
    "slabs",
    slabs.map((s) => ({
      name: s.cardName,
      id: s.cardId,
      condition: s.condition,
      variant: s.variant,
      notes: s.notes,
      series: s.series,
    }))
  );

  const g5 = await prisma.inventoryItem.findMany({
    where: {
      workspaceId: ws.id,
      OR: [{ cardId: { contains: "OP05-119" } }, { cardName: { contains: "Gear 5", mode: "insensitive" } }],
    },
  });
  console.log(
    "g5 items",
    g5.map((s) => ({
      name: s.cardName,
      id: s.cardId,
      rarity: s.rarity,
      variant: s.variant,
      condition: s.condition,
      qty: Number(s.quantity),
      price: s.purchasePrice ? Number(s.purchasePrice) : null,
    }))
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
