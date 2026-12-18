import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockPrisma, mockAdd, mockRecordWorkerAlert } = vi.hoisted(() => ({
  mockPrisma: {
    leadDelivery: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    dmLog: {
      findFirst: vi.fn(),
    },
  },
  mockAdd: vi.fn(),
  mockRecordWorkerAlert: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({ prisma: mockPrisma }));

vi.mock("@/lib/queue/client", () => ({
  getDMQueue: () => ({ add: mockAdd }),
  LEAD_JOB_NAME: "deliver-lead",
}));

vi.mock("@/lib/ops/worker-health", () => ({
  recordWorkerAlert: mockRecordWorkerAlert,
}));

import {
  deliverLead,
  queueLeadEvent,
  queueLeadReply,
  sweepLeadDeliveries,
} from "@/lib/leads/lead-webhook";

const fetchMock = vi.fn();

const automation = {
  id: "auto_1",
  name: "Work or hire",
  instagramAccountId: "row_1",
  leadBusinessTag: "acme",
  instagramAccount: { instagramId: "ig_1", username: "brand_acct" },
};

const tapEvent = {
  automation,
  userId: "person_1",
  username: "maria_h",
  kind: "hire_tap" as const,
  eventKey: "igdm:tap:auto_1:mid_1",
  firstMessage: "hi, how much?",
};

// The payload stored by the last queueLeadEvent call.
function storedPayload(): Record<string, unknown> {
  const call = mockPrisma.leadDelivery.create.mock.calls.at(-1);
  return call?.[0].data.payload as Record<string, unknown>;
}

function pendingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "lead_1",
    status: "PENDING",
    eventKey: "igdm:tap:auto_1:mid_1",
    payload: storedPayload(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.LEAD_WEBHOOK_URL = "https://crm.example.com/api/v1/leads/instagram-dm";
  process.env.LEAD_WEBHOOK_SECRET = "test-secret-value";
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
  mockPrisma.leadDelivery.create.mockReset().mockResolvedValue({ id: "lead_1" });
  mockPrisma.leadDelivery.findUnique.mockReset().mockResolvedValue(null);
  mockPrisma.leadDelivery.update.mockReset().mockResolvedValue({});
  mockPrisma.leadDelivery.updateMany.mockReset().mockResolvedValue({ count: 0 });
  mockPrisma.leadDelivery.findMany.mockReset().mockResolvedValue([]);
  mockPrisma.leadDelivery.count.mockReset().mockResolvedValue(0);
  mockPrisma.dmLog.findFirst.mockReset().mockResolvedValue(null);
  mockAdd.mockReset().mockResolvedValue({});
  mockRecordWorkerAlert.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.LEAD_WEBHOOK_URL;
  delete process.env.LEAD_WEBHOOK_SECRET;
  vi.restoreAllMocks();
});

describe("lead webhook", () => {
  it("does nothing when the URL or secret is not set", async () => {
    delete process.env.LEAD_WEBHOOK_SECRET;
    await queueLeadEvent(tapEvent);
    expect(mockPrisma.leadDelivery.create).not.toHaveBeenCalled();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it("does nothing for a campaign with no business tag", async () => {
    await queueLeadEvent({ ...tapEvent, automation: { ...automation, leadBusinessTag: null } });
    expect(mockPrisma.leadDelivery.create).not.toHaveBeenCalled();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it("stores one outbox row per event key and queues one job", async () => {
    await queueLeadEvent(tapEvent);
    expect(mockPrisma.leadDelivery.create).toHaveBeenCalledTimes(1);
    expect(mockAdd).toHaveBeenCalledTimes(1);
    expect(mockAdd).toHaveBeenCalledWith(
      "deliver-lead",
      { instagramAccountId: "ig_1", accountConnectionId: "row_1", leadDeliveryId: "lead_1" },
      { jobId: "lead_lead_1", attempts: 6 }
    );

    // The same event again: the unique event key rejects the row, so no second job.
    mockPrisma.leadDelivery.create.mockRejectedValueOnce(
      Object.assign(new Error("duplicate"), { code: "P2002" })
    );
    await queueLeadEvent(tapEvent);
    expect(mockAdd).toHaveBeenCalledTimes(1);
  });

  it("sends the body with the bearer secret and the Idempotency-Key", async () => {
    await queueLeadEvent(tapEvent);
    const payload = storedPayload();
    mockPrisma.leadDelivery.findUnique.mockResolvedValueOnce(pendingRow());

    expect(await deliverLead("lead_1")).toBe("sent");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://crm.example.com/api/v1/leads/instagram-dm");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer test-secret-value",
      "Idempotency-Key": "igdm:tap:auto_1:mid_1",
    });
    expect(JSON.parse(init.body)).toEqual(payload);
    expect(JSON.parse(init.body)).toMatchObject({
      event_id: "igdm:tap:auto_1:mid_1",
      external_id: "igdm:ig_1:person_1",
      event: "hire_tap",
      source: "instagram_dm",
      business: "acme",
      lead: { name: null, instagram_username: "maria_h", phone: null, message: null },
      campaign: { id: "auto_1", name: "Work or hire" },
      chat_url: "https://ig.me/m/maria_h",
    });
  });

  it("marks the row SENT and empties the payload on 200", async () => {
    await queueLeadEvent(tapEvent);
    mockPrisma.leadDelivery.findUnique.mockResolvedValueOnce(pendingRow());
    expect(await deliverLead("lead_1")).toBe("sent");
    expect(mockPrisma.leadDelivery.update).toHaveBeenCalledWith({
      where: { id: "lead_1" },
      data: expect.objectContaining({ status: "SENT", lastError: null, payload: {} }),
    });
  });

  it("treats 409 as delivered", async () => {
    await queueLeadEvent(tapEvent);
    mockPrisma.leadDelivery.findUnique.mockResolvedValueOnce(pendingRow());
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 409 }));
    expect(await deliverLead("lead_1")).toBe("sent");
    expect(mockPrisma.leadDelivery.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "SENT" }) })
    );
  });

  it("asks for a retry on 500, 429 and a network error", async () => {
    await queueLeadEvent(tapEvent);
    mockPrisma.leadDelivery.findUnique.mockResolvedValue(pendingRow());

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await deliverLead("lead_1")).toBe("retry");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect(await deliverLead("lead_1")).toBe("retry");
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await deliverLead("lead_1")).toBe("retry");

    expect(mockPrisma.leadDelivery.update).toHaveBeenCalledWith({
      where: { id: "lead_1" },
      data: { attempts: { increment: 1 }, lastError: "HTTP 500" },
    });
    expect(mockPrisma.leadDelivery.update).toHaveBeenCalledWith({
      where: { id: "lead_1" },
      data: { attempts: { increment: 1 }, lastError: "HTTP 429" },
    });
    expect(mockPrisma.leadDelivery.update).toHaveBeenCalledWith({
      where: { id: "lead_1" },
      data: { attempts: { increment: 1 }, lastError: "network error (TypeError)" },
    });
  });

  it("a 500 retry writes no worker alert", async () => {
    await queueLeadEvent(tapEvent);
    mockPrisma.leadDelivery.findUnique.mockResolvedValueOnce(pendingRow());
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));

    expect(await deliverLead("lead_1")).toBe("retry");
    expect(mockRecordWorkerAlert).not.toHaveBeenCalled();
  });

  it("marks the row DEAD and raises a worker alert on 422", async () => {
    await queueLeadEvent(tapEvent);
    mockPrisma.leadDelivery.findUnique.mockResolvedValueOnce(pendingRow());
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 422 }));

    expect(await deliverLead("lead_1")).toBe("dead");
    expect(mockPrisma.leadDelivery.update).toHaveBeenCalledWith({
      where: { id: "lead_1" },
      data: { status: "DEAD", lastError: "HTTP 422" },
    });
    expect(mockRecordWorkerAlert).toHaveBeenCalledWith({
      level: "error",
      message: "Lead webhook refused a lead (HTTP 422, row lead_1)",
    });
  });

  it("puts the phone number in the lead when the message has one", async () => {
    await queueLeadEvent({
      ...tapEvent,
      kind: "hire_message",
      eventKey: "igdm:msg:mid_2",
      message: "Final clean, call 713-555-0100",
    });
    expect(storedPayload()).toMatchObject({
      event: "hire_message",
      lead: { phone: "7135550100", message: "Final clean, call 713-555-0100" },
    });
  });

  it("stops after 10 messages for one hire tap", async () => {
    const tap = {
      createdAt: new Date("2026-12-17T20:00:00.000Z"),
      commenterName: "maria_h",
      automation,
    };
    mockPrisma.dmLog.findFirst.mockResolvedValue(tap);
    mockPrisma.leadDelivery.count.mockResolvedValue(10);

    await queueLeadReply({
      accountConnectionId: "row_1",
      instagramAccountId: "ig_1",
      messageId: "mid_11",
      messageText: "one more thing",
      senderId: "person_1",
    });
    expect(mockPrisma.leadDelivery.create).not.toHaveBeenCalled();

    mockPrisma.leadDelivery.count.mockResolvedValue(9);
    await queueLeadReply({
      accountConnectionId: "row_1",
      instagramAccountId: "ig_1",
      messageId: "mid_12",
      messageText: "one more thing",
      senderId: "person_1",
    });
    expect(mockPrisma.leadDelivery.create).toHaveBeenCalledTimes(1);
  });

  it("never throws when the database fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockPrisma.leadDelivery.create.mockRejectedValueOnce(new Error("db down"));
    await expect(queueLeadEvent(tapEvent)).resolves.toBeUndefined();

    mockPrisma.dmLog.findFirst.mockRejectedValueOnce(new Error("db down"));
    await expect(
      queueLeadReply({
        instagramAccountId: "ig_1",
        messageId: "mid_13",
        messageText: "hi",
        senderId: "person_1",
      })
    ).resolves.toBeUndefined();
  });

  it("the sweep re-queues rows older than 10 minutes and gives up after 3 days", async () => {
    mockPrisma.leadDelivery.updateMany.mockResolvedValueOnce({ count: 2 });
    mockPrisma.leadDelivery.findMany.mockResolvedValueOnce([
      {
        id: "lead_9",
        instagramAccountId: "row_1",
        payload: { instagram_account: { id: "ig_1" } },
      },
    ]);

    expect(await sweepLeadDeliveries()).toBe(1);

    const giveUp = mockPrisma.leadDelivery.updateMany.mock.calls[0][0];
    expect(giveUp.where.status).toBe("PENDING");
    expect(giveUp.data).toEqual({ status: "DEAD", lastError: "gave up after 3 days" });
    expect(giveUp.where.createdAt.lt.getTime()).toBeLessThanOrEqual(
      Date.now() - 3 * 24 * 60 * 60 * 1000
    );

    const find = mockPrisma.leadDelivery.findMany.mock.calls[0][0];
    // No attempt cap: the 3-day age limit is the only stop.
    expect(find.where).not.toHaveProperty("attempts");
    expect(find.where.createdAt.lt.getTime()).toBeLessThanOrEqual(Date.now() - 10 * 60 * 1000);
    expect(find.where.createdAt.gte.getTime()).toBe(giveUp.where.createdAt.lt.getTime());

    expect(mockAdd).toHaveBeenCalledWith(
      "deliver-lead",
      { instagramAccountId: "ig_1", accountConnectionId: "row_1", leadDeliveryId: "lead_9" },
      expect.objectContaining({ jobId: expect.stringMatching(/^lead_lead_9_\d+$/), attempts: 1 })
    );
    expect(mockRecordWorkerAlert).toHaveBeenCalledWith({
      level: "error",
      message: "Lead webhook gave up on 2 lead(s) after 3 days",
    });
  });
});
