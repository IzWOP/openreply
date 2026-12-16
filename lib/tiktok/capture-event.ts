import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";

/**
 * Record-only step for TikTok: keep the raw events from a test account so the
 * bot can be built on what TikTok really sends. Nothing is answered.
 *
 * Off unless TIKTOK_CAPTURE_ACCOUNT_IDS lists the Zernio account id. Only list
 * a test account: the events hold people's private messages. The daily
 * refresh-tokens cron deletes them after 14 days.
 */
const KEEP_DAYS = 14;

export async function captureTikTokEvent(input: {
  workspaceId: string;
  accountId: string;
  eventId: string;
  payload: unknown;
}): Promise<boolean> {
  const listed = (process.env.TIKTOK_CAPTURE_ACCOUNT_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (!listed.includes(input.accountId)) return false;

  try {
    await prisma.webhookEvent.create({
      data: {
        // Zernio redelivers: its event id is the key, so each is kept once.
        id: `tiktok:${input.eventId}`,
        workspaceId: input.workspaceId,
        object: "tiktok",
        payload: input.payload as Prisma.InputJsonValue,
        status: "PROCESSED",
        processedAt: new Date(),
      },
    });
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== "P2002") throw error;
  }
  return true;
}

export async function deleteOldTikTokEvents(): Promise<void> {
  await prisma.webhookEvent.deleteMany({
    where: {
      object: "tiktok",
      createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) },
    },
  });
}
