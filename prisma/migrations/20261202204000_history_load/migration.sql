-- CreateEnum
CREATE TYPE "HistoryLoadFile" AS ENUM ('CUSTOMERS', 'RECEIVABLES');

-- CreateEnum
CREATE TYPE "IssueTreatment" AS ENUM ('DISCARDED', 'CORRECTED', 'PENDING');

-- CreateEnum
CREATE TYPE "CustomerMatchMethod" AS ENUM ('EXACT_CODE', 'COMPANY_NAME');

-- AlterTable
ALTER TABLE "Receivable" ADD COLUMN     "legacyOrderNumber" INTEGER,
ADD COLUMN     "legacyRowText" TEXT;

-- AlterTable
ALTER TABLE "SyncRun" ADD COLUMN     "itemsDiscarded" INTEGER,
ADD COLUMN     "itemsLoaded" INTEGER,
ADD COLUMN     "itemsPending" INTEGER;

-- CreateTable
CREATE TABLE "HistoryLoadIssue" (
    "id" SERIAL NOT NULL,
    "file" "HistoryLoadFile" NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "treatment" "IssueTreatment" NOT NULL,
    "reason" TEXT NOT NULL,
    "originalValue" TEXT,
    "correctedValue" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HistoryLoadIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegacyCustomerMapping" (
    "id" SERIAL NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "legacyCode" TEXT,
    "legacyName" TEXT,
    "customerCode" TEXT NOT NULL,
    "method" "CustomerMatchMethod" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LegacyCustomerMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HistoryLoadIssue_file_rowNumber_reason_key" ON "HistoryLoadIssue"("file", "rowNumber", "reason");

-- CreateIndex
CREATE UNIQUE INDEX "LegacyCustomerMapping_rowNumber_key" ON "LegacyCustomerMapping"("rowNumber");

-- CreateIndex
CREATE INDEX "LegacyCustomerMapping_customerCode_idx" ON "LegacyCustomerMapping"("customerCode");

-- AddForeignKey
ALTER TABLE "LegacyCustomerMapping" ADD CONSTRAINT "LegacyCustomerMapping_customerCode_fkey" FOREIGN KEY ("customerCode") REFERENCES "Customer"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

