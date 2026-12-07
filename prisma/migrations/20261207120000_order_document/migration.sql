-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "documentId" INTEGER;

-- CreateIndex
CREATE INDEX "Order_documentId_idx" ON "Order"("documentId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
