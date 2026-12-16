import { prisma } from "@/lib/db/client";
import { recordWorkerAlert } from "@/lib/ops/worker-health";
import { findUsPhone } from "@/lib/bot/typed-reply";

/**
 * Hire alerts: email the business when someone taps a Work-or-Hire DM's second
 * button ("Hire us"), and again with their words when they type a reply. Typed
 * replies are also emailed for campaigns without that button (two link buttons)
 * when they have hireAlertEmails set.
 *
 * Switch (worker env HIRE_ALERTS):
 *   off  (default) nothing is sent or recorded.
 *   test           sends only to HIRE_ALERT_TEST_TO, subject starts "TEST - ".
 *   live           sends to the campaign's hireAlertEmails, else
 *                  HIRE_ALERT_FALLBACK_EMAIL.
 * Needs RESEND_API_KEY and ALERT_EMAIL_FROM.
 *
 * Every function here is best-effort and never throws: an alert problem must
 * never block or retry the DM that the person is waiting for.
 */

export type HireAlertMode = "off" | "test" | "live";
export type HireAlertKind = "HIRE_TAP" | "HIRE_REPLY" | "REPLY";

/** How far back a reply still counts as an answer to the Work-or-Hire DM. */
export const REPLY_WINDOW_DAYS = 7;
/** Typed messages emailed per DM we sent: more than one, so "hi" is not all we pass on. */
export const MAX_REPLY_ALERTS = 3;
/** A message with a phone number is emailed past that limit, up to this many in all. */
export const MAX_REPLY_ALERTS_WITH_PHONE = 6;
const MEDIA_ONLY_TEXT =
  "(They sent a photo, a video or a voice note. / Mandó una foto, un video o un audio.)";
const MAX_TEXT_CHARS = 1000;
/** A PENDING row younger than this belongs to an attempt that may still be sending. */
const PENDING_STALE_MS = 2 * 60_000;
const SEND_TIMEOUT_MS = 8_000;
const SEND_ATTEMPTS = 3;

export interface HireAlertCampaign {
  id: string;
  name: string;
  instagramAccountId: string;
  secondButtonLabel?: string | null;
  hireAlertEmails?: string[] | null;
  instagramAccount?: { username?: string | null } | null;
}

export function hireAlertMode(): HireAlertMode {
  const value = process.env.HIRE_ALERTS?.trim().toLowerCase();
  return value === "test" || value === "live" ? value : "off";
}

function splitList(value: string | undefined | null): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function resolveRecipients(
  campaignEmails: string[] | null | undefined,
  mode: HireAlertMode,
): string[] {
  if (mode === "off") return [];
  if (mode === "test") return splitList(process.env.HIRE_ALERT_TEST_TO);
  const own = (campaignEmails ?? []).map((s) => s.trim()).filter(Boolean);
  return own.length > 0 ? own : splitList(process.env.HIRE_ALERT_FALLBACK_EMAIL);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildHireAlertEmail(input: {
  automation: HireAlertCampaign;
  username: string | null;
  kind: HireAlertKind;
  messageText?: string | null;
}): { subject: string; text: string; html: string } {
  const { automation, username, kind } = input;
  const who = username ? `@${username}` : "Someone";
  const whoEs = username ? `@${username}` : "Alguien";
  const account = automation.instagramAccount?.username
    ? `@${automation.instagramAccount.username}`
    : "your Instagram";
  const chatUrl = username
    ? `https://ig.me/m/${encodeURIComponent(username)}`
    : "https://www.instagram.com/direct/inbox/";
  const words = input.messageText?.trim().slice(0, MAX_TEXT_CHARS) ?? "";

  let subject: string;
  let lines: string[];
  if (kind === "HIRE_TAP") {
    subject = username
      ? `New hire request on Instagram: @${username}`
      : "New hire request on Instagram";
    lines = [
      `${who} tapped "Hire us" on ${account}.`,
      `${whoEs} tocó "Contratar" en ${account}.`,
      "",
      "We asked them for the job, the city and the date. If they type an answer, you get a second email with it. They may send a photo or a voice note instead, so open the chat.",
      "Les pedimos el trabajo, la ciudad y la fecha. Si escriben, te llega otro correo con su respuesta. Pueden mandar una foto o un audio, así que abre el chat.",
    ];
  } else {
    subject =
      kind === "HIRE_REPLY"
        ? username
          ? `@${username} sent their job details on Instagram`
          : "A hire request sent job details on Instagram"
        : username
          ? `@${username} answered your Work-or-Hire DM`
          : "Someone answered your Work-or-Hire DM";
    lines = [
      `${who} wrote to ${account}:`,
      `${whoEs} escribió a ${account}:`,
      "",
      `"${words}"`,
      "",
      // Without a hire tap we do not know which side they are on.
      ...(kind === "REPLY"
        ? [
            "They may want a job with you, or they may want to hire you.",
            "Puede que busque trabajo contigo, o que te quiera contratar.",
            "",
          ]
        : []),
      "We email you only their first few messages. Open the chat to see them all.",
      "Solo te mandamos por correo sus primeros mensajes. Abre el chat para verlos todos.",
    ];
  }

  const footer = [
    "",
    `Reply in Instagram: ${chatUrl}`,
    `Responde en Instagram: ${chatUrl}`,
    "",
    `Campaign: ${automation.name}`,
  ];

  const text = [...lines, ...footer].join("\n");
  const htmlLines = [...lines, ...footer]
    .map((line) => (line === "" ? "<br>" : `<p style="margin:0 0 8px">${escapeHtml(line)}</p>`))
    .join("\n")
    .replace(
      escapeHtml(`Reply in Instagram: ${chatUrl}`),
      `Reply in Instagram: <a href="${escapeHtml(chatUrl)}">open the chat</a>`,
    )
    .replace(
      escapeHtml(`Responde en Instagram: ${chatUrl}`),
      `Responde en Instagram: <a href="${escapeHtml(chatUrl)}">abre el chat</a>`,
    );
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.4;color:#111">\n${htmlLines}\n</div>`;
  return { subject, text, html };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "P2002"
  );
}

async function workerAlert(message: string, level: "warning" | "error" = "error") {
  console.log(`[Hire alert] ${message}`);
  try {
    await recordWorkerAlert({ level, message: `Hire alert: ${message}` });
  } catch {
    // Health reporting is best-effort too.
  }
}

/**
 * Send one hire alert, at most once per dedupeKey. Never throws.
 */
export async function sendHireAlert(input: {
  automation: HireAlertCampaign;
  userId: string;
  username: string | null;
  kind: HireAlertKind;
  dedupeKey: string;
  messageText?: string | null;
}): Promise<void> {
  try {
    const mode = hireAlertMode();
    if (mode === "off") return;

    const { automation } = input;
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.ALERT_EMAIL_FROM?.trim();
    if (!apiKey || !from) {
      await workerAlert(
        `not sent for campaign ${automation.id}: RESEND_API_KEY or ALERT_EMAIL_FROM is not set`,
      );
      return;
    }

    const to = resolveRecipients(automation.hireAlertEmails, mode);
    if (to.length === 0) {
      await workerAlert(`not sent for campaign ${automation.id}: no recipient address`);
      return;
    }

    let row: { id: string; status: string; createdAt?: Date };
    try {
      row = await prisma.leadAlert.create({
        data: {
          automationId: automation.id,
          instagramAccountId: automation.instagramAccountId,
          userId: input.userId,
          kind: input.kind,
          dedupeKey: input.dedupeKey,
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const existing = await prisma.leadAlert.findUnique({
        where: { dedupeKey: input.dedupeKey },
        select: { id: true, status: true, createdAt: true },
      });
      if (!existing || existing.status === "SENT") return;
      // A fresh PENDING row means another job is sending this alert right now
      // (two quick messages from one lead): leave it to that job.
      if (
        existing.status === "PENDING" &&
        Date.now() - new Date(existing.createdAt).getTime() < PENDING_STALE_MS
      ) {
        return;
      }
      // An earlier attempt failed or stopped mid-send: retry with the same
      // Idempotency-Key, so Resend never delivers it twice.
      row = existing;
    }

    const email = buildHireAlertEmail(input);
    let subject = email.subject;
    let html = email.html;
    let text = email.text;
    if (mode === "test") {
      const liveTo = resolveRecipients(automation.hireAlertEmails, "live").join(", ") || "(nobody set)";
      subject = `TEST - ${subject}`;
      html = `<p style="margin:0 0 12px;color:#a00">TEST. When live, this goes to: ${escapeHtml(liveTo)}</p>\n${html}`;
      text = `TEST. When live, this goes to: ${liveTo}\n\n${text}`;
    }

    const payload = JSON.stringify({ from, to, subject, html, text });
    let response: { ok: boolean; status: number } = { ok: false, status: 0 };
    for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt++) {
      try {
        response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `hire-alert-${row.id}`,
          },
          body: payload,
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
      } catch {
        response = { ok: false, status: 0 };
      }
      const retryable = response.status === 0 || response.status === 429 || response.status >= 500;
      if (response.ok || !retryable || attempt === SEND_ATTEMPTS) break;
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }

    if (response.status === 409) {
      // Resend saw this Idempotency-Key from another attempt that owns the
      // send. Not a failure: leave the row for that attempt to mark.
      console.log(`[Hire alert] ${input.kind} for campaign ${automation.id} already in flight (${row.id})`);
      return;
    }

    if (response.ok) {
      await prisma.leadAlert.update({
        where: { id: row.id },
        data: { status: "SENT", sentAt: new Date(), error: null },
      });
      console.log(`[Hire alert] ${input.kind} sent for campaign ${automation.id} (${row.id})`);
      return;
    }

    // Never overwrite a SENT row written by a concurrent attempt.
    await prisma.leadAlert.updateMany({
      where: { id: row.id, status: { not: "SENT" } },
      data: { status: "FAILED", error: `Resend HTTP ${response.status}` },
    });
    await workerAlert(
      `${input.kind} for campaign ${automation.id} failed (Resend HTTP ${response.status}, row ${row.id})`,
    );
  } catch (error) {
    // Never let an alert problem reach the DM path. No lead text in this log.
    const reason = error instanceof Error ? error.name : "unknown error";
    console.log(`[Hire alert] skipped after an internal error: ${reason}`);
  }
}

/**
 * Called for every inbound DM, before any campaign filtering. If the sender got
 * a Work-or-Hire DM (or tapped its second button) in the last 7 days, email
 * their words, up to MAX_REPLY_ALERTS messages for that DM. Never throws.
 */
export async function alertOnHireReply(job: {
  accountConnectionId?: string;
  instagramAccountId: string;
  messageId: string;
  messageText: string;
  senderId: string;
  hasMedia?: boolean;
}): Promise<void> {
  try {
    if (hireAlertMode() === "off") return;

    const since = new Date(Date.now() - REPLY_WINDOW_DAYS * 86_400_000);
    const latest = await prisma.dmLog.findFirst({
      where: {
        ...(job.accountConnectionId ? { instagramAccountId: job.accountConnectionId } : {}),
        instagramAccount: { instagramId: job.instagramAccountId },
        commenterId: job.senderId,
        status: "SENT",
        createdAt: { gte: since },
        // Answers to keyword DMs log one row per message (dm:<id>). Counting
        // from those would restart the limit below on every message.
        NOT: { commentId: { startsWith: "dm:" } },
        automation: {
          isActive: true,
          OR: [
            { secondButtonLabel: { not: null }, secondButtonReply: { not: null } },
            { hireAlertEmails: { isEmpty: false } },
            // The bot told them "we got your message", so someone must hear of it.
            { typedReplyMessage: { not: null } },
            { askPhoneMessage: { not: null } },
          ],
        },
      },
      orderBy: { createdAt: "desc" },
      select: {
        createdAt: true,
        commentId: true,
        commenterName: true,
        automation: {
          select: {
            id: true,
            name: true,
            instagramAccountId: true,
            secondButtonLabel: true,
            hireAlertEmails: true,
            instagramAccount: { select: { username: true } },
          },
        },
      },
    });
    if (!latest) return;

    // Keyed on the message alone: a new tap between a failed try and its retry
    // must not email the same words twice.
    const dedupeKey = `reply:${job.messageId}`;
    const alreadyEmailed = await prisma.leadAlert.count({
      where: {
        automationId: latest.automation.id,
        userId: job.senderId,
        kind: { in: ["HIRE_REPLY", "REPLY"] },
        createdAt: { gte: latest.createdAt },
        dedupeKey: { not: dedupeKey },
        status: { not: "FAILED" },
      },
    });
    const limit = findUsPhone(job.messageText) ? MAX_REPLY_ALERTS_WITH_PHONE : MAX_REPLY_ALERTS;
    if (alreadyEmailed >= limit) return;

    await sendHireAlert({
      automation: latest.automation,
      userId: job.senderId,
      username: latest.commenterName ?? null,
      kind: latest.commentId.startsWith("ask:") ? "HIRE_REPLY" : "REPLY",
      dedupeKey,
      messageText: job.messageText || (job.hasMedia ? MEDIA_ONLY_TEXT : ""),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.name : "unknown error";
    console.log(`[Hire alert] reply check skipped after an internal error: ${reason}`);
  }
}
