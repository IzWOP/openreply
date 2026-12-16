import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockPrisma, mockRecordWorkerAlert, mockFetch } = vi.hoisted(() => ({
  mockPrisma: {
    leadAlert: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
    },
    dmLog: { findFirst: vi.fn() },
  },
  mockRecordWorkerAlert: vi.fn(),
  mockFetch: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/ops/worker-health", () => ({ recordWorkerAlert: mockRecordWorkerAlert }));

import {
  sendHireAlert,
  alertOnHireReply,
  hireAlertMode,
  resolveRecipients,
  buildHireAlertEmail,
} from "@/lib/alerts/hire-alert";

const automation = {
  id: "auto_1",
  name: "Y&A work or hire",
  instagramAccountId: "acct_1",
  secondButtonLabel: "Hire us / Contratar",
  hireAlertEmails: ["owner@example.com"],
  instagramAccount: { username: "ya_cleaning" },
};

const ENV_KEYS = [
  "HIRE_ALERTS",
  "HIRE_ALERT_TEST_TO",
  "HIRE_ALERT_FALLBACK_EMAIL",
  "RESEND_API_KEY",
  "ALERT_EMAIL_FROM",
];
const savedEnv: Record<string, string | undefined> = {};

function setLive() {
  process.env.HIRE_ALERTS = "live";
  process.env.RESEND_API_KEY = "re_test";
  process.env.ALERT_EMAIL_FROM = "Alerts <alerts@example.com>";
}

function sentBody() {
  const [, init] = mockFetch.mock.calls[0];
  return JSON.parse(init.body as string);
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  vi.stubGlobal("fetch", mockFetch);
  mockFetch.mockResolvedValue({ ok: true, status: 200 });
  mockPrisma.leadAlert.create.mockResolvedValue({ id: "la_1", status: "PENDING" });
  mockPrisma.leadAlert.update.mockResolvedValue({});
  mockPrisma.leadAlert.updateMany.mockResolvedValue({ count: 1 });
  mockPrisma.leadAlert.count.mockResolvedValue(0);
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.unstubAllGlobals();
});

describe("hireAlertMode", () => {
  it("is off unless set to test or live", () => {
    expect(hireAlertMode()).toBe("off");
    process.env.HIRE_ALERTS = "yes";
    expect(hireAlertMode()).toBe("off");
    process.env.HIRE_ALERTS = "TEST";
    expect(hireAlertMode()).toBe("test");
    process.env.HIRE_ALERTS = "live";
    expect(hireAlertMode()).toBe("live");
  });
});

describe("resolveRecipients", () => {
  it("uses the campaign's addresses in live mode", () => {
    expect(resolveRecipients(["a@x.com", " b@x.com ", ""], "live")).toEqual(["a@x.com", "b@x.com"]);
  });

  it("falls back to HIRE_ALERT_FALLBACK_EMAIL when the campaign has none", () => {
    process.env.HIRE_ALERT_FALLBACK_EMAIL = "izzy@example.com";
    expect(resolveRecipients([], "live")).toEqual(["izzy@example.com"]);
  });

  it("sends only to HIRE_ALERT_TEST_TO in test mode, never to the campaign's list", () => {
    process.env.HIRE_ALERT_TEST_TO = "izzy@example.com";
    expect(resolveRecipients(["owner@example.com"], "test")).toEqual(["izzy@example.com"]);
    delete process.env.HIRE_ALERT_TEST_TO;
    expect(resolveRecipients(["owner@example.com"], "test")).toEqual([]);
  });
});

describe("sendHireAlert", () => {
  const tap = { automation, userId: "u_1", username: "maria_h", kind: "HIRE_TAP" as const, dedupeKey: "tap:mid_1" };

  it("sends nothing and claims nothing when the switch is off", async () => {
    await sendHireAlert(tap);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockPrisma.leadAlert.create).not.toHaveBeenCalled();
  });

  it("emails the campaign's addresses once on a hire tap, with a fixed idempotency key", async () => {
    setLive();
    await sendHireAlert(tap);
    expect(mockPrisma.leadAlert.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ dedupeKey: "tap:mid_1", kind: "HIRE_TAP", automationId: "auto_1", userId: "u_1" }),
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers["Idempotency-Key"]).toBe("hire-alert-la_1");
    expect(init.headers.Authorization).toBe("Bearer re_test");
    const body = sentBody();
    expect(body.to).toEqual(["owner@example.com"]);
    expect(body.from).toBe("Alerts <alerts@example.com>");
    expect(body.subject).toContain("@maria_h");
    expect(mockPrisma.leadAlert.update).toHaveBeenCalledWith({
      where: { id: "la_1" },
      data: expect.objectContaining({ status: "SENT" }),
    });
  });

  it("does not send twice for the same tap (job retry)", async () => {
    setLive();
    mockPrisma.leadAlert.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    mockPrisma.leadAlert.findUnique.mockResolvedValue({ id: "la_1", status: "SENT" });
    await sendHireAlert(tap);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("retries a failed alert with the same idempotency key", async () => {
    setLive();
    mockPrisma.leadAlert.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    mockPrisma.leadAlert.findUnique.mockResolvedValue({ id: "la_1", status: "FAILED", createdAt: new Date() });
    await sendHireAlert(tap);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][1].headers["Idempotency-Key"]).toBe("hire-alert-la_1");
  });

  it("logs and raises a worker alert, without sending, when the key is missing", async () => {
    process.env.HIRE_ALERTS = "live";
    process.env.ALERT_EMAIL_FROM = "Alerts <alerts@example.com>";
    await sendHireAlert(tap);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockRecordWorkerAlert).toHaveBeenCalledWith(expect.objectContaining({ level: "error" }));
  });

  it("raises a worker alert when there is nobody to send to", async () => {
    setLive();
    await sendHireAlert({ ...tap, automation: { ...automation, hireAlertEmails: [] } });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockRecordWorkerAlert).toHaveBeenCalled();
  });

  it("never throws when Resend keeps failing; tries 3 times, marks FAILED without overwriting SENT", async () => {
    setLive();
    mockFetch.mockResolvedValue({ ok: false, status: 500 });
    await expect(sendHireAlert(tap)).resolves.toBeUndefined();
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(mockPrisma.leadAlert.updateMany).toHaveBeenCalledWith({
      where: { id: "la_1", status: { not: "SENT" } },
      data: expect.objectContaining({ status: "FAILED" }),
    });
    expect(mockRecordWorkerAlert).toHaveBeenCalled();
  });

  it("retries a 429 and succeeds, with the same key and body each time", async () => {
    setLive();
    mockFetch.mockResolvedValueOnce({ ok: false, status: 429 }).mockResolvedValueOnce({ ok: true, status: 200 });
    await sendHireAlert(tap);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0][1].headers["Idempotency-Key"]).toBe(mockFetch.mock.calls[1][1].headers["Idempotency-Key"]);
    expect(mockFetch.mock.calls[0][1].body).toBe(mockFetch.mock.calls[1][1].body);
    expect(mockPrisma.leadAlert.update).toHaveBeenCalledWith({
      where: { id: "la_1" },
      data: expect.objectContaining({ status: "SENT" }),
    });
  });

  it("does not retry or mark FAILED on a 400", async () => {
    setLive();
    mockFetch.mockResolvedValue({ ok: false, status: 400 });
    await sendHireAlert(tap);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockPrisma.leadAlert.updateMany).toHaveBeenCalled();
  });

  it("treats a 409 (another attempt owns this key) as no failure", async () => {
    setLive();
    mockFetch.mockResolvedValue({ ok: false, status: 409 });
    await sendHireAlert(tap);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockPrisma.leadAlert.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.leadAlert.update).not.toHaveBeenCalled();
    expect(mockRecordWorkerAlert).not.toHaveBeenCalled();
  });

  it("leaves a fresh PENDING row to the attempt that owns it", async () => {
    setLive();
    mockPrisma.leadAlert.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    mockPrisma.leadAlert.findUnique.mockResolvedValue({ id: "la_1", status: "PENDING", createdAt: new Date() });
    await sendHireAlert(tap);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("retries a stale PENDING row (the sender died mid-send)", async () => {
    setLive();
    mockPrisma.leadAlert.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    mockPrisma.leadAlert.findUnique.mockResolvedValue({
      id: "la_1",
      status: "PENDING",
      createdAt: new Date(Date.now() - 10 * 60_000),
    });
    await sendHireAlert(tap);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("puts a time limit on the Resend call", async () => {
    setLive();
    await sendHireAlert(tap);
    expect(mockFetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("never throws when the database fails", async () => {
    setLive();
    mockPrisma.leadAlert.create.mockRejectedValue(new Error("db down"));
    await expect(sendHireAlert(tap)).resolves.toBeUndefined();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("in test mode sends only to the test address and marks the subject TEST", async () => {
    setLive();
    process.env.HIRE_ALERTS = "test";
    process.env.HIRE_ALERT_TEST_TO = "izzy@example.com";
    await sendHireAlert(tap);
    const body = sentBody();
    expect(body.to).toEqual(["izzy@example.com"]);
    expect(body.subject.startsWith("TEST - ")).toBe(true);
    expect(body.html).toContain("owner@example.com");
  });

  it("puts the person's typed words in a reply email, HTML-escaped", async () => {
    setLive();
    await sendHireAlert({
      ...tap,
      kind: "HIRE_REPLY",
      dedupeKey: "reply:log_1",
      messageText: "Final clean <b>3 units</b> in Katy, Dec 20",
    });
    const body = sentBody();
    expect(body.html).toContain("Final clean &lt;b&gt;3 units&lt;/b&gt; in Katy, Dec 20");
    expect(body.text).toContain("Final clean <b>3 units</b> in Katy, Dec 20");
  });
});

describe("buildHireAlertEmail", () => {
  it("links to the chat with the person when the username is known", () => {
    const email = buildHireAlertEmail({ automation, username: "maria_h", kind: "HIRE_TAP" });
    expect(email.html).toContain("https://ig.me/m/maria_h");
    expect(email.subject).toBe("New hire request on Instagram: @maria_h");
  });

  it("works with no username", () => {
    const email = buildHireAlertEmail({ automation, username: null, kind: "HIRE_TAP" });
    expect(email.subject).toBe("New hire request on Instagram");
    expect(email.html).toContain("https://www.instagram.com/direct/inbox/");
  });

  it("names a plain reply (no hire tap) differently", () => {
    const email = buildHireAlertEmail({ automation, username: "maria_h", kind: "REPLY", messageText: "hola" });
    expect(email.subject).toBe("@maria_h answered your Work-or-Hire DM");
  });

  it("says a plain reply may be about work or about hiring, in both languages", () => {
    const email = buildHireAlertEmail({ automation, username: "maria_h", kind: "REPLY", messageText: "hola" });
    expect(email.text).toContain("They may want a job with you, or they may want to hire you.");
    expect(email.text).toContain("Puede que busque trabajo contigo, o que te quiera contratar.");
  });

  it("does not say that after a hire tap, when we know they want to hire", () => {
    const email = buildHireAlertEmail({ automation, username: "maria_h", kind: "HIRE_REPLY", messageText: "hola" });
    expect(email.text).not.toContain("They may want a job with you");
  });

  it("tells the reader that only the first few messages are emailed", () => {
    const email = buildHireAlertEmail({ automation, username: "maria_h", kind: "REPLY", messageText: "hola" });
    expect(email.text).toContain("We email you only their first few messages.");
    expect(email.text).toContain("Solo te mandamos por correo sus primeros mensajes.");
  });
});

describe("alertOnHireReply", () => {
  const job = { instagramAccountId: "ig_1", messageId: "mid_9", messageText: "Final clean in Katy", senderId: "u_1" };

  it("emails a reply after a hire tap, keyed on the message", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue({
      id: "log_tap",
      commentId: "ask:mid_1",
      commenterName: "maria_h",
      automation,
    });
    await alertOnHireReply(job);
    expect(mockPrisma.dmLog.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          commenterId: "u_1",
          status: "SENT",
          instagramAccount: { instagramId: "ig_1" },
          automation: expect.objectContaining({ isActive: true }),
        }),
      })
    );
    expect(mockPrisma.leadAlert.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ dedupeKey: "reply:mid_9", kind: "HIRE_REPLY" }),
    });
    expect(sentBody().text).toContain("Final clean in Katy");
  });

  it("emails a reply after a comment DM with no tap (covers the plain-text fallback)", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue({
      id: "log_comment",
      commentId: "1789",
      commenterName: "maria_h",
      automation,
    });
    await alertOnHireReply(job);
    expect(mockPrisma.leadAlert.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ dedupeKey: "reply:mid_9", kind: "REPLY" }),
    });
  });

  it("covers chat-reply campaigns, and any campaign with alert emails or a scripted answer set", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue(null);
    await alertOnHireReply(job);
    expect(mockPrisma.dmLog.findFirst.mock.calls[0][0].where.automation).toEqual({
      isActive: true,
      OR: [
        { secondButtonLabel: { not: null }, secondButtonReply: { not: null } },
        { hireAlertEmails: { isEmpty: false } },
        { typedReplyMessage: { not: null } },
        { askPhoneMessage: { not: null } },
      ],
    });
  });

  const sentAt = new Date("2026-12-15T18:00:00Z");
  const loggedDm = { id: "log_comment", createdAt: sentAt, commentId: "1789", commenterName: "maria_h", automation };

  it("still emails the third message for the same DM, so a first \"hi\" does not use up the alert", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue(loggedDm);
    mockPrisma.leadAlert.count.mockResolvedValue(2);
    await alertOnHireReply(job);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("stops after 3 emailed messages for the same DM", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue(loggedDm);
    mockPrisma.leadAlert.count.mockResolvedValue(3);
    await alertOnHireReply(job);
    expect(mockPrisma.leadAlert.create).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("still emails a phone number after 3 messages: it is the part the business needs most", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue(loggedDm);
    mockPrisma.leadAlert.count.mockResolvedValue(3);
    await alertOnHireReply({ ...job, messageText: "713-555-0100" });
    expect(sentBody().text).toContain("713-555-0100");
  });

  it("stops even phone numbers after 6 emails", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue(loggedDm);
    mockPrisma.leadAlert.count.mockResolvedValue(6);
    await alertOnHireReply({ ...job, messageText: "713-555-0100" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("says so when the person sent a photo, video or voice note with no words", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue(loggedDm);
    await alertOnHireReply({ ...job, messageText: "", hasMedia: true });
    expect(sentBody().text).toContain("(They sent a photo, a video or a voice note. / Mandó una foto, un video o un audio.)");
  });

  it("counts this person's other emailed messages since our DM, leaving out failed emails", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue(loggedDm);
    await alertOnHireReply(job);
    expect(mockPrisma.leadAlert.count).toHaveBeenCalledWith({
      where: {
        automationId: "auto_1",
        userId: "u_1",
        kind: { in: ["HIRE_REPLY", "REPLY"] },
        createdAt: { gte: sentAt },
        dedupeKey: { not: "reply:mid_9" },
        status: { not: "FAILED" },
      },
    });
  });

  it("uses the same key when a new tap lands before a retry, so one message is emailed once", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValueOnce(loggedDm);
    await alertOnHireReply(job);
    mockPrisma.dmLog.findFirst.mockResolvedValueOnce({ ...loggedDm, id: "log_tap2", commentId: "ask:mid_2" });
    await alertOnHireReply(job);
    const keys = mockPrisma.leadAlert.create.mock.calls.map((c) => c[0].data.dedupeKey);
    expect(keys[0]).toBe(keys[1]);
  });

  it("ignores our answers to keyword DMs, which would restart the 3-message limit each time", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue(null);
    await alertOnHireReply(job);
    expect(mockPrisma.dmLog.findFirst.mock.calls[0][0].where.NOT).toEqual({ commentId: { startsWith: "dm:" } });
  });

  it("does nothing when the person got no Work-or-Hire DM in the last 7 days", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockResolvedValue(null);
    await alertOnHireReply(job);
    expect(mockFetch).not.toHaveBeenCalled();
    const where = mockPrisma.dmLog.findFirst.mock.calls[0][0].where;
    const since = where.createdAt.gte as Date;
    const days = (Date.now() - since.getTime()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
  });

  it("does not even look when the switch is off", async () => {
    await alertOnHireReply(job);
    expect(mockPrisma.dmLog.findFirst).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    setLive();
    mockPrisma.dmLog.findFirst.mockRejectedValue(new Error("db down"));
    await expect(alertOnHireReply(job)).resolves.toBeUndefined();
  });
});
