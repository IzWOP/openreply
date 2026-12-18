/**
 * Hire leads for the CRM. Each lead is written to the LeadDelivery outbox
 * first, then delivered by a queue job. The outbox row keeps the lead safe
 * across a queue loss, and the sweep re-queues rows that are still pending.
 *
 * Feature switch: both LEAD_WEBHOOK_URL and LEAD_WEBHOOK_SECRET must be set.
 * Without them nothing is queued. Only a campaign with leadBusinessTag set
 * sends leads.
 */

import { prisma } from "@/lib/db/client";
import { findUsPhone } from "@/lib/bot/typed-reply";
import { recordWorkerAlert } from "@/lib/ops/worker-health";
import { getDMQueue, LEAD_JOB_NAME, type ProcessLeadJob } from "@/lib/queue/client";

const DAY_MS = 24 * 60 * 60 * 1000;
const TAP_WINDOW_MS = 7 * DAY_MS;
const MAX_MESSAGES_PER_TAP = 10;
const SWEEP_AGE_MS = 10 * 60 * 1000;
const SWEEP_GIVE_UP_MS = 3 * DAY_MS;
const SWEEP_BATCH = 50;
const DELIVERY_TIMEOUT_MS = 8_000;
const QUEUE_ATTEMPTS = 6;
const PHOTO_PLACEHOLDER = "(photo, video or voice note)";

export type LeadKind = "hire_tap" | "hire_message";

export interface LeadAutomation {
  id: string;
  name: string;
  instagramAccountId: string;
  leadBusinessTag?: string | null;
  instagramAccount: { instagramId: string; username?: string | null };
}

export interface QueueLeadEventInput {
  automation: LeadAutomation;
  userId: string;
  username: string | null;
  kind: LeadKind;
  eventKey: string;
  message?: string | null;
  firstMessage?: string | null;
}

export interface LeadReplyJob {
  accountConnectionId?: string;
  instagramAccountId: string;
  messageId: string;
  messageText: string;
  senderId: string;
  hasMedia?: boolean;
}

/** The webhook URL and secret, or null when the feature is off. */
export function leadWebhookConfig(): { url: string; secret: string } | null {
  const url = process.env.LEAD_WEBHOOK_URL?.trim();
  const secret = process.env.LEAD_WEBHOOK_SECRET?.trim();
  if (!url || !secret) return null;
  return { url, secret };
}

// Log the error's name only. Messages can carry request details.
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "P2002";
}

async function raiseAlert(message: string): Promise<void> {
  try {
    await recordWorkerAlert({ level: "error", message });
  } catch (error) {
    console.error("[Lead webhook] Could not record alert:", errorName(error));
  }
}

/**
 * Add a lead to the outbox and queue its delivery. Never throws. Does nothing
 * when the feature is off or the campaign has no business tag.
 */
export async function queueLeadEvent(input: QueueLeadEventInput): Promise<void> {
  try {
    const { automation, userId, username, kind, eventKey } = input;
    const business = automation.leadBusinessTag;
    if (!leadWebhookConfig() || !business) return;

    const message = input.message || null;
    const instagramId = automation.instagramAccount.instagramId;
    // Built once and stored, so every retry sends the same body.
    const payload = {
      event_id: eventKey,
      external_id: `igdm:${instagramId}:${userId}`,
      event: kind,
      source: "instagram_dm",
      business,
      occurred_at: new Date().toISOString(),
      lead: {
        name: null,
        instagram_username: username,
        instagram_user_id: userId,
        phone: findUsPhone(message ?? ""),
        message,
        first_message: input.firstMessage || null,
      },
      instagram_account: {
        id: instagramId,
        username: automation.instagramAccount.username ?? null,
      },
      campaign: { id: automation.id, name: automation.name },
      chat_url: username ? `https://ig.me/m/${username}` : null,
    };

    let row: { id: string };
    try {
      row = await prisma.leadDelivery.create({
        data: {
          automationId: automation.id,
          instagramAccountId: automation.instagramAccountId,
          userId,
          kind,
          eventKey,
          payload,
        },
        select: { id: true },
      });
    } catch (error) {
      // The same event was already stored: nothing new to send.
      if (isUniqueViolation(error)) return;
      throw error;
    }

    try {
      await getDMQueue().add(
        LEAD_JOB_NAME,
        {
          instagramAccountId: instagramId,
          accountConnectionId: automation.instagramAccountId,
          leadDeliveryId: row.id,
        } satisfies ProcessLeadJob,
        { jobId: `lead_${row.id}`, attempts: QUEUE_ATTEMPTS }
      );
    } catch (error) {
      // The sweep picks up the pending row later.
      console.error("[Lead webhook] Could not queue delivery:", errorName(error));
    }
  } catch (error) {
    console.error("[Lead webhook] Could not record lead:", errorName(error));
  }
}

/**
 * A typed message from someone who tapped Hire us. It is added to that
 * person's lead, until 10 messages for the same tap. Never throws.
 */
export async function queueLeadReply(job: LeadReplyJob): Promise<void> {
  try {
    if (!leadWebhookConfig()) return;

    const tap = await prisma.dmLog.findFirst({
      where: {
        ...(job.accountConnectionId ? { instagramAccountId: job.accountConnectionId } : {}),
        instagramAccount: { instagramId: job.instagramAccountId },
        commenterId: job.senderId,
        status: "SENT",
        commentId: { startsWith: "ask:" },
        createdAt: { gte: new Date(Date.now() - TAP_WINDOW_MS) },
        automation: { isActive: true, leadBusinessTag: { not: null } },
      },
      orderBy: { createdAt: "desc" },
      select: {
        createdAt: true,
        commenterName: true,
        automation: {
          select: {
            id: true,
            name: true,
            instagramAccountId: true,
            leadBusinessTag: true,
            instagramAccount: { select: { instagramId: true, username: true } },
          },
        },
      },
    });
    if (!tap) return;

    const sentAfterTap = await prisma.leadDelivery.count({
      where: {
        automationId: tap.automation.id,
        userId: job.senderId,
        kind: "hire_message",
        createdAt: { gte: tap.createdAt },
      },
    });
    if (sentAfterTap >= MAX_MESSAGES_PER_TAP) return;

    await queueLeadEvent({
      automation: tap.automation,
      userId: job.senderId,
      username: tap.commenterName,
      kind: "hire_message",
      eventKey: `igdm:msg:${job.messageId}`,
      message: job.messageText || (job.hasMedia ? PHOTO_PLACEHOLDER : ""),
    });
  } catch (error) {
    console.error("[Lead webhook] Could not check for a lead reply:", errorName(error));
  }
}

/**
 * Send one outbox row to the webhook. Returns "sent" when the row is done
 * (or no longer pending), "retry" when the queue should try again, and "dead"
 * when the webhook refused the lead for good. May throw on a database error,
 * so the queue retries the job.
 */
export async function deliverLead(id: string): Promise<"sent" | "retry" | "dead"> {
  const row = await prisma.leadDelivery.findUnique({
    where: { id },
    select: { id: true, status: true, eventKey: true, payload: true },
  });
  if (!row || row.status === "SENT" || row.status === "DEAD") return "sent";

  const config = leadWebhookConfig();
  if (!config) return "retry";

  let status: number;
  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.secret}`,
        "Idempotency-Key": row.eventKey,
      },
      body: JSON.stringify(row.payload),
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    status = response.status;
    void response.body?.cancel().catch(() => undefined);
  } catch (error) {
    await prisma.leadDelivery.update({
      where: { id: row.id },
      data: { attempts: { increment: 1 }, lastError: `network error (${errorName(error)})` },
    });
    return "retry";
  }

  if ((status >= 200 && status < 300) || status === 409) {
    await prisma.leadDelivery.update({
      where: { id: row.id },
      data: { status: "SENT", sentAt: new Date(), lastError: null, payload: {} },
    });
    return "sent";
  }

  if (status === 408 || status === 425 || status === 429 || status >= 500) {
    await prisma.leadDelivery.update({
      where: { id: row.id },
      data: { attempts: { increment: 1 }, lastError: `HTTP ${status}` },
    });
    return "retry";
  }

  // Refused for good: write DEAD first, so a failed alert cannot undo it.
  await prisma.leadDelivery.update({
    where: { id: row.id },
    data: { status: "DEAD", lastError: `HTTP ${status}` },
  });
  await raiseAlert(`Lead webhook refused a lead (HTTP ${status}, row ${row.id})`);
  return "dead";
}

// The stored payload holds the Instagram account id. Read it back, so a
// re-queued job carries the same id as the first one.
function instagramIdFromPayload(payload: unknown, fallback: string): string {
  const id = (payload as { instagram_account?: { id?: unknown } } | null)?.instagram_account?.id;
  return typeof id === "string" && id ? id : fallback;
}

/**
 * Re-queue pending rows that have waited over 10 minutes, and give up on rows
 * older than 3 days. Returns how many rows were re-queued. Never throws.
 */
export async function sweepLeadDeliveries(): Promise<number> {
  try {
    if (!leadWebhookConfig()) return 0;

    const now = Date.now();
    const giveUpBefore = new Date(now - SWEEP_GIVE_UP_MS);
    const expired = await prisma.leadDelivery.updateMany({
      where: { status: "PENDING", createdAt: { lt: giveUpBefore } },
      data: { status: "DEAD", lastError: "gave up after 3 days" },
    });
    if (expired.count > 0) {
      await raiseAlert(`Lead webhook gave up on ${expired.count} lead(s) after 3 days`);
    }

    const rows = await prisma.leadDelivery.findMany({
      where: {
        status: "PENDING",
        createdAt: { lt: new Date(now - SWEEP_AGE_MS), gte: giveUpBefore },
      },
      select: { id: true, instagramAccountId: true, payload: true },
      orderBy: { createdAt: "asc" },
      take: SWEEP_BATCH,
    });

    let requeued = 0;
    for (const row of rows) {
      try {
        await getDMQueue().add(
          LEAD_JOB_NAME,
          {
            instagramAccountId: instagramIdFromPayload(row.payload, row.instagramAccountId),
            accountConnectionId: row.instagramAccountId,
            leadDeliveryId: row.id,
          } satisfies ProcessLeadJob,
          { jobId: `lead_${row.id}_${Date.now()}`, attempts: 1 }
        );
        requeued += 1;
      } catch (error) {
        console.error("[Lead webhook] Could not re-queue delivery:", errorName(error));
      }
    }
    return requeued;
  } catch (error) {
    console.error("[Lead webhook] Sweep failed:", errorName(error));
    return 0;
  }
}
