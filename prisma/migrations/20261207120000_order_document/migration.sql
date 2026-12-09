-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "documentId" INTEGER;

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "orderConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "orderConfirmedByUserId" INTEGER,
ADD COLUMN     "orderId" INTEGER;

-- CreateIndex
CREATE INDEX "OrderItem_documentId_idx" ON "OrderItem"("documentId");

-- CreateIndex
CREATE INDEX "Document_orderId_idx" ON "Document"("orderId");

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_orderConfirmedByUserId_fkey" FOREIGN KEY ("orderConfirmedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

