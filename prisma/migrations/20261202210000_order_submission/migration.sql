ALTER TABLE "Order"
    ADD COLUMN "submissionPayload" TEXT,
    ADD COLUMN "submissionStartedAt" TIMESTAMP(3),
    ADD COLUMN "submissionRefused" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "draftRevision" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "priceReview" JSONB;
