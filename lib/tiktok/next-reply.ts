import { findUsPhone } from "@/lib/bot/typed-reply";

/**
 * What the scripted TikTok bot says next. No AI and no sending here: this only
 * picks the line. TikTok DMs have no documented buttons, so people type a
 * number or a word from the menu.
 *
 * `alert` means a person on the team should hear about this message. The caller
 * limits how many alerts it sends.
 */
export type TikTokStep =
  | "new"
  | "menu"
  | "menu_again"
  | "chosen" // got the work or learn link; may still pick another one
  | "hire"
  | "hire_phone"
  | "done";
export type TikTokLine =
  | "menu"
  | "menu_again"
  | "work"
  | "hire"
  | "learn"
  | "ask_phone"
  | "phone_thanks"
  | "thanks";

export interface TikTokReply {
  line: TikTokLine | null;
  step: TikTokStep;
  alert: boolean;
}

type Choice = "work" | "hire" | "learn";

// Maps, not objects: "constructor" is Spanish for builder and also a built-in
// property of every object.
const NUMBERS = new Map<string, Choice>([
  ["1", "work"], ["one", "work"], ["uno", "work"],
  ["2", "hire"], ["two", "hire"], ["dos", "hire"],
  ["3", "learn"], ["three", "learn"], ["tres", "learn"],
]);
// Whole messages only: "do you work in Katy?" is a question, not an answer.
const WORDS = new Map<string, Choice>([
  ["work", "work"], ["job", "work"], ["jobs", "work"], ["trabajo", "work"],
  ["trabajar", "work"], ["quiero trabajar", "work"], ["empleo", "work"],
  ["hire", "hire"], ["hire us", "hire"], ["hire you", "hire"],
  ["contratar", "hire"], ["quiero contratar", "hire"],
  ["learn", "learn"], ["aprender", "learn"], ["quiero aprender", "learn"],
]);
const CHOICES: Record<Choice, TikTokReply> = {
  work: { line: "work", step: "chosen", alert: false },
  hire: { line: "hire", step: "hire", alert: true },
  learn: { line: "learn", step: "chosen", alert: false },
};

export function nextTikTokReply(input: {
  step: TikTokStep;
  text: string;
  hasMedia: boolean;
}): TikTokReply {
  const { step, hasMedia } = input;
  const text = input.text.trim();
  // A reaction or a sticker can arrive as a message with no text.
  if (!text && !hasMedia) return { line: null, step, alert: false };

  const answer = text
    .toLowerCase()
    .replace(/\s*(please|por favor)\W*$/, "")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const word = WORDS.get(answer);
  const choice = word ?? (step === "new" ? undefined : NUMBERS.get(answer));
  const phone = findUsPhone(text) !== null;

  if (step === "done") return { line: null, step, alert: true };
  if (phone) return { line: "phone_thanks", step: "done", alert: true };
  if (step === "hire") return { line: "ask_phone", step: "hire_phone", alert: true };
  if (step === "hire_phone") return { line: null, step, alert: true };
  if (choice) return { ...CHOICES[choice] };
  if (step === "new") return { line: "menu", step: "menu", alert: false };
  if (step === "menu") return { line: "menu_again", step: "menu_again", alert: true };
  return { line: "thanks", step: "done", alert: true };
}
