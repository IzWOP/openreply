import { prisma } from "@/lib/db/client";
import { getConversationWithUser, type InstagramContext } from "@/lib/instagram/provider";

export const AUTO_DM_WINDOW_MS = 24 * 60 * 60 * 1000;
/** An echo this young may belong to a send whose id is not stored yet. */
const ECHO_SETTLE_MS = 10_000;
const SAME_SEND_MS = 120_000;

export type AutoDmBlock = "human" | "history_unknown" | "recent_dm" | "claimed" | "error";
type GateAccount = { id: string; instagramId: string };

export function dmAutoRulesOn(): boolean {
  return process.env.DM_AUTO_RULES?.trim().toLowerCase() === "on";
}

const chatKey = (accountRowId: string, userId: string) => ({
  instagramAccountId_userId: { instagramAccountId: accountRowId, userId },
});

/** True when an echo to this person has no matching bot message id. */
async function humanEchoExists(accountRowId: string, userId: string): Promise<boolean> {
  const echoes = await prisma.dmEcho.findMany({
    where: {
      instagramAccountId: accountRowId,
      userId,
      createdAt: { lt: new Date(Date.now() - ECHO_SETTLE_MS) },
    },
    select: { id: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  if (echoes.length === 0) return false;
  const bots = await prisma.botMessage.findMany({
    where: { id: { in: echoes.map((echo) => echo.id) } },
    select: { id: true },
  });
  return bots.length < echoes.length;
}

async function markHuman(accountRowId: string, userId: string, source: "echo" | "history") {
  const now = new Date();
  await prisma.dmChat.upsert({
    where: chatKey(accountRowId, userId),
    create: { instagramAccountId: accountRowId, userId, humanRepliedAt: now, humanSource: source, historyCheckedAt: now },
    update: { humanRepliedAt: now, humanSource: source, historyCheckedAt: now },
  });
}

/**
 * Has a person on the account replied in this chat? Off (false) unless
 * DM_AUTO_RULES=on. On an internal error it answers true: staying quiet is the
 * safe side.
 */
export async function hasHumanReplied(input: { accountRowId: string; userId: string }): Promise<boolean> {
  if (!dmAutoRulesOn()) return false;
  try {
    const chat = await prisma.dmChat.findUnique({
      where: chatKey(input.accountRowId, input.userId),
      select: { humanRepliedAt: true },
    });
    if (chat?.humanRepliedAt) return true;
    if (await humanEchoExists(input.accountRowId, input.userId)) {
      await markHuman(input.accountRowId, input.userId, "echo");
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Messages from before echoes were stored: read the chat once. Throws if it cannot be read. */
async function historyHasHuman(input: { context: InstagramContext; account: GateAccount; userId: string }): Promise<boolean> {
  const messages = await getConversationWithUser({
    context: input.context,
    igUserId: input.account.instagramId,
    userId: input.userId,
  });
  const ours = messages.filter((m) => m.from?.id && m.from.id !== input.userId);
  if (ours.length === 0) return false;
  const [known, logs] = await Promise.all([
    prisma.botMessage.findMany({ where: { id: { in: ours.map((m) => m.id) } }, select: { id: true } }),
    prisma.dmLog.findMany({
      where: { instagramAccountId: input.account.id, commenterId: input.userId, dmSentAt: { not: null } },
      select: { dmSentAt: true },
      take: 100,
    }),
  ]);
  const knownIds = new Set(known.map((row) => row.id));
  const sentAt = logs.map((log) => log.dmSentAt!.getTime());
  return ours.some((m) => {
    if (knownIds.has(m.id)) return false;
    const at = m.created_time ? Date.parse(m.created_time) : NaN;
    return !sentAt.some((t) => Math.abs(t - at) <= SAME_SEND_MS);
  });
}

/**
 * Claim the one automatic DM a person may get per account per 24 hours.
 * Returns null when the DM may be sent, or why not. Never throws.
 */
export async function claimAutoDm(input: {
  account: GateAccount;
  context: InstagramContext;
  senderId: string;
  messageId: string;
}): Promise<AutoDmBlock | null> {
  const { account, senderId, messageId } = input;
  try {
    if (await hasHumanReplied({ accountRowId: account.id, userId: senderId })) return "human";

    const since = new Date(Date.now() - AUTO_DM_WINDOW_MS);
    const recent = await prisma.dmLog.count({
      where: {
        instagramAccountId: account.id,
        commenterId: senderId,
        createdAt: { gte: since },
        OR: [{ status: "SENT" }, { dmDeliveryUnconfirmed: true }],
        NOT: { commentId: { in: [`dm:${messageId}`, `dm:open:${messageId}`] } },
      },
    });
    if (recent > 0) return "recent_dm";

    const chat = await prisma.dmChat.upsert({
      where: chatKey(account.id, senderId),
      create: { instagramAccountId: account.id, userId: senderId },
      update: {},
    });
    if (!chat.historyCheckedAt) {
      let human: boolean;
      try {
        human = await historyHasHuman({ context: input.context, account, userId: senderId });
      } catch {
        return "history_unknown";
      }
      if (human) {
        await markHuman(account.id, senderId, "history");
        return "human";
      }
      await prisma.dmChat.update({ where: { id: chat.id }, data: { historyCheckedAt: new Date() } });
    }

    const claimed = await prisma.dmChat.updateMany({
      where: {
        id: chat.id,
        OR: [{ lastAutoDmAt: null }, { lastAutoDmAt: { lt: since } }, { lastAutoDmMessageId: messageId }],
      },
      data: { lastAutoDmAt: new Date(), lastAutoDmMessageId: messageId },
    });
    return claimed.count === 1 ? null : "claimed";
  } catch {
    return "error";
  }
}

/** Give the claim back after a send Instagram clearly refused. Never throws. */
export async function releaseAutoDm(input: { accountRowId: string; senderId: string; messageId: string }): Promise<void> {
  await prisma.dmChat
    .updateMany({
      where: { instagramAccountId: input.accountRowId, userId: input.senderId, lastAutoDmMessageId: input.messageId },
      data: { lastAutoDmAt: null, lastAutoDmMessageId: null },
    })
    .catch(() => undefined);
}
