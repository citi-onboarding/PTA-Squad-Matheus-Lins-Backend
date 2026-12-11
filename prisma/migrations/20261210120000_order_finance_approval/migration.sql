-- F08 (US-008): forward a credit-blocked order to finance, approve, or refuse.
-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "financeDecisionAt" TIMESTAMP(3),
ADD COLUMN     "financeDecisionByUserId" INTEGER,
ADD COLUMN     "forwardJustification" TEXT,
ADD COLUMN     "refusalReason" TEXT;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_financeDecisionByUserId_fkey" FOREIGN KEY ("financeDecisionByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
