-- CreateEnum
CREATE TYPE "ChurnBand" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateTable
CREATE TABLE "ChurnRisk" (
    "id" SERIAL NOT NULL,
    "customerCode" TEXT NOT NULL,
    "calculatedAt" TIMESTAMP(3) NOT NULL,
    "probability" DOUBLE PRECISION NOT NULL,
    "band" "ChurnBand" NOT NULL,
    "mainReason" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChurnRisk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChurnContact" (
    "id" SERIAL NOT NULL,
    "customerCode" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "contactedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,

    CONSTRAINT "ChurnContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChurnRisk_customerCode_calculatedAt_key" ON "ChurnRisk"("customerCode", "calculatedAt");

-- CreateIndex
CREATE INDEX "ChurnContact_customerCode_contactedAt_idx" ON "ChurnContact"("customerCode", "contactedAt");

-- CreateIndex
CREATE INDEX "ChurnContact_userId_idx" ON "ChurnContact"("userId");

-- AddForeignKey
ALTER TABLE "ChurnRisk" ADD CONSTRAINT "ChurnRisk_customerCode_fkey" FOREIGN KEY ("customerCode") REFERENCES "Customer"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChurnContact" ADD CONSTRAINT "ChurnContact_customerCode_fkey" FOREIGN KEY ("customerCode") REFERENCES "Customer"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChurnContact" ADD CONSTRAINT "ChurnContact_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The churn model writes these rows directly (ADR 0001), so the database
-- rejects values the API could not serve.
ALTER TABLE "ChurnRisk" ADD CONSTRAINT "ChurnRisk_probability_range" CHECK ("probability" >= 0 AND "probability" <= 1);
ALTER TABLE "ChurnRisk" ADD CONSTRAINT "ChurnRisk_mainReason_not_blank" CHECK (btrim("mainReason") <> '');
ALTER TABLE "ChurnContact" ADD CONSTRAINT "ChurnContact_note_length" CHECK (char_length("note") <= 500);
