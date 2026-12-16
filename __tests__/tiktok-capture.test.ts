import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findConnection: vi.fn(),
  findAccount: vi.fn(),
  findAccounts: vi.fn(),
  create: vi.fn(),
  deleteMany: vi.fn(),
  processInstagramWebhook: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    zernioConnection: { findUnique: mocks.findConnection },
    instagramAccount: { findFirst: mocks.findAccount, findMany: mocks.findAccounts },
    webhookEvent: { create: mocks.create, deleteMany: mocks.deleteMany },
    workspace: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
  },
}));
vi.mock("@/lib/meta/oauth", () => ({
  decryptToken: (value: string) => value,
  encryptToken: (value: string) => value,
}));
vi.mock("@/lib/queue/process-webhook", () => ({
  processInstagramWebhook: mocks.processInstagramWebhook,
}));
import { NextRequest } from "next/server";
import { GET as dailyCron } from "@/app/api/cron/refresh-tokens/route";
import { POST } from "@/app/api/zernio/webhook/[workspaceId]/route";

const event = {
  id: "evt1",
  event: "message.received",
  account: { id: "tt_test", platform: "tiktok" },
  message: { text: "hola" },
};
function post(payload: unknown, secret = "s3cret") {
  const body = JSON.stringify(payload);
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  return POST(
    new Request("https://x.test/hook", { method: "POST", body, headers: { "x-zernio-signature": signature } }),
    { params: Promise.resolve({ workspaceId: "ws" }) }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findConnection.mockResolvedValue({ webhookId: "w", webhookSecret: "s3cret" });
  mocks.findAccount.mockResolvedValue(null);
  vi.stubEnv("TIKTOK_CAPTURE_ACCOUNT_IDS", "tt_test");
});
afterEach(() => vi.unstubAllEnvs());

describe("TikTok events from Zernio (record only)", () => {
  it("records an event from a listed test account and never queues an answer", async () => {
    expect((await post(event)).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: "tiktok:evt1", workspaceId: "ws", object: "tiktok", payload: event, status: "PROCESSED",
      }),
    });
    expect(mocks.processInstagramWebhook).not.toHaveBeenCalled();
  });

  it("deletes recorded events after 14 days in the daily job, even with recording off", async () => {
    vi.stubEnv("TIKTOK_CAPTURE_ACCOUNT_IDS", "");
    vi.stubEnv("CRON_SECRET", "cron");
    mocks.findAccounts.mockResolvedValue([]);
    const run = () =>
      dailyCron(new NextRequest("https://x.test/cron", { headers: { authorization: "Bearer cron" } }));
    expect((await run()).status).toBe(200);
    const { where } = mocks.deleteMany.mock.calls[0][0];
    expect(where.object).toBe("tiktok");
    expect((Date.now() - where.createdAt.lt.getTime()) / 86_400_000).toBeCloseTo(14, 1);
    // A clean-up problem must not stop the token refresh.
    mocks.deleteMany.mockRejectedValueOnce(new Error("database down"));
    expect((await run()).status).toBe(200);
  });

  it.each([["unset", ""], ["another account", "tt_other"]])(
    "records nothing when the list is %s",
    async (_name, list) => {
      vi.stubEnv("TIKTOK_CAPTURE_ACCOUNT_IDS", list);
      expect((await post(event)).status).toBe(200);
      expect(mocks.create).not.toHaveBeenCalled();
    }
  );

  it("accepts a redelivery without an error, and asks for a retry on a real failure", async () => {
    mocks.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
    expect((await post(event)).status).toBe(200);
    mocks.create.mockRejectedValueOnce(new Error("database down"));
    expect((await post(event)).status).toBe(500);
  });

  it("rejects a bad signature", async () => {
    expect((await post(event, "wrong")).status).toBe(401);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("still ignores an Instagram event from an unknown account", async () => {
    await post({ ...event, account: { id: "ig", platform: "instagram" } });
    expect(mocks.findAccount).toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("still processes a known Instagram account's message, and ignores its message.sent", async () => {
    mocks.findAccount.mockResolvedValue({ zernioAccountId: "ig", instagramId: "ig1" });
    const instagram = {
      id: "evt2",
      event: "message.received",
      account: { id: "ig", platform: "instagram" },
      message: { platformMessageId: "m1", direction: "incoming", text: "hi", sender: { id: "u1" } },
    };
    await post(instagram);
    expect(mocks.processInstagramWebhook).toHaveBeenCalledTimes(1);
    await post({ ...instagram, event: "message.sent", message: { ...instagram.message, direction: "outgoing" } });
    expect(mocks.processInstagramWebhook).toHaveBeenCalledTimes(1);
  });
});
