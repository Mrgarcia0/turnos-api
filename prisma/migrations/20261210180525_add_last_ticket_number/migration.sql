-- AlterTable
ALTER TABLE "queues" ADD COLUMN     "lastTicketNumber" INTEGER NOT NULL DEFAULT 0;

-- Backfill: each existing queue keeps handing out numbers, so it must resume
-- right after the highest ticket it has already issued (0 when it has none).
UPDATE "queues"
SET "lastTicketNumber" = COALESCE(
  (SELECT MAX("number") FROM "tickets" WHERE "tickets"."queueId" = "queues"."id"),
  0
);
