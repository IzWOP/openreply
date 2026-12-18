-- CreateTable
CREATE TABLE "BotMessage" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DmEcho" (
    "id" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DmEcho_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DmChat" (
    "id" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "humanRepliedAt" TIMESTAMP(3),
    "humanSource" TEXT,
    "historyCheckedAt" TIMESTAMP(3),
    "lastAutoDmAt" TIMESTAMP(3),
    "lastAutoDmMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DmChat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DmEcho_instagramAccountId_userId_idx" ON "DmEcho"("instagramAccountId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "DmChat_instagramAccountId_userId_key" ON "DmChat"("instagramAccountId", "userId");
