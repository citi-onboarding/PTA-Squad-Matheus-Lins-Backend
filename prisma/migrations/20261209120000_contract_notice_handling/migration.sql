-- F22 / US-022 (task #39): who handled a contract notice, and when, for one
-- notice deadline. Additive: no existing table changes.
-- CreateTable
CREATE TABLE "ContractNoticeHandling" (
    "id" SERIAL NOT NULL,
    "contractId" INTEGER NOT NULL,
    "noticeDeadline" DATE NOT NULL,
    "handledByUserId" INTEGER NOT NULL,
    "handledAt" TIMESTAMP(3) NOT NULL,
    "note" VARCHAR(500),

    CONSTRAINT "ContractNoticeHandling_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContractNoticeHandling_contractId_noticeDeadline_key" ON "ContractNoticeHandling"("contractId", "noticeDeadline");

-- AddForeignKey
ALTER TABLE "ContractNoticeHandling" ADD CONSTRAINT "ContractNoticeHandling_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractNoticeHandling" ADD CONSTRAINT "ContractNoticeHandling_handledByUserId_fkey" FOREIGN KEY ("handledByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
