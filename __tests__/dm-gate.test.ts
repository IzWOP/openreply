import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { InstagramContext } from "@/lib/instagram/context";

const { mockPrisma, mockGetConversationWithUser } = vi.hoisted(() => ({
  mockPrisma: {
    dmChat: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    dmLog: {
      count: vi.fn(),
      findMany: vi.fn(),
    },
    dmEcho: {
      findMany: vi.fn(),
    },
    botMessage: {
      findMany: vi.fn(),
    },
  },
  mockGetConversationWithUser: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/instagram/provider", () => ({
  getConversationWithUser: mockGetConversationWithUser,
}));

import {
  claimAutoDm,
  dmAutoRulesOn,
  hasHumanReplied,
  releaseAutoDm,
} from "@/lib/bot/dm-gate";

const account = { id: "acct_row_1", instagramId: "ig_456" };
const context = { provider: "META", accessToken: "token_abc" } as InstagramContext;
const claimInput = { account, context, senderId: "u_1", messageId: "mid_1" };

function chatRow(overrides: Record<string, unknown> = {}) {
  return { id: "chat_1", historyCheckedAt: new Date(), humanRepliedAt: null, ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.DM_AUTO_RULES = "on";
  mockPrisma.dmChat.findUnique.mockReset().mockResolvedValue(null);
  mockPrisma.dmChat.upsert.mockReset().mockResolvedValue(chatRow());
  mockPrisma.dmChat.update.mockReset().mockResolvedValue({});
  mockPrisma.dmChat.updateMany.mockReset().mockResolvedValue({ count: 1 });
  mockPrisma.dmLog.count.mockReset().mockResolvedValue(0);
  mockPrisma.dmLog.findMany.mockReset().mockResolvedValue([]);
  mockPrisma.dmEcho.findMany.mockReset().mockResolvedValue([]);
  mockPrisma.botMessage.findMany.mockReset().mockResolvedValue([]);
  mockGetConversationWithUser.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  delete process.env.DM_AUTO_RULES;
});

describe("DM gate — shared rules for automatic DMs", () => {
  it("is off unless DM_AUTO_RULES is on", async () => {
    delete process.env.DM_AUTO_RULES;
    expect(dmAutoRulesOn()).toBe(false);
    expect(await hasHumanReplied({ accountRowId: "acct_row_1", userId: "u_1" })).toBe(false);
    expect(mockPrisma.dmChat.findUnique).not.toHaveBeenCalled();

    process.env.DM_AUTO_RULES = "off";
    expect(dmAutoRulesOn()).toBe(false);

    process.env.DM_AUTO_RULES = " On ";
    expect(dmAutoRulesOn()).toBe(true);
  });

  it("allows the first automatic DM and records the claim", async () => {
    expect(await claimAutoDm(claimInput)).toBeNull();
    expect(mockPrisma.dmChat.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: "chat_1" }),
      data: { lastAutoDmAt: expect.any(Date), lastAutoDmMessageId: "mid_1" },
    });
  });

  it("blocks a second message inside 24 hours (recent DmLog)", async () => {
    mockPrisma.dmLog.count.mockResolvedValue(1);
    expect(await claimAutoDm(claimInput)).toBe("recent_dm");
    expect(mockPrisma.dmLog.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        instagramAccountId: "acct_row_1",
        commenterId: "u_1",
        createdAt: { gte: expect.any(Date) },
      }),
    });
    expect(mockPrisma.dmChat.updateMany).not.toHaveBeenCalled();
  });

  it("blocks a concurrent claim when the row was just taken", async () => {
    mockPrisma.dmChat.updateMany.mockResolvedValue({ count: 0 });
    expect(await claimAutoDm(claimInput)).toBe("claimed");
  });

  it("lets the same message claim again on a job retry", async () => {
    expect(await claimAutoDm(claimInput)).toBeNull();
    expect(mockPrisma.dmChat.updateMany).toHaveBeenCalledWith({
      where: {
        id: "chat_1",
        OR: [
          { lastAutoDmAt: null },
          { lastAutoDmAt: { lt: expect.any(Date) } },
          { lastAutoDmMessageId: "mid_1" },
        ],
      },
      data: { lastAutoDmAt: expect.any(Date), lastAutoDmMessageId: "mid_1" },
    });
  });

  it("blocks when an echo has no matching bot message id", async () => {
    mockPrisma.dmEcho.findMany.mockResolvedValue([{ id: "echo_human" }]);
    mockPrisma.botMessage.findMany.mockResolvedValue([]);
    expect(await claimAutoDm(claimInput)).toBe("human");
    expect(mockPrisma.dmChat.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ humanRepliedAt: expect.any(Date), humanSource: "echo" }),
      })
    );
  });

  it("does not count an echo younger than 10 seconds", async () => {
    await hasHumanReplied({ accountRowId: "acct_row_1", userId: "u_1" });
    const { where } = mockPrisma.dmEcho.findMany.mock.calls[0][0];
    expect(where.createdAt.lt).toBeInstanceOf(Date);
    expect(Date.now() - where.createdAt.lt.getTime()).toBeCloseTo(10_000, -3);
  });

  it("does not block when every echo matches a bot message id", async () => {
    mockPrisma.dmEcho.findMany.mockResolvedValue([{ id: "bot_a" }, { id: "bot_b" }]);
    mockPrisma.botMessage.findMany.mockResolvedValue([{ id: "bot_a" }, { id: "bot_b" }]);
    expect(await hasHumanReplied({ accountRowId: "acct_row_1", userId: "u_1" })).toBe(false);
    expect(await claimAutoDm(claimInput)).toBeNull();
  });

  it("reads the chat history once and blocks when the account wrote a message the bot did not send", async () => {
    mockPrisma.dmChat.upsert.mockResolvedValueOnce(chatRow({ historyCheckedAt: null }));
    mockGetConversationWithUser.mockResolvedValue([
      { id: "m_human", created_time: "2026-12-17T10:00:00+0000", from: { id: "ig_456" } },
    ]);

    expect(await claimAutoDm(claimInput)).toBe("human");
    expect(mockGetConversationWithUser).toHaveBeenCalledTimes(1);
    expect(mockGetConversationWithUser).toHaveBeenCalledWith({
      context,
      igUserId: "ig_456",
      userId: "u_1",
    });
    expect(mockPrisma.dmChat.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          humanSource: "history",
          historyCheckedAt: expect.any(Date),
        }),
      })
    );

    // The mark is kept: the person stays blocked, and the chat is not read again.
    mockPrisma.dmChat.findUnique.mockResolvedValue({ humanRepliedAt: new Date() });
    expect(await claimAutoDm({ ...claimInput, messageId: "mid_2" })).toBe("human");
    expect(mockGetConversationWithUser).toHaveBeenCalledTimes(1);
  });

  it("treats an account message within two minutes of a logged send as the bot's", async () => {
    mockPrisma.dmChat.upsert.mockResolvedValueOnce(chatRow({ historyCheckedAt: null }));
    mockGetConversationWithUser.mockResolvedValue([
      { id: "m_bot", created_time: "2026-12-17T10:01:00+0000", from: { id: "ig_456" } },
    ]);
    mockPrisma.dmLog.findMany.mockResolvedValue([{ dmSentAt: new Date("2026-12-17T10:00:30Z") }]);

    expect(await claimAutoDm(claimInput)).toBeNull();
    expect(mockPrisma.dmChat.update).toHaveBeenCalledWith({
      where: { id: "chat_1" },
      data: { historyCheckedAt: expect.any(Date) },
    });
  });

  it("blocks with history_unknown, and checks again next time, when the history cannot be read", async () => {
    mockPrisma.dmChat.upsert.mockResolvedValue(chatRow({ historyCheckedAt: null }));
    mockGetConversationWithUser.mockRejectedValueOnce(new Error("Graph API unavailable"));

    expect(await claimAutoDm(claimInput)).toBe("history_unknown");
    expect(mockPrisma.dmChat.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: { historyCheckedAt: expect.any(Date) } })
    );

    expect(await claimAutoDm(claimInput)).toBeNull();
    expect(mockGetConversationWithUser).toHaveBeenCalledTimes(2);
  });

  it("answers blocked, not thrown, when the database fails", async () => {
    mockPrisma.dmLog.count.mockRejectedValue(new Error("connection lost"));
    expect(await claimAutoDm(claimInput)).toBe("error");

    mockPrisma.dmChat.findUnique.mockRejectedValue(new Error("connection lost"));
    await expect(hasHumanReplied({ accountRowId: "acct_row_1", userId: "u_1" })).resolves.toBe(true);
  });

  it("releaseAutoDm clears only the claim made by that message", async () => {
    await releaseAutoDm({ accountRowId: "acct_row_1", senderId: "u_1", messageId: "mid_1" });
    expect(mockPrisma.dmChat.updateMany).toHaveBeenCalledWith({
      where: { instagramAccountId: "acct_row_1", userId: "u_1", lastAutoDmMessageId: "mid_1" },
      data: { lastAutoDmAt: null, lastAutoDmMessageId: null },
    });
  });
});
