-- CreateEnum
CREATE TYPE "LegacyOrderStatus" AS ENUM ('INVOICED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "HistoryLoadFile" ADD VALUE 'ORDERS';

-- CreateTable
CREATE TABLE "LegacyOrderLine" (
    "id" SERIAL NOT NULL,
    "orderNumber" INTEGER NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "orderedAt" TIMESTAMP(3) NOT NULL,
    "customerCode" TEXT NOT NULL,
    "sellerCode" TEXT NOT NULL,
    "legacySellerName" TEXT,
    "productCode" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "status" "LegacyOrderStatus" NOT NULL,
    "rowText" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LegacyOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LegacyOrderLine_customerCode_idx" ON "LegacyOrderLine"("customerCode");

-- CreateIndex
CREATE INDEX "LegacyOrderLine_orderedAt_idx" ON "LegacyOrderLine"("orderedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LegacyOrderLine_orderNumber_productCode_key" ON "LegacyOrderLine"("orderNumber", "productCode");

-- AddForeignKey
ALTER TABLE "LegacyOrderLine" ADD CONSTRAINT "LegacyOrderLine_customerCode_fkey" FOREIGN KEY ("customerCode") REFERENCES "Customer"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegacyOrderLine" ADD CONSTRAINT "LegacyOrderLine_productCode_fkey" FOREIGN KEY ("productCode") REFERENCES "Product"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

