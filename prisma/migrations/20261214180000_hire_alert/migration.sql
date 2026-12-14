-- AlterTable
ALTER TABLE "Automation" ADD COLUMN "hireAlertEmails" TEXT[] NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "LeadAlert" (
    "id" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LeadAlert_dedupeKey_key" ON "LeadAlert"("dedupeKey");

-- CreateIndex
CREATE INDEX "LeadAlert_automationId_idx" ON "LeadAlert"("automationId");
