ALTER TABLE "Order"
ADD COLUMN "dispatchAttemptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "dispatchNextAttemptAt" TIMESTAMP(3);

CREATE INDEX "Order_status_paymentStatus_dispatchNextAttemptAt_idx"
ON "Order"("status", "paymentStatus", "dispatchNextAttemptAt");

ALTER TABLE "Order"
ADD CONSTRAINT "Order_dispatchAttemptCount_nonnegative"
CHECK ("dispatchAttemptCount" >= 0);
