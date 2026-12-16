import { describe, it, expect } from "vitest";
import { findUsPhone, pickTypedReply } from "@/lib/bot/typed-reply";

describe("findUsPhone", () => {
  it.each([
    "7135550100",
    "713-555-0100",
    "(713) 555-0100",
    "713.555.0100",
    "+1 713 555 0100",
    "1-713-555-0100",
    "713 555 01 00",
    "713/555/0100",
    "713–555–0100",
    "mi numero es 713 555 0100 gracias",
    "Final clean in Katy Friday, call 713-555-0100.",
  ])("finds a number in %s", (text) => {
    expect(findUsPhone(text)).toBe("7135550100");
  });

  it.each(["Final clean in Katy, Friday", "77449 12/20", "2400 sq ft", "", "555-0100", "17841423972888640", "200-300 2500 sqft", "200 300 2500 sq ft", "$300 500 2000"])(
    "finds none in %s",
    (text) => {
      expect(findUsPhone(text)).toBeNull();
    }
  );
});

describe("pickTypedReply", () => {
  const settings = {
    typedReplyMessage: "Thanks! We got your message.",
    askPhoneMessage: "Thanks! What is your phone number?",
    phoneThanksMessage: "Perfect. We have your number.",
  };

  it("asks for the phone after a hire tap", () => {
    expect(pickTypedReply(settings, { afterHireTap: true, hasPhone: false })).toEqual({
      line: "ask_phone",
      text: "Thanks! What is your phone number?",
    });
  });

  it("confirms the phone instead of asking for it again", () => {
    expect(pickTypedReply(settings, { afterHireTap: true, hasPhone: true })).toEqual({
      line: "phone_thanks",
      text: "Perfect. We have your number.",
    });
  });

  it("only says thanks when the person never tapped Hire us (they may want work)", () => {
    expect(pickTypedReply(settings, { afterHireTap: false, hasPhone: true })).toEqual({
      line: "thanks",
      text: "Thanks! We got your message.",
    });
  });

  it("falls back to the plain thanks after a tap when the phone lines are not set", () => {
    const only = { ...settings, askPhoneMessage: null, phoneThanksMessage: " " };
    expect(pickTypedReply(only, { afterHireTap: true, hasPhone: false })?.line).toBe("thanks");
    expect(pickTypedReply(only, { afterHireTap: true, hasPhone: true })?.line).toBe("thanks");
  });

  it("says nothing when no message is set", () => {
    const none = { typedReplyMessage: null, askPhoneMessage: null, phoneThanksMessage: null };
    expect(pickTypedReply(none, { afterHireTap: true, hasPhone: false })).toBeNull();
  });
});
