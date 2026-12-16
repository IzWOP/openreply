import { describe, expect, it } from "vitest";
import { nextTikTokReply, type TikTokStep } from "@/lib/tiktok/next-reply";

const next = (step: TikTokStep, text: string, hasMedia = false) =>
  nextTikTokReply({ step, text, hasMedia });

describe("nextTikTokReply", () => {
  it("answers any first message with the menu", () => {
    expect(next("new", "Hola, info please")).toEqual({ line: "menu", step: "menu", alert: false });
    expect(next("new", "", true).line).toBe("menu");
  });

  it.each(["new", "menu", "menu_again", "chosen", "hire", "hire_phone", "done"] as const)(
    "ignores a reaction or sticker with no text (%s)",
    (step) => expect(next(step, "  ")).toEqual({ line: null, step, alert: false })
  );

  it.each([
    ["1", "work"], ["1.", "work"], [" Trabajo ", "work"], ["WORK!", "work"],
    ["2", "hire"], ["hire us", "hire"], ["Contratar", "hire"],
    ["2 please", "hire"], ["dos", "hire"], ["uno por favor", "work"], ["quiero contratar", "hire"], ["trabajar", "work"],
    ["3", "learn"], ["learn", "learn"], ["aprender", "learn"], ["#3", "learn"],
  ])("reads the menu answer %s as %s", (text, line) =>
    expect(next("menu", text).line).toBe(line)
  );

  it("takes a menu word, but not a bare number, before the menu was sent", () => {
    expect(next("new", "trabajo").line).toBe("work");
    expect(next("new", "1").line).toBe("menu");
  });

  it.each(["do you work in Katy?", "12", "I have 2 questions"])(
    "shows the menu once more for %s, then says thanks and alerts a person",
    (text) => {
      expect(next("menu", text)).toEqual({ line: "menu_again", step: "menu_again", alert: true });
      expect(next("menu_again", text)).toEqual({ line: "thanks", step: "done", alert: true });
      expect(next("menu_again", "2").line).toBe("hire");
    }
  );

  it.each(["constructor", "toString", "__proto__"])("treats %s as ordinary words", (text) => {
    expect(next("new", text)).toEqual({ line: "menu", step: "menu", alert: false });
    expect(next("menu", text).line).toBe("menu_again");
  });

  it("confirms a phone number sent instead of a menu answer, and alerts", () => {
    for (const step of ["new", "menu", "menu_again", "chosen"] as const)
      expect(next(step, "call me 281-870-2013")).toEqual({ line: "phone_thanks", step: "done", alert: true });
  });

  it("lets someone change their mind after the work or learn link", () => {
    expect(next("menu", "1").step).toBe("chosen");
    expect(next("chosen", "2")).toEqual({ line: "hire", step: "hire", alert: true });
    expect(next("chosen", "is it full time?")).toEqual({ line: "thanks", step: "done", alert: true });
  });

  it("walks a hire request to a phone number", () => {
    expect(next("menu", "2")).toEqual({ line: "hire", step: "hire", alert: true });
    expect(next("hire", "Final clean in Katy, Friday")).toEqual({ line: "ask_phone", step: "hire_phone", alert: true });
    expect(next("hire_phone", "281-870-2013")).toEqual({ line: "phone_thanks", step: "done", alert: true });
  });

  it("skips the phone question when the job message already has the number", () => {
    expect(next("hire", "Katy, Friday, 281 870 2013").line).toBe("phone_thanks");
  });

  it("does not read a number as a menu answer while asking about the job", () => {
    expect(next("hire", "2").line).toBe("ask_phone");
  });

  it("asks for the phone only once, and still alerts", () => {
    expect(next("hire_phone", "why do you need it?")).toEqual({ line: null, step: "hire_phone", alert: true });
  });

  it("stays quiet when done, and still alerts", () => {
    expect(next("done", "1")).toEqual({ line: null, step: "done", alert: true });
  });
});
