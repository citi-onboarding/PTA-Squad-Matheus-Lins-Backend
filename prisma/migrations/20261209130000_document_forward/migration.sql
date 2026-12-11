-- CreateEnum
CREATE TYPE "ForwardDestination" AS ENUM ('FINANCE', 'MANAGER');

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "forwardNote" TEXT,
ADD COLUMN     "forwardedAt" TIMESTAMP(3),
ADD COLUMN     "forwardedByUserId" INTEGER,
ADD COLUMN     "forwardedTo" "ForwardDestination";

-- CreateIndex
CREATE INDEX "Document_forwardedTo_forwardedAt_idx" ON "Document"("forwardedTo", "forwardedAt");

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_forwardedByUserId_fkey" FOREIGN KEY ("forwardedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

