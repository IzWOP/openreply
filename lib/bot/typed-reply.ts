/**
 * The scripted answer to someone who types in the chat after a Work-or-Hire DM.
 * No AI: each campaign sets its own lines, and an empty line is not sent.
 *
 * After a "Hire us" tap:  askPhoneMessage, then phoneThanksMessage once a phone
 *                         number arrives.
 * With no tap:            typedReplyMessage (they may want work, so no phone ask).
 *
 * Each line goes out at most once per DM or tap; the worker claims it first.
 */
export type TypedReplyLine = "ask_phone" | "phone_thanks" | "thanks";

export interface TypedReplySettings {
  typedReplyMessage?: string | null;
  askPhoneMessage?: string | null;
  phoneThanksMessage?: string | null;
}

// Ten digits with the usual separators and an optional +1. Not part of a longer
// number, a price ("$300 500 2000") or a size ("200-300 2500 sqft"). Area codes
// and exchanges never start with 0 or 1.
const US_PHONE =
  /(?<![\d$])(?:\+?1[\s./–-]*)?\(?([2-9]\d{2})\)?[\s./–-]*([2-9]\d{2})[\s./–-]*(\d{2})[\s.-]?(\d{2})(?!\d)(?!\s*(?:sq|sf|ft|feet|pies))/i;

/** The first US phone number in the text, as 10 digits, or null. */
export function findUsPhone(text: string): string | null {
  const match = US_PHONE.exec(text);
  return match ? match.slice(1).join("") : null;
}

export function pickTypedReply(
  settings: TypedReplySettings,
  message: { afterHireTap: boolean; hasPhone: boolean }
): { line: TypedReplyLine; text: string } | null {
  if (message.afterHireTap) {
    const line = message.hasPhone ? "phone_thanks" : "ask_phone";
    const text = (
      message.hasPhone ? settings.phoneThanksMessage : settings.askPhoneMessage
    )?.trim();
    if (text) return { line, text };
  }
  const thanks = settings.typedReplyMessage?.trim();
  return thanks ? { line: "thanks", text: thanks } : null;
}
