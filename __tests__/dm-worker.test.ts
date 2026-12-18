import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const {
  mockPrisma,
  mockSendPrivateReply,
  mockSendPrivateReplyWithLinkButton,
  mockSendPrivateReplyWithButton,
  mockGetUserFollowStatus,
  mockSendDirectMessageWithButton,
  mockSendDirectMessage,
  mockSendDirectMessageWithLinkButton,
  mockDecryptToken,
  mockMatchKeywords,
  mockReserveDMSlot,
  mockReleaseDMSlot,
  mockQueueAdd,
  mockReserveWorkspaceDMSend,
  mockReleaseWorkspaceDMReservation,
  mockSendHireAlert,
  mockAlertOnHireReply,
  mockGetUserProfile,
  mockGetConversationWithUser,
  mockQueueLeadEvent,
  mockQueueLeadReply,
  mockDeliverLead,
} = vi.hoisted(() => ({
  mockPrisma: {
    zernioConnection: { findUnique: vi.fn() },
    postbackDelivery: { create: vi.fn(), delete: vi.fn() },
    automation: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    dmLog: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    dmChat: {
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
    },
    dmEcho: {
      findMany: vi.fn(),
    },
    instagramAccount: {
      findUnique: vi.fn(),
    },
    operationalEvent: {
      create: vi.fn(),
    },
    botMessage: {
      createMany: vi.fn(),
      findMany: vi.fn(),
    },
  },
  mockSendPrivateReply: vi.fn(),
  mockSendPrivateReplyWithLinkButton: vi.fn(),
  mockSendPrivateReplyWithButton: vi.fn(),
  mockGetUserFollowStatus: vi.fn(),
  mockSendDirectMessageWithButton: vi.fn(),
  mockSendDirectMessage: vi.fn(),
  mockSendDirectMessageWithLinkButton: vi.fn(),
  mockDecryptToken: vi.fn(),
  mockMatchKeywords: vi.fn(),
  mockReserveDMSlot: vi.fn(),
  mockReleaseDMSlot: vi.fn(),
  mockQueueAdd: vi.fn(),
  mockReserveWorkspaceDMSend: vi.fn(),
  mockReleaseWorkspaceDMReservation: vi.fn(),
  mockSendHireAlert: vi.fn(),
  mockAlertOnHireReply: vi.fn(),
  mockGetUserProfile: vi.fn(),
  mockGetConversationWithUser: vi.fn(),
  mockQueueLeadEvent: vi.fn(),
  mockQueueLeadReply: vi.fn(),
  mockDeliverLead: vi.fn(),
}));

vi.mock("@/lib/leads/lead-webhook", () => ({
  queueLeadEvent: mockQueueLeadEvent,
  queueLeadReply: mockQueueLeadReply,
  deliverLead: mockDeliverLead,
}));

vi.mock("@/lib/alerts/hire-alert", () => ({
  sendHireAlert: mockSendHireAlert,
  alertOnHireReply: mockAlertOnHireReply,
}));

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/meta/client", () => ({
  sendPrivateReply: mockSendPrivateReply,
  sendPrivateReplyWithLinkButton: mockSendPrivateReplyWithLinkButton,
  sendPrivateReplyWithButton: mockSendPrivateReplyWithButton,
  getUserFollowStatus: mockGetUserFollowStatus,
  getUserProfile: mockGetUserProfile,
  getConversationWithUser: mockGetConversationWithUser,
  sendDirectMessageWithButton: mockSendDirectMessageWithButton,
  sendDirectMessage: mockSendDirectMessage,
  sendDirectMessageWithLinkButton: mockSendDirectMessageWithLinkButton,
  sendCommentReply: vi.fn(),
  MetaApiError: class MetaApiError extends Error {
    code: number;
    constructor(
      code: number,
      _subcode: number | undefined,
      _fbTraceId: string | undefined,
      message: string
    ) {
      super(message);
      this.code = code;
      this.name = "MetaApiError";
    }
  },
  TokenExpiredError: class TokenExpiredError extends Error {
    name = "TokenExpiredError";
  },
  RateLimitError: class RateLimitError extends Error {
    name = "RateLimitError";
  },
}));

vi.mock("@/lib/meta/oauth", () => ({
  decryptToken: mockDecryptToken,
}));

vi.mock("@/lib/utils/keyword-matcher", () => ({
  matchKeywords: mockMatchKeywords,
}));

vi.mock("@/lib/utils/rate-limiter", () => ({
  reserveDMSlot: mockReserveDMSlot,
  releaseDMSlot: mockReleaseDMSlot,
}));

vi.mock("@/lib/billing/usage", () => ({
  reserveWorkspaceDMSend: mockReserveWorkspaceDMSend,
  releaseWorkspaceDMReservation: mockReleaseWorkspaceDMReservation,
}));

vi.mock("@/lib/ops/worker-health", () => ({
  recordWorkerAlert: vi.fn(),
}));

vi.mock("@/lib/queue/client", () => ({
  getDMQueue: () => ({
    add: mockQueueAdd,
  }),
  getRedisConnection: vi.fn(),
  POSTBACK_JOB_NAME: "process-postback",
  FOLLOWUP_JOB_NAME: "process-followup",
  MESSAGE_JOB_NAME: "process-message",
  LEAD_JOB_NAME: "deliver-lead",
}));

vi.mock("bullmq", () => {
  function MockWorker(_name: string, processor: unknown) {
    (global as Record<string, unknown>).__dmWorkerProcessor = processor;
    return {
      on: vi.fn(),
      close: vi.fn(),
    };
  }
  return {
    Worker: MockWorker,
    UnrecoverableError: class UnrecoverableError extends Error {
      name = "UnrecoverableError";
    },
  };
});

import { MetaApiError, RateLimitError } from "@/lib/meta/client";
import { createDMWorker } from "../lib/queue/dm-worker";
import { getRedisConnection } from "@/lib/queue/client";

const usagePeriodStart = new Date("2026-05-01T00:00:00.000Z");

const mockAutomation = {
  id: "auto_789",
  workspaceId: "workspace_123",
  instagramAccountId: "ig_account_row_1",
  postId: "media_101",
  keywords: ["LINK", "PRICE"],
  dmMessage: "Hey {username}! Here is the link: https://example.com",
  isActive: true,
  wholeWordMatch: true,
  matchAnyPost: false,
  matchAnyWord: false,
  openingDmEnabled: false,
  openingDmMessage: null,
  openingDmButtonLabel: null,
  linkButtonLabel: null,
  publicReplyEnabled: false,
  publicReplyMessage: null,
  publicReplyMessages: [],
  instagramAccount: {
    id: "ig_account_row_1",
    instagramId: "ig_456",
    accessToken: "encrypted_token_abc",
  },
  workspace: {
    id: "workspace_123",
  },
  trackedLinks: [],
};

const mockJobData = {
  instagramAccountId: "ig_456",
  commentId: "comment_555",
  commentText: "I want the LINK!",
  commenterId: "commenter_999",
  commenterName: "commenter_user",
  mediaId: "media_101",
};

function getProcessor(): (job: {
  name?: string;
  data: typeof mockJobData | Record<string, unknown>;
  id: string;
  attemptsMade: number;
}) => Promise<void> {
  createDMWorker();
  return (global as Record<string, unknown>).__dmWorkerProcessor as (job: {
    name?: string;
    data: typeof mockJobData | Record<string, unknown>;
    id: string;
    attemptsMade: number;
  }) => Promise<void>;
}

function createMockJob(data: Record<string, unknown> = mockJobData) {
  return {
    data,
    id: "job_001",
    attemptsMade: 0,
  };
}

function createMockPostbackJob(
  data: Record<string, unknown> = {
    instagramAccountId: "ig_456",
    userId: "commenter_999",
    payload: "reveal:auto_789",
  }
) {
  return {
    name: "process-postback",
    data,
    id: "postback_job_001",
    attemptsMade: 0,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.postbackDelivery.create.mockReset().mockResolvedValue({});
  mockPrisma.postbackDelivery.delete.mockReset().mockResolvedValue({});

  mockPrisma.automation.findMany.mockResolvedValue([mockAutomation]);
  mockPrisma.automation.findFirst.mockResolvedValue(null);
  mockPrisma.dmLog.findUnique.mockResolvedValue(null);
  mockPrisma.dmLog.create.mockResolvedValue({});
  // Two different lookups share findFirst: the cross-campaign private-reply
  // check (keyed on status SENT) and the postback's name lookup. Only the
  // latter should resolve by default, or every comment would look like a
  // duplicate of an already-answered one.
  mockPrisma.dmLog.findFirst.mockImplementation(
    async (args: { where?: { status?: string } } = {}) =>
      args.where?.status === "SENT" ? null : { commenterName: "commenter_user" }
  );
  mockPrisma.dmLog.upsert.mockResolvedValue({});
  mockPrisma.dmLog.update.mockReset().mockResolvedValue({});
  mockPrisma.dmLog.updateMany.mockReset().mockResolvedValue({ count: 1 });
  mockPrisma.instagramAccount.findUnique.mockResolvedValue({
    workspaceId: "workspace_123",
  });
  mockPrisma.operationalEvent.create.mockResolvedValue({});
  mockPrisma.botMessage.createMany.mockReset().mockResolvedValue({ count: 1 });
  mockPrisma.botMessage.findMany.mockReset().mockResolvedValue([]);
  mockPrisma.dmLog.count.mockReset().mockResolvedValue(0);
  mockPrisma.dmLog.findMany.mockReset().mockResolvedValue([]);
  mockPrisma.dmChat.upsert
    .mockReset()
    .mockResolvedValue({ id: "chat_1", historyCheckedAt: new Date(), humanRepliedAt: null });
  mockPrisma.dmChat.update.mockReset().mockResolvedValue({});
  mockPrisma.dmChat.updateMany.mockReset().mockResolvedValue({ count: 1 });
  mockPrisma.dmChat.findUnique.mockReset().mockResolvedValue(null);
  mockPrisma.dmEcho.findMany.mockReset().mockResolvedValue([]);
  mockGetUserProfile.mockReset().mockResolvedValue({ username: "dm_person", name: null });
  mockGetConversationWithUser.mockReset().mockResolvedValue([]);
  mockDecryptToken.mockReturnValue("decrypted_token");
  mockMatchKeywords.mockReturnValue({ matched: true, matchedKeyword: "LINK" });
  mockReserveWorkspaceDMSend.mockResolvedValue({
    allowed: true,
    reserved: true,
    remaining: 100,
    limit: 2000,
    periodStart: usagePeriodStart,
  });
  mockReserveDMSlot.mockResolvedValue({
    allowed: true,
    currentCount: 11,
    remainingDMs: 179,
    shouldRequeue: false,
    requeueDelayMs: 0,
    shouldSkip: false,
    reserved: true,
  });
  mockReleaseDMSlot.mockResolvedValue(0);
  mockReleaseWorkspaceDMReservation.mockResolvedValue({ count: 1 });
  mockSendPrivateReply.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_001",
  });
  mockSendPrivateReplyWithLinkButton.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_002",
  });
  mockSendPrivateReplyWithButton.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_003",
  });
  mockSendDirectMessageWithButton.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_004",
  });
  mockSendDirectMessage.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_005",
  });
  mockSendDirectMessageWithLinkButton.mockResolvedValue({
    recipient_id: "commenter_999",
    message_id: "msg_006",
  });
  mockGetUserFollowStatus.mockResolvedValue(true);
});

afterEach(() => {
  delete process.env.DM_AUTO_RULES;
});

describe("DM Worker — comments left on an ad", () => {
  it("also matches the organic post the ad was created from", async () => {
    const processor = getProcessor();

    // A boosted post: the comment carries the ad's media id, while the
    // campaign is bound to the post the ad was made from. Without the second
    // id in the query the comment matches nothing and is dropped silently.
    await processor(
      createMockJob({
        ...mockJobData,
        mediaId: "ad_media_999",
        originalMediaId: "media_101",
      })
    );

    expect(mockPrisma.automation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { postId: "ad_media_999" },
            { postId: "media_101" },
            { matchAnyPost: true },
          ],
        }),
      })
    );
    expect(mockSendPrivateReply).toHaveBeenCalled();
  });
});

describe("DM Worker — bot message ids", () => {
  it("marks worker sends so their ids are recorded", async () => {
    const processor = getProcessor();

    await processor(createMockJob());

    expect(mockSendPrivateReply).toHaveBeenCalled();
    expect(mockPrisma.botMessage.createMany).toHaveBeenCalledWith({
      data: [{ id: "msg_001" }],
      skipDuplicates: true,
    });
  });
});

describe("DM Worker — Full Pipeline", () => {
  it("should send a private reply for a matching comment", async () => {
    const processor = getProcessor();

    await processor(createMockJob());

    expect(mockPrisma.automation.findMany).toHaveBeenCalledWith({
      where: {
        OR: [{ postId: "media_101" }, { matchAnyPost: true }],
        isActive: true,
        instagramAccount: { instagramId: "ig_456" },
      },
      include: {
        instagramAccount: true,
        workspace: true,
        trackedLinks: {
          select: {
            slug: true,
            label: true,
            destinationUrl: true,
          },
          // Button order: position first, with createdAt and id only as
          // tie breakers, so tied rows can never come back swapped.
          orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        },
      },
      orderBy: { createdAt: "asc" },
    });
    expect(mockMatchKeywords).toHaveBeenCalledWith(
      "I want the LINK!",
      ["LINK", "PRICE"],
      true
    );
    expect(mockReserveWorkspaceDMSend).toHaveBeenCalledWith("workspace_123");
    expect(mockReserveDMSlot).toHaveBeenCalledWith("ig_456", 0);
    // A successful send keeps its slot; the release path is failure-only.
    expect(mockReleaseDMSlot).not.toHaveBeenCalled();
    expect(mockDecryptToken).toHaveBeenCalledWith("encrypted_token_abc");
    expect(mockSendPrivateReply).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hey commenter_user! Here is the link: https://example.com"
    );
    expect(mockReleaseWorkspaceDMReservation).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith({
      where: {
        automationId_commentId: {
          automationId: "auto_789",
          commentId: "comment_555",
        },
      },
      data: expect.objectContaining({ status: "SENT" }),
    });
  });

  it("should skip when no automations match the media", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    const processor = getProcessor();

    await processor(createMockJob());

    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.upsert).not.toHaveBeenCalled();
  });

  it("should skip when keywords do not match", async () => {
    mockMatchKeywords.mockReturnValue({ matched: false, matchedKeyword: null });
    const processor = getProcessor();

    await processor(createMockJob());

    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("should skip duplicate comments already sent", async () => {
    mockPrisma.dmLog.findUnique.mockResolvedValue({
      id: "existing_log",
      status: "SENT",
    });
    const processor = getProcessor();

    await processor(createMockJob());

    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("should skip when monthly plan limit is reached", async () => {
    mockReserveWorkspaceDMSend.mockResolvedValue({
      allowed: false,
      reserved: false,
      remaining: 0,
      limit: 100,
      periodStart: usagePeriodStart,
    });

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockReserveDMSlot).not.toHaveBeenCalled();
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "SKIPPED_PLAN_LIMIT" }),
      })
    );
  });

  it("should requeue and release monthly usage when rate limited", async () => {
    mockReserveDMSlot.mockResolvedValue({
      allowed: false,
      currentCount: 190,
      remainingDMs: 0,
      shouldRequeue: true,
      requeueDelayMs: 1800000,
      shouldSkip: false,
      reserved: false,
    });

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalledWith(
      "workspace_123",
      usagePeriodStart
    );
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockQueueAdd).toHaveBeenCalledWith(
      "process-comment",
      expect.objectContaining({
        commentId: "comment_555",
        requeueAttempt: 1,
      }),
      expect.objectContaining({
        delay: 1800000,
        jobId: "comment_ig_456_comment_555_retry_1",
      })
    );
  });

  it("should skip with SKIPPED_RATE_LIMIT after max requeue attempts", async () => {
    mockReserveDMSlot.mockResolvedValue({
      allowed: false,
      currentCount: 190,
      remainingDMs: 0,
      shouldRequeue: false,
      requeueDelayMs: 0,
      shouldSkip: true,
      reserved: false,
    });

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalledWith(
      "workspace_123",
      usagePeriodStart
    );
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "SKIPPED_RATE_LIMIT" }),
      })
    );
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("should log FAILED, release usage, and re-throw when private reply sending fails", async () => {
    const error = new RateLimitError("API Error");
    mockSendPrivateReply.mockRejectedValue(error);

    const processor = getProcessor();

    await expect(processor(createMockJob())).rejects.toThrow("API Error");
    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalledWith(
      "workspace_123",
      usagePeriodStart
    );
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith({
      where: {
        automationId_commentId: {
          automationId: "auto_789",
          commentId: "comment_555",
        },
      },
      data: expect.objectContaining({
        status: "FAILED",
        errorMessage: "API Error",
      }),
    });
  });

  it("should handle missing access token", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        instagramAccount: {
          ...mockAutomation.instagramAccount,
          accessToken: null,
        },
      },
    ]);

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          status: "FAILED",
          errorMessage: "No Instagram access token available",
        }),
      })
    );
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("should use 'there' when commenter name is not available", async () => {
    const processor = getProcessor();
    const jobDataWithoutName = {
      instagramAccountId: mockJobData.instagramAccountId,
      commentId: mockJobData.commentId,
      commentText: mockJobData.commentText,
      commenterId: mockJobData.commenterId,
      mediaId: mockJobData.mediaId,
    };

    await processor(createMockJob(jobDataWithoutName as typeof mockJobData));

    expect(mockSendPrivateReply).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hey there! Here is the link: https://example.com"
    );
  });

  it("should deliver tracked links as web_url buttons (one or two)", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        dmMessage: "Hey {username}! Here is the offer: {link}",
        linkButtonLabel: "Get offer",
        trackedLinks: [
          {
            slug: "abc123",
            label: "Primary campaign link",
            destinationUrl: "https://example.com",
          },
          {
            slug: "def456",
            label: "Book a call",
            destinationUrl: "https://example.com/book",
          },
        ],
      },
    ]);

    const processor = getProcessor();
    await processor(createMockJob());

    // Primary button title comes from linkButtonLabel; the second from its
    // own stored label. Both point at their tracked /r/<slug> URLs.
    expect(mockSendPrivateReplyWithLinkButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hey commenter_user! Here is the offer:",
      [
        { title: "Get offer", url: "http://localhost:3000/r/abc123" },
        { title: "Book a call", url: "http://localhost:3000/r/def456" },
      ]
    );
  });

  it("should send a follow-gate prompt when a non-follower comments", async () => {
    mockGetUserFollowStatus.mockResolvedValue(false); // not following yet
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        requireFollow: true,
        followPromptMessage: "Follow me first {username}, then tap 👇",
        followPromptButtonLabel: "I'm following ✅",
        trackedLinks: [
          {
            slug: "abc123",
            label: "Primary campaign link",
            destinationUrl: "https://example.com",
          },
        ],
      },
    ]);

    const processor = getProcessor();
    await processor(createMockJob());

    // The follow prompt goes out with a `followcheck:` postback button; the
    // link is NOT delivered yet.
    expect(mockSendPrivateReplyWithButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Follow me first commenter_user, then tap 👇",
      "I'm following ✅",
      "followcheck:auto_789"
    );
    expect(mockSendPrivateReplyWithLinkButton).not.toHaveBeenCalled();
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("should skip the prompt and send the link when the commenter already follows", async () => {
    mockGetUserFollowStatus.mockResolvedValue(true); // already following
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        requireFollow: true,
        followPromptMessage: "Follow me first, then tap 👇",
        followPromptButtonLabel: "I'm following ✅",
        dmMessage: "Hey {username}! Here is the offer: {link}",
        linkButtonLabel: "Get offer",
        trackedLinks: [
          {
            slug: "abc123",
            label: "Primary campaign link",
            destinationUrl: "https://example.com",
          },
        ],
      },
    ]);

    const processor = getProcessor();
    await processor(createMockJob());

    // Confirmed follower: no prompt, link delivered right away.
    expect(mockSendPrivateReplyWithButton).not.toHaveBeenCalled();
    expect(mockSendPrivateReplyWithLinkButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hey commenter_user! Here is the offer:",
      [{ title: "Get offer", url: "http://localhost:3000/r/abc123" }]
    );
  });

  it("should send the opening DM first (routing to the follow check) when both opening DM and follow-gate are on", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        openingDmEnabled: true,
        openingDmMessage: "Hey {username}, welcome!",
        openingDmButtonLabel: "Get the link",
        requireFollow: true,
        followPromptButtonLabel: "I'm following ✅",
        trackedLinks: [
          {
            slug: "abc123",
            label: "Primary campaign link",
            destinationUrl: "https://example.com",
          },
        ],
      },
    ]);

    const processor = getProcessor();
    await processor(createMockJob());

    // Opening DM goes out first; its button routes into the follow check.
    expect(mockSendPrivateReplyWithButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hey commenter_user, welcome!",
      "Get the link",
      "followcheck:auto_789:open"
    );
    // Follow status is verified on the tap, not at comment time.
    expect(mockGetUserFollowStatus).not.toHaveBeenCalled();
    expect(mockSendPrivateReplyWithLinkButton).not.toHaveBeenCalled();
  });

  it("should deliver the next DM from a read fallback when no button tap has sent it yet", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      trackedLinks: [],
    });

    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "reveal:auto_789",
        fallback: true,
      })
    );

    expect(mockPrisma.dmLog.findUnique).toHaveBeenCalledWith({
      where: {
        automationId_commentId: {
          automationId: "auto_789",
          commentId: "reveal:commenter_999",
        },
      },
    });
    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Hey commenter_user! Here is the link: https://example.com"
    );
  });

  it("should not deliver a read fallback when the button tap already sent the reveal", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      trackedLinks: [],
    });
    mockPrisma.dmLog.findUnique.mockResolvedValue({
      id: "existing_reveal",
      status: "SENT",
    });

    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "reveal:auto_789",
        fallback: true,
      })
    );

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("should not let a read fallback bypass the follow gate", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      requireFollow: true,
      trackedLinks: [],
    });
    mockGetUserFollowStatus.mockResolvedValue(false); // still not following

    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "reveal:auto_789",
        fallback: true,
      })
    );

    // Non-follower on a read fallback: no link, and no re-prompt spam either.
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockSendDirectMessageWithButton).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("should not let a read fallback through when follow status is unverifiable", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      requireFollow: true,
      trackedLinks: [],
    });
    // Instagram answers "User consent is required" until the person taps a
    // button, which is exactly the case of someone who only read the DM.
    mockGetUserFollowStatus.mockResolvedValue(null);

    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "reveal:auto_789",
        fallback: true,
      })
    );

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockSendDirectMessageWithButton).not.toHaveBeenCalled();
  });

  it("should deliver a follow-gated read fallback once the user follows", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      requireFollow: true,
      trackedLinks: [],
    });
    mockGetUserFollowStatus.mockResolvedValue(true);

    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "reveal:auto_789",
        fallback: true,
      })
    );

    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Hey commenter_user! Here is the link: https://example.com"
    );
  });

  it("should not log a failure when a read fallback hits a closed messaging window", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      trackedLinks: [],
    });
    mockSendDirectMessage.mockRejectedValue(
      new MetaApiError(10, undefined, undefined, "This message is sent outside of allowed window.")
    );

    const processor = getProcessor();
    // The window cannot reopen on its own, so this must not throw (no retries)
    // and must not leave a FAILED row the user can do nothing about.
    await expect(
      processor(
        createMockPostbackJob({
          instagramAccountId: "ig_456",
          userId: "commenter_999",
          payload: "reveal:auto_789",
          fallback: true,
        })
      )
    ).resolves.toBeUndefined();

    expect(mockPrisma.dmLog.upsert).not.toHaveBeenCalled();
    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalled();
  });

  it("should still log a failure for a real button tap that fails", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      trackedLinks: [],
    });
    mockSendDirectMessage.mockRejectedValueOnce(new Error("boom"));

    const processor = getProcessor();
    await expect(
      processor(
        createMockPostbackJob({
          instagramAccountId: "ig_456",
          userId: "commenter_999",
          payload: "reveal:auto_789",
        })
      )
    ).rejects.toThrow("boom");

    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ status: "FAILED" }),
      })
    );
  });
});

describe("DM Worker — one private reply per comment", () => {
  it("should skip a campaign when another already used the comment's private reply", async () => {
    mockPrisma.dmLog.findFirst.mockImplementation(
      async (args: { where?: { status?: string } } = {}) =>
        args.where?.status === "SENT"
          ? { automation: { name: "openreply 1" } }
          : { commenterName: "commenter_user" }
    );

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "SKIPPED_DEDUP",
          errorMessage: expect.stringContaining("openreply 1"),
        }),
      })
    );
  });

  it("should not fall back to a plain-text private reply when the window is the problem", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        trackedLinks: [
          {
            slug: "abc123",
            label: null,
            destinationUrl: "https://example.com",
          },
        ],
      },
    ]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValue(
      new MetaApiError(100, undefined, undefined, "The comment is invalid for a private reply")
    );

    const processor = getProcessor();
    await expect(processor(createMockJob())).rejects.toThrow(
      "The comment is invalid for a private reply"
    );

    // The reserved rate slot must be handed back when the send fails, so a
    // comment that never delivered a DM does not burn slots on each retry.
    expect(mockReleaseDMSlot).toHaveBeenCalledWith("ig_456");

    // A text retry on the same comment would fail identically and overwrite the
    // real reason, so it must not be attempted.
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
          errorMessage: expect.stringContaining("The comment is invalid for a private reply"),
        }),
      })
    );
  });

  it("should still fall back to plain text when the button template itself is rejected", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        trackedLinks: [
          {
            slug: "abc123",
            label: null,
            destinationUrl: "https://example.com",
          },
        ],
      },
    ]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValue(
      new MetaApiError(100, undefined, undefined, "Unsupported message template")
    );

    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockSendPrivateReply).toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "SENT" }),
      })
    );
  });
});

describe("DM Worker — DM keyword trigger", () => {
  const dmTriggerAutomation = {
    ...mockAutomation,
    dmTriggerEnabled: true,
    requireFollow: false,
    followPromptMessage: null,
    followPromptButtonLabel: null,
  };

  function createMockMessageJob(data: Record<string, unknown> = {}) {
    return {
      name: "process-message",
      data: {
        instagramAccountId: "ig_456",
        messageId: "mid_abc",
        messageText: "can I get the LINK?",
        senderId: "commenter_999",
        ...data,
      },
      id: "message_job_001",
      attemptsMade: 0,
    };
  }

  beforeEach(() => {
    mockPrisma.automation.findMany.mockResolvedValue([dmTriggerAutomation]);
  });

  it("should reply to a DM whose text matches the campaign keywords", async () => {
    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockPrisma.automation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          dmTriggerEnabled: true,
          isActive: true,
        }),
      })
    );
    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Hey commenter_user! Here is the link: https://example.com"
    );
    // Never a private reply — there is no comment to reply to.
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("should not reply when the DM text matches no keyword", async () => {
    mockMatchKeywords.mockReturnValue({ matched: false, matchedKeyword: null });

    const processor = getProcessor();
    await processor(createMockMessageJob({ messageText: "hello there" }));

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockSendDirectMessageWithLinkButton).not.toHaveBeenCalled();
  });

  it("should log the reply against the inbound message id for dedup", async () => {
    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          automationId_commentId: {
            automationId: "auto_789",
            commentId: "dm:mid_abc",
          },
        },
        create: expect.objectContaining({
          commenterId: "commenter_999",
          commentText: "can I get the LINK?",
          matchedKeyword: "LINK",
          status: "SENT",
        }),
      })
    );
  });

  it("should not re-send when this message was already answered", async () => {
    mockPrisma.dmLog.findUnique.mockResolvedValue({ status: "SENT" });

    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockReserveWorkspaceDMSend).not.toHaveBeenCalled();
  });

  it("should send the link as buttons when the campaign has tracked links", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...dmTriggerAutomation,
        linkButtonLabel: "Get it",
        trackedLinks: [
          {
            slug: "abc123",
            label: "Get it",
            destinationUrl: "https://example.com/offer",
          },
        ],
      },
    ]);

    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockSendDirectMessageWithLinkButton).toHaveBeenCalled();
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("should send the follow prompt instead of the link to a non-follower", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      { ...dmTriggerAutomation, requireFollow: true },
    ]);
    mockGetUserFollowStatus.mockResolvedValue(false);

    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockSendDirectMessageWithButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      expect.any(String),
      "I'm following ✅",
      "followcheck:auto_789"
    );
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  // First contact, so the gate is fail-closed like processComment: an
  // unverifiable status must not hand out the link.
  it("should send the follow prompt when follow status cannot be verified", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      { ...dmTriggerAutomation, requireFollow: true },
    ]);
    mockGetUserFollowStatus.mockResolvedValue(null);

    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockSendDirectMessageWithButton).toHaveBeenCalled();
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("should skip and log when the workspace is over its monthly limit", async () => {
    mockReserveWorkspaceDMSend.mockResolvedValue({
      allowed: false,
      reserved: false,
      remaining: 0,
      limit: 2000,
      periodStart: usagePeriodStart,
    });

    const processor = getProcessor();
    await processor(createMockMessageJob());

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: "SKIPPED_PLAN_LIMIT" }),
      })
    );
  });

  it("should release the usage reservation and rethrow when the send fails", async () => {
    mockSendDirectMessage.mockRejectedValue(new Error("Meta is down"));

    const processor = getProcessor();
    await expect(processor(createMockMessageJob())).rejects.toThrow(
      "Meta is down"
    );

    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalledWith(
      "workspace_123",
      usagePeriodStart
    );
    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: "FAILED" }),
      })
    );
  });
});

describe("Zernio worker routing", () => {
  it("fails open on unknown follow status and sends once through the selected provider", async () => {
    mockPrisma.zernioConnection.findUnique.mockResolvedValue({
      apiKey: "encrypted_key",
    });
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...mockAutomation,
        requireFollow: true,
        instagramAccount: {
          ...mockAutomation.instagramAccount,
          provider: "ZERNIO",
          workspaceId: "workspace_123",
          zernioAccountId: "zernio_selected",
          accessToken: "",
        },
      },
    ]);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            isFollower: null,
            unavailableReason: "consent_required",
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ messageId: "sent" }))
      );
    vi.stubGlobal("fetch", fetchMock);
    try {
      await getProcessor()(createMockJob());
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][0]).toContain(
        "/inbox/comments/media_101/comment_555/private-reply"
      );
      expect(JSON.parse(fetchMock.mock.calls[1][1].body).accountId).toBe(
        "zernio_selected"
      );
      expect(mockSendPrivateReply).not.toHaveBeenCalled();
      expect(mockSendPrivateReplyWithButton).not.toHaveBeenCalled();
      expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "SENT" }),
        })
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it("stops BullMQ retries after an ambiguous Zernio direct-message outcome", async () => {
  mockPrisma.zernioConnection.findUnique.mockResolvedValue({
    apiKey: "encrypted",
  });
  mockPrisma.automation.findFirst.mockResolvedValue({
    ...mockAutomation,
    instagramAccount: {
      ...mockAutomation.instagramAccount,
      provider: "ZERNIO",
      workspaceId: "workspace_123",
      zernioAccountId: "remote",
      accessToken: "",
    },
  });
  const fetchMock = vi.fn().mockRejectedValue(new Error("connection reset"));
  vi.stubGlobal("fetch", fetchMock);
  try {
    await expect(getProcessor()(createMockPostbackJob())).rejects.toMatchObject(
      {
        name: "UnrecoverableError",
        message: expect.stringContaining("Inspect the Instagram inbox"),
      }
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('binds queued comments to the local connection that received them', async () => {
  mockPrisma.automation.findMany.mockResolvedValue([]);
  const job = createMockJob();
  Object.assign(job.data, { accountConnectionId: 'original-connection' });
  await getProcessor()(job);
  expect(mockPrisma.automation.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ instagramAccountId: 'original-connection' }) }));
});

it('never automatically resends a private reply with an unconfirmed delivery', async () => {
  mockPrisma.dmLog.findUnique.mockResolvedValue({ status: 'FAILED', dmDeliveryUnconfirmed: true, publicReplySentAt: null });
  await getProcessor()(createMockJob());
  expect(mockSendPrivateReply).not.toHaveBeenCalled();
  expect(mockSendPrivateReplyWithButton).not.toHaveBeenCalled();
  expect(mockPrisma.dmLog.update).not.toHaveBeenCalled();
});

it('keeps an unconfirmed public reply untouched after the DM was delivered', async () => {
  mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, publicReplyEnabled: true, publicReplyMessage: 'Thanks!', publicReplyMessages: [] }]);
  mockPrisma.dmLog.findUnique.mockResolvedValue({ status: 'SENT', publicReplyDeliveryUnconfirmed: true, publicReplySentAt: null });
  await getProcessor()(createMockJob());
  expect(mockPrisma.dmLog.update).not.toHaveBeenCalled();
});

describe("durable Zernio postback delivery", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    const claims = new Set<string>();
    mockPrisma.postbackDelivery.create.mockImplementation(
      async ({ data }: { data: { id: string } }) => {
        if (claims.has(data.id)) throw { code: "P2002" };
        claims.add(data.id);
        return data;
      },
    );
    mockPrisma.postbackDelivery.delete.mockImplementation(
      async ({ where }: { where: { id: string } }) => {
        claims.delete(where.id);
      },
    );
    mockPrisma.zernioConnection.findUnique.mockResolvedValue({
      apiKey: "encrypted",
    });
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      instagramAccount: {
        ...mockAutomation.instagramAccount,
        provider: "ZERNIO",
        workspaceId: "workspace_123",
        zernioAccountId: "remote",
        accessToken: "",
      },
    });
    fetchMock = vi.fn();
  });

  function tap(mid: string) {
    return createMockPostbackJob({
      instagramAccountId: "ig_456",
      userId: "commenter_999",
      payload: "reveal:auto_789",
      mid,
    });
  }

  it("retains an uncertain tap across a newer successful tap and queue eviction", async () => {
    fetchMock
      .mockImplementation(
        async () =>
          new Response(JSON.stringify({ data: { messageId: "new-tap" } })),
      )
      .mockRejectedValueOnce(new Error("connection reset"));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const process = getProcessor();
      await expect(process(tap("old"))).rejects.toMatchObject({
        name: "UnrecoverableError",
      });
      await process(tap("new"));
      await process({ ...tap("old"), id: "redelivery-job" });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(mockPrisma.postbackDelivery.delete).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("deduplicates successful old taps while permitting each distinct new mid", async () => {
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify({ data: { messageId: "sent" } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const process = getProcessor();
      await process(tap("first"));
      await process(tap("second"));
      await process({ ...tap("first"), id: "after-retention" });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("releases a claim on a confirmed rejection so the same tap can retry", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("{}", { status: 429 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { messageId: "sent" } })),
      );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const process = getProcessor();
      await expect(process(tap("retry"))).rejects.toThrow();
      await process(tap("retry"));
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(mockPrisma.postbackDelivery.delete).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("claims concurrent deliveries of the same tap before either can send twice", async () => {
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify({ data: { messageId: "sent" } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const process = getProcessor();
      await Promise.all([
        process(tap("concurrent")),
        process({ ...tap("concurrent"), id: "other-job" }),
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("deduplicates follow-gate prompts as well as reveal messages", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...mockAutomation,
      requireFollow: true,
      instagramAccount: {
        ...mockAutomation.instagramAccount,
        provider: "ZERNIO",
        workspaceId: "workspace_123",
        zernioAccountId: "remote",
        accessToken: "",
      },
    });
    fetchMock.mockImplementation(
      async (_url: string, init: { method: string }) =>
        new Response(
          JSON.stringify(
            init.method === "GET"
              ? { isFollower: false }
              : { data: { messageId: "prompt" } },
          ),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const process = getProcessor();
      const followTap = tap("follow");
      // The prompt goes out on the last delayed re-check — an earlier false
      // only queues the next one — so exercise that pass: that is where the
      // prompt is sent, and where a redelivery must not send it a second time.
      followTap.data = {
        ...followTap.data,
        payload: "followcheck:auto_789",
        followRecheck: true,
        followRecheckAttempt: 2,
      };
      await process(followTap);
      await process({ ...followTap, id: "redelivery" });
      expect(
        fetchMock.mock.calls.filter(([, init]) => init.method === "POST"),
      ).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("DM Worker — follow-gate re-check", () => {
  const gated = { ...mockAutomation, requireFollow: true, trackedLinks: [] };

  it("re-checks a first false follow later instead of rejecting the tap", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(gated);
    mockGetUserFollowStatus.mockResolvedValue(false);

    await getProcessor()(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "followcheck:auto_789",
      })
    );

    // Nothing is sent yet: a brand-new follow may simply not have registered.
    expect(mockSendDirectMessageWithButton).not.toHaveBeenCalled();
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockQueueAdd).toHaveBeenCalledWith(
      "process-postback",
      expect.objectContaining({ followRecheck: true, userId: "commenter_999" }),
      expect.objectContaining({ delay: expect.any(Number) })
    );
  });

  it("prompts and records the rejection when the last re-check still finds no follow", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(gated);
    mockGetUserFollowStatus.mockResolvedValue(false);

    await getProcessor()(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "followcheck:auto_789",
        followRecheck: true,
        followRecheckAttempt: 2,
      })
    );

    expect(mockSendDirectMessageWithButton).toHaveBeenCalledTimes(1);
    expect(mockPrisma.operationalEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          message: "Follow gate rejected a button tap",
        }),
      })
    );
    // A re-check never queues another re-check.
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it("buckets the re-check id by time so a later tap is not blocked by an old job", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(gated);
    mockGetUserFollowStatus.mockResolvedValue(false);

    await getProcessor()(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "followcheck:auto_789",
      })
    );

    const [, , opts] = mockQueueAdd.mock.calls[0];
    // A fixed per-user id would collide with the retained completed job of an
    // earlier re-check and be dropped silently by BullMQ.
    expect(opts.jobId).toMatch(/^postback_recheck_auto_789_commenter_999_1_\d+$/);
  });

  it("checks twice: soon after the tap, then again before giving up", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(gated);
    mockGetUserFollowStatus.mockResolvedValue(false);
    const tap = {
      instagramAccountId: "ig_456",
      userId: "commenter_999",
      payload: "followcheck:auto_789",
    };

    await getProcessor()(createMockPostbackJob(tap));
    expect(mockQueueAdd).toHaveBeenLastCalledWith(
      "process-postback",
      expect.objectContaining({ followRecheckAttempt: 1 }),
      expect.objectContaining({ delay: 20_000 })
    );

    await getProcessor()(
      createMockPostbackJob({ ...tap, followRecheck: true, followRecheckAttempt: 1 })
    );
    expect(mockQueueAdd).toHaveBeenLastCalledWith(
      "process-postback",
      expect.objectContaining({ followRecheckAttempt: 2 }),
      expect.objectContaining({ delay: 40_000 })
    );
    // Neither pass has given up yet, so neither re-sends the prompt.
    expect(mockSendDirectMessageWithButton).not.toHaveBeenCalled();
  });

  it("treats a re-check queued before counting existed as the first one done", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(gated);
    mockGetUserFollowStatus.mockResolvedValue(false);

    await getProcessor()(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "followcheck:auto_789",
        followRecheck: true,
      })
    );

    expect(mockQueueAdd).toHaveBeenCalledWith(
      "process-postback",
      expect.objectContaining({ followRecheckAttempt: 2 }),
      expect.anything()
    );
    expect(mockSendDirectMessageWithButton).not.toHaveBeenCalled();
  });

  it("prompts a non-follower right away when the tap came from the opening DM", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(gated);
    mockGetUserFollowStatus.mockResolvedValue(false);

    await getProcessor()(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "followcheck:auto_789:open",
      })
    );

    // Tapping the opening DM is not a claim to follow, so there is nothing to
    // wait for: the follow prompt goes out now, not after the re-check delay.
    expect(mockSendDirectMessageWithButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      expect.any(String),
      expect.any(String),
      "followcheck:auto_789"
    );
    expect(mockQueueAdd).not.toHaveBeenCalled();
    // Nor is it a rejection: they were never told to follow before this.
    expect(mockPrisma.operationalEvent.create).not.toHaveBeenCalled();
  });
});

describe("DM Worker — follow re-check acknowledgement", () => {
  const gated = { ...mockAutomation, requireFollow: true, trackedLinks: [] };
  const tap = {
    instagramAccountId: "ig_456",
    userId: "commenter_999",
    payload: "followcheck:auto_789",
  };
  const mockRedisSet = vi.fn();

  beforeEach(() => {
    process.env.FOLLOW_RECHECK_ACK_MESSAGE = "Dame unos segundos que lo verifico";
    mockRedisSet.mockReset().mockResolvedValue("OK");
    vi.mocked(getRedisConnection).mockReturnValue({ set: mockRedisSet } as never);
    mockPrisma.automation.findFirst.mockResolvedValue(gated);
    mockGetUserFollowStatus.mockResolvedValue(false);
  });

  afterEach(() => {
    delete process.env.FOLLOW_RECHECK_ACK_MESSAGE;
  });

  it("answers a not-yet-visible follow right away instead of leaving the chat silent", async () => {
    await getProcessor()(createMockPostbackJob(tap));

    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Dame unos segundos que lo verifico"
    );
    // The re-check is still what decides; the acknowledgement only fills the wait.
    expect(mockQueueAdd).toHaveBeenCalledWith(
      "process-postback",
      expect.objectContaining({ followRecheckAttempt: 1 }),
      expect.anything()
    );
  });

  it("acknowledges a burst of taps only once", async () => {
    mockRedisSet.mockResolvedValueOnce("OK").mockResolvedValueOnce(null);

    await getProcessor()(createMockPostbackJob(tap));
    await getProcessor()(createMockPostbackJob(tap));

    expect(mockSendDirectMessage).toHaveBeenCalledTimes(1);
  });

  it("does not acknowledge again on the re-check passes", async () => {
    await getProcessor()(
      createMockPostbackJob({ ...tap, followRecheck: true, followRecheckAttempt: 1 })
    );

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("still re-checks when the acknowledgement cannot be sent", async () => {
    mockSendDirectMessage.mockRejectedValueOnce(new Error("boom"));

    await expect(getProcessor()(createMockPostbackJob(tap))).resolves.toBeUndefined();
    expect(mockQueueAdd).toHaveBeenCalledWith(
      "process-postback",
      expect.objectContaining({ followRecheckAttempt: 1 }),
      expect.anything()
    );
  });

  it("sends nothing extra when no acknowledgement message is configured", async () => {
    delete process.env.FOLLOW_RECHECK_ACK_MESSAGE;

    await getProcessor()(createMockPostbackJob(tap));

    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockRedisSet).not.toHaveBeenCalled();
  });
});

describe("ambiguous Meta sends and durable comment claims", () => {
  const withLinks = { ...mockAutomation, trackedLinks: [{ slug: "resource", label: null, destinationUrl: "https://example.com" }] };

  it("never falls back or retries Meta code 1, even though Meta may have sent the message", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([withLinks]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValue(new MetaApiError(1, undefined, undefined, "An unknown error has occurred."));
    await expect(getProcessor()(createMockJob())).rejects.toMatchObject({ name: "UnrecoverableError" });
    expect(mockSendPrivateReplyWithLinkButton).toHaveBeenCalledTimes(1);
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", dmDeliveryUnconfirmed: true }) }));
    expect(mockReleaseDMSlot).not.toHaveBeenCalled();
    expect(mockReleaseWorkspaceDMReservation).not.toHaveBeenCalled();
  });

  it("retains the fallback's uncertain outcome instead of replacing it with the first rejection", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([withLinks]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValue(new MetaApiError(100, undefined, undefined, "Unsupported message template"));
    mockSendPrivateReply.mockRejectedValue(new Error("Connection reset after send"));
    await expect(getProcessor()(createMockJob())).rejects.toMatchObject({ name: "UnrecoverableError", message: expect.stringContaining("Connection reset after send") });
    expect(mockSendPrivateReply).toHaveBeenCalledTimes(1);
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ dmDeliveryUnconfirmed: true }) }));
  });

  it("blocks the historical code 1 failures before any further network send", async () => {
    mockPrisma.dmLog.findUnique.mockResolvedValue({ status: "FAILED", attempts: 1, errorMessage: "MetaApiError 1: An unknown error has occurred.", dmDeliveryUnconfirmed: false });
    await getProcessor()(createMockJob());
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(expect.objectContaining({ data: { dmDeliveryUnconfirmed: true } }));
  });

  it("cannot reset the lifetime attempt limit by enqueueing a new job", async () => {
    mockPrisma.dmLog.findUnique.mockResolvedValue({ status: "FAILED", attempts: 3, dmDeliveryUnconfirmed: false });
    await getProcessor()({ ...createMockJob(), id: "new-poll-job", attemptsMade: 0 });
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.updateMany).not.toHaveBeenCalled();
  });

  it("allows only the claim winner to send when webhook and polling overlap", async () => {
    let claimed = false;
    mockPrisma.dmLog.updateMany.mockImplementation(async () => {
      if (claimed) return { count: 0 };
      claimed = true;
      return { count: 1 };
    });
    const process = getProcessor();
    await Promise.all([process(createMockJob()), process({ ...createMockJob(), id: "poll-job" })]);
    expect(mockSendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it("keeps the pre-send claim when both success and failure log writes fail", async () => {
    mockPrisma.dmLog.update.mockRejectedValue(new Error("Database unavailable"));
    const process = getProcessor();
    await expect(process(createMockJob())).rejects.toThrow("Database unavailable");
    expect(mockPrisma.dmLog.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ dmDeliveryUnconfirmed: true }) }));
    mockPrisma.dmLog.findUnique.mockResolvedValue({ status: "PENDING", attempts: 1, dmDeliveryUnconfirmed: true });
    await process({ ...createMockJob(), id: "retry-after-db-recovers" });
    expect(mockSendPrivateReply).toHaveBeenCalledTimes(1);
    expect(mockReleaseWorkspaceDMReservation).not.toHaveBeenCalled();
  });

  it("does not send at all when storing the claim fails", async () => {
    mockPrisma.dmLog.updateMany.mockRejectedValue(new Error("Database unavailable"));
    await expect(getProcessor()(createMockJob())).rejects.toThrow("Database unavailable");
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });
});

it("deduplicates a redelivered Meta button tap after queue retention expires", async () => {
  const claims = new Set<string>();
  mockPrisma.postbackDelivery.create.mockImplementation(async ({ data }: { data: { id: string } }) => {
    if (claims.has(data.id)) throw { code: "P2002" };
    claims.add(data.id);
    return data;
  });
  mockPrisma.automation.findFirst.mockResolvedValue(mockAutomation);
  const data = { instagramAccountId: "ig_456", userId: "commenter_999", payload: "reveal:auto_789", mid: "same-meta-tap" };
  const process = getProcessor();
  await process(createMockPostbackJob(data));
  await process({ ...createMockPostbackJob(data), id: "redelivered-after-eviction" });
  expect(mockSendDirectMessage).toHaveBeenCalledTimes(1);
});

it("retains the public reply claim if sending succeeded but its log write failed", async () => {
  const { sendCommentReply } = await import("@/lib/meta/client");
  vi.mocked(sendCommentReply).mockResolvedValue({ id: "public-reply" });
  mockPrisma.automation.findMany.mockResolvedValue([{ ...mockAutomation, publicReplyEnabled: true, publicReplyMessages: ["Sent!"] }]);
  mockPrisma.dmLog.update.mockRejectedValueOnce(new Error("Lost database connection after public send"));
  const process = getProcessor();
  await process(createMockJob());
  expect(mockPrisma.dmLog.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ publicReplyDeliveryUnconfirmed: true }) }));
  mockPrisma.dmLog.findUnique.mockResolvedValue({ status: "SENT", publicReplyDeliveryUnconfirmed: true });
  await process({ ...createMockJob(), id: "next-poll" });
  expect(sendCommentReply).toHaveBeenCalledTimes(1);
  expect(mockSendPrivateReply).toHaveBeenCalledTimes(1);
});

describe("DM Worker — second button (work or hire)", () => {
  const choiceAutomation = {
    ...mockAutomation,
    dmMessage: "Hi {username}! Are you looking for work, or looking to hire us?",
    linkButtonLabel: "Looking for work",
    secondButtonLabel: "Looking to hire us",
    secondButtonReply: "Great! Tell us the job, the city and the date.",
    trackedLinks: [
      { slug: "apply1", label: "Apply", destinationUrl: "https://crew-kit.vercel.app/ya/en" },
    ],
  };

  it("sends the Apply link button and the hire button in one private reply", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([choiceAutomation]);
    const processor = getProcessor();
    await processor(createMockJob());

    expect(mockSendPrivateReplyWithLinkButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "comment_555",
      "Hi commenter_user! Are you looking for work, or looking to hire us?",
      [
        { title: "Looking for work", url: "http://localhost:3000/r/apply1" },
        { title: "Looking to hire us", payload: "ask:auto_789" },
      ]
    );
  });

  it("keeps a slot for the hire button when there are three links", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...choiceAutomation,
        trackedLinks: [
          { slug: "a", label: "A", destinationUrl: "https://a.example" },
          { slug: "b", label: "B", destinationUrl: "https://b.example" },
          { slug: "c", label: "C", destinationUrl: "https://c.example" },
        ],
      },
    ]);
    const processor = getProcessor();
    await processor(createMockJob());

    const buttons = mockSendPrivateReplyWithLinkButton.mock.calls[0][4];
    expect(buttons).toHaveLength(3);
    expect(buttons[2]).toEqual({ title: "Looking to hire us", payload: "ask:auto_789" });
  });

  it("does not show the hire button unless both label and reply are set", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      { ...choiceAutomation, secondButtonReply: "  " },
    ]);
    const processor = getProcessor();
    await processor(createMockJob());

    const buttons = mockSendPrivateReplyWithLinkButton.mock.calls[0][4];
    expect(buttons).toEqual([
      { title: "Looking for work", url: "http://localhost:3000/r/apply1" },
    ]);
  });

  it("answers a hire tap with the reply text as a plain DM and logs it", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue(choiceAutomation);
    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "ask:auto_789",
        mid: "mid_1",
      })
    );

    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Great! Tell us the job, the city and the date."
    );
    expect(mockSendDirectMessageWithLinkButton).not.toHaveBeenCalled();
    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          automationId_commentId: { automationId: "auto_789", commentId: "ask:mid_1" },
        },
        create: expect.objectContaining({ status: "SENT" }),
      })
    );
  });

  it("never answers the hire button from a read fallback", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(choiceAutomation);
    const processor = getProcessor();
    await processor(
      createMockPostbackJob({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "ask:auto_789",
        fallback: true,
      })
    );
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("ignores a hire tap for a campaign with no reply text, or another account's campaign", async () => {
    const processor = getProcessor();
    mockPrisma.automation.findFirst.mockResolvedValue({ ...choiceAutomation, secondButtonReply: null });
    await processor(createMockPostbackJob({ instagramAccountId: "ig_456", userId: "u", payload: "ask:auto_789" }));
    mockPrisma.automation.findFirst.mockResolvedValue(choiceAutomation);
    await processor(createMockPostbackJob({ instagramAccountId: "ig_other", userId: "u", payload: "ask:auto_789" }));
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("keeps the hire button on the button-tap reveal path (opening DM campaigns)", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(choiceAutomation);
    const processor = getProcessor();
    await processor(createMockPostbackJob());
    expect(mockSendDirectMessageWithLinkButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Hi commenter_user! Are you looking for work, or looking to hire us?",
      [
        { title: "Looking for work", url: "http://localhost:3000/r/apply1" },
        { title: "Looking to hire us", payload: "ask:auto_789" },
      ]
    );
  });

  it("spells the hire choice out when Meta rejects the button template", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([choiceAutomation]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValueOnce(
      new MetaApiError(100, undefined, undefined, "Unsupported message template")
    );
    const processor = getProcessor();
    await processor(createMockJob());
    expect(mockSendPrivateReply).toHaveBeenCalledTimes(1);
    expect(String(mockSendPrivateReply.mock.calls[0][3])).toContain(
      "Looking to hire us: Great! Tell us the job, the city and the date."
    );
  });

  it("keeps the labelled Apply link in the plain-text fallback of a hire-button campaign", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([choiceAutomation]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValueOnce(
      new MetaApiError(100, undefined, undefined, "Unsupported message template")
    );
    const processor = getProcessor();
    await processor(createMockJob());
    expect(mockSendPrivateReply.mock.calls[0][3]).toBe(
      "Hi commenter_user! Are you looking for work, or looking to hire us?\n\n" +
        "Looking for work: http://localhost:3000/r/apply1\n\n" +
        "Looking to hire us: Great! Tell us the job, the city and the date."
    );
  });

  const twoLinkAutomation = {
    ...choiceAutomation,
    linkButtonLabel: "Work / Trabajo",
    secondButtonLabel: null,
    secondButtonReply: null,
    trackedLinks: [
      { slug: "work1", label: null, destinationUrl: "https://crew-kit.vercel.app/ya" },
      { slug: "hire1", label: "Hire us / Contratar", destinationUrl: "https://yacleaning.com/#contact" },
    ],
  };
  const twoLinkFallback =
    "Hi commenter_user! Are you looking for work, or looking to hire us?\n\n" +
    "Work / Trabajo: http://localhost:3000/r/work1\n" +
    "Hire us / Contratar: http://localhost:3000/r/hire1";

  it("labels both links in the plain-text fallback of a two-link campaign", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([twoLinkAutomation]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValueOnce(
      new MetaApiError(100, undefined, undefined, "Unsupported message template")
    );
    const processor = getProcessor();
    await processor(createMockJob());
    expect(mockSendPrivateReply.mock.calls[0][3]).toBe(twoLinkFallback);
  });

  it("does not repeat the first link when the message has a {link} marker", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      { ...twoLinkAutomation, dmMessage: `${twoLinkAutomation.dmMessage} {link}` },
    ]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValueOnce(
      new MetaApiError(100, undefined, undefined, "Unsupported message template")
    );
    const processor = getProcessor();
    await processor(createMockJob());
    expect(mockSendPrivateReply.mock.calls[0][3]).toBe(twoLinkFallback);
  });

  it.each([
    ["inline when the message has a {link} marker", "Here it is: {link} Enjoy!", "Here it is: http://localhost:3000/r/one Enjoy!"],
    ["on its own line when the message has no marker", "Here it is!", "Here it is!\n\nGet it: http://localhost:3000/r/one"],
  ])("puts a single link %s", async (_name, dmMessage, expected) => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...twoLinkAutomation,
        dmMessage,
        linkButtonLabel: "Get it",
        trackedLinks: [{ slug: "one", label: null, destinationUrl: "https://example.com/one" }],
      },
    ]);
    mockSendPrivateReplyWithLinkButton.mockRejectedValueOnce(
      new MetaApiError(100, undefined, undefined, "Unsupported message template")
    );
    const processor = getProcessor();
    await processor(createMockJob());
    expect(mockSendPrivateReply.mock.calls[0][3]).toBe(expected);
  });

  it("labels both links in the fallback on the button-tap path too", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(twoLinkAutomation);
    mockSendDirectMessageWithLinkButton.mockRejectedValueOnce(
      new MetaApiError(100, undefined, undefined, "Unsupported message template")
    );
    const processor = getProcessor();
    await processor(createMockPostbackJob());
    expect(mockSendDirectMessage.mock.calls[0][3]).toBe(twoLinkFallback);
  });

  it("does not send the Apply link when the hire button is tapped", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(choiceAutomation);
    const processor = getProcessor();
    await processor(createMockPostbackJob({ instagramAccountId: "ig_456", userId: "u", payload: "ask:auto_789", mid: "m2" }));
    for (const call of mockSendDirectMessage.mock.calls) {
      expect(String(call[3])).not.toContain("/r/apply1");
    }
  });

  it("emails a hire alert once per tap, after the reply is sent", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(choiceAutomation);
    mockPrisma.dmLog.findFirst.mockResolvedValue({ commenterName: "maria_h" });
    const order: string[] = [];
    mockSendDirectMessage.mockImplementationOnce(async () => {
      order.push("reply");
      return { message_id: "m" };
    });
    mockSendHireAlert.mockImplementationOnce(async () => {
      order.push("alert");
    });
    const processor = getProcessor();
    await processor(createMockPostbackJob({ instagramAccountId: "ig_456", userId: "u_1", payload: "ask:auto_789", mid: "mid_7" }));

    expect(mockSendHireAlert).toHaveBeenCalledTimes(1);
    expect(mockSendHireAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        automation: choiceAutomation,
        userId: "u_1",
        username: "maria_h",
        kind: "HIRE_TAP",
        dedupeKey: "tap:auto_789:mid_7",
      })
    );
    expect(order).toEqual(["reply", "alert"]);
  });

  it("still emails the hire alert when the reply fails", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(choiceAutomation);
    mockSendDirectMessage.mockRejectedValueOnce(new Error("boom"));
    const processor = getProcessor();
    await expect(
      processor(createMockPostbackJob({ instagramAccountId: "ig_456", userId: "u_1", payload: "ask:auto_789", mid: "mid_8" }))
    ).rejects.toThrow();
    expect(mockSendHireAlert).toHaveBeenCalledWith(expect.objectContaining({ dedupeKey: "tap:auto_789:mid_8" }));
  });

  it("does not alert for a tap on another account's campaign", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(choiceAutomation);
    const processor = getProcessor();
    await processor(createMockPostbackJob({ instagramAccountId: "ig_other", userId: "u", payload: "ask:auto_789", mid: "m3" }));
    expect(mockSendHireAlert).not.toHaveBeenCalled();
  });

  it("checks every inbound DM for a hire reply, even with no DM-trigger campaign", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    const processor = getProcessor();
    const job = {
      name: "process-message",
      data: { instagramAccountId: "ig_456", messageId: "mid_r", messageText: "Final clean in Katy", senderId: "u_1" },
      id: "message_job_r",
      attemptsMade: 0,
    };
    await processor(job);
    expect(mockAlertOnHireReply).toHaveBeenCalledWith(job.data);
  });

  it("checks for a hire reply even when answering the DM throws", async () => {
    mockPrisma.automation.findMany.mockRejectedValueOnce(new Error("db down"));
    const processor = getProcessor();
    const job = {
      name: "process-message",
      data: { instagramAccountId: "ig_456", messageId: "mid_s", messageText: "hola", senderId: "u_2" },
      id: "message_job_s",
      attemptsMade: 0,
    };
    await expect(processor(job)).rejects.toThrow("db down");
    expect(mockAlertOnHireReply).toHaveBeenCalledWith(job.data);
  });
});

describe("DM Worker — automatic answer to a typed message", () => {
  const account = { ...mockAutomation.instagramAccount };
  const automation = {
    ...mockAutomation,
    instagramAccount: account,
    typedReplyMessage: "Thanks {username}! We got your message.",
    askPhoneMessage: "Thanks! What is your phone number?",
    phoneThanksMessage: "Perfect. We have your number.",
  };
  const tapLog = { id: "log_tap", commentId: "ask:mid_1", commenterName: "maria_h", automation };
  const job = (data: Record<string, unknown> = {}) => ({
    name: "process-message",
    data: { instagramAccountId: "ig_456", messageId: "mid_t", messageText: "Final clean in Katy, Friday", senderId: "u_1", ...data },
    id: "message_job_t",
    attemptsMade: 0,
  });
  let claims: Set<string>;
  // The worker also asks whether a keyword campaign answered (commentId "dm:..."); by default none did.
  const latestIs = (log: unknown) =>
    mockPrisma.dmLog.findFirst.mockImplementation(async (args: { where: { commentId?: string } }) =>
      args.where.commentId ? null : log
    );

  beforeEach(() => {
    claims = new Set();
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.dmLog.findUnique.mockResolvedValue(null);
    latestIs(tapLog);
    mockPrisma.postbackDelivery.create.mockImplementation(async ({ data }: { data: { id: string } }) => {
      if (claims.has(data.id)) throw Object.assign(new Error("dup"), { code: "P2002" });
      claims.add(data.id);
      return data;
    });
  });

  const sentTexts = () => mockSendDirectMessage.mock.calls.map((c) => c[3]);

  it("asks for the phone number after a hire tap, then confirms it", async () => {
    const processor = getProcessor();
    await processor(job());
    await processor(job({ messageId: "mid_u", messageText: "713-555-0100" }));
    expect(sentTexts()).toEqual(["Thanks! What is your phone number?", "Perfect. We have your number."]);
  });

  it("answers a burst of quick messages only once", async () => {
    const processor = getProcessor();
    await Promise.all([
      processor(job({ messageId: "a", messageText: "Final clean" })),
      processor(job({ messageId: "b", messageText: "in Katy" })),
      processor(job({ messageId: "c", messageText: "Friday" })),
    ]);
    expect(sentTexts()).toEqual(["Thanks! What is your phone number?"]);
  });

  it("does not ask for the phone later when the first message already had it", async () => {
    const processor = getProcessor();
    await processor(job({ messageText: "Final clean, call 713-555-0100" }));
    await processor(job({ messageId: "mid_v", messageText: "It is 2,400 sq ft" }));
    expect(sentTexts()).toEqual(["Perfect. We have your number."]);
  });

  it("answers a photo with no words, and does not run keyword campaigns on it", async () => {
    const processor = getProcessor();
    await processor(job({ messageText: "", hasMedia: true }));
    expect(sentTexts()).toEqual(["Thanks! What is your phone number?"]);
    expect(mockPrisma.automation.findMany).not.toHaveBeenCalled();
  });

  it("sends the plain thanks, with the name, to someone who never tapped Hire us", async () => {
    latestIs({ ...tapLog, id: "log_c", commentId: "1789" });
    const processor = getProcessor();
    await processor(job());
    expect(sentTexts()).toEqual(["Thanks maria_h! We got your message."]);
  });

  it("looks at the newest DM from any campaign on this account in the last 7 days", async () => {
    latestIs(null);
    const processor = getProcessor();
    await processor(job());
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    const { where, orderBy } = mockPrisma.dmLog.findFirst.mock.calls[0][0];
    expect(orderBy).toEqual({ createdAt: "desc" });
    expect(where).toEqual({
      commenterId: "u_1",
      status: "SENT",
      instagramAccount: { instagramId: "ig_456" },
      createdAt: { gte: expect.any(Date) },
      NOT: { commentId: { startsWith: "dm:" } },
    });
    expect((Date.now() - (where.createdAt.gte as Date).getTime()) / 86_400_000).toBeCloseTo(7, 1);
  });

  it.each([
    ["has no scripted answers (they moved on to another post)", { typedReplyMessage: null, askPhoneMessage: null, phoneThanksMessage: null }],
    ["is switched off", { isActive: false }],
  ])("stays quiet when the newest DM's campaign %s", async (_name, changes) => {
    latestIs({ ...tapLog, automation: { ...automation, ...changes } });
    const processor = getProcessor();
    await processor(job());
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("never asks for the phone after it was given, even with no phone thank-you set", async () => {
    latestIs({ ...tapLog, automation: { ...automation, phoneThanksMessage: null } });
    const processor = getProcessor();
    await processor(job({ messageText: "713-555-0100" }));
    await processor(job({ messageId: "mid_w", messageText: "It is 2,400 sq ft" }));
    expect(sentTexts()).toEqual(["Thanks maria_h! We got your message."]);
  });

  it("never asks for the phone after it was given, even with nothing to say at that moment", async () => {
    latestIs({ ...tapLog, automation: { ...automation, phoneThanksMessage: null, typedReplyMessage: null } });
    const processor = getProcessor();
    await processor(job({ messageText: "713-555-0100" }));
    await processor(job({ messageId: "mid_y", messageText: "It is 2,400 sq ft" }));
    expect(sentTexts()).toEqual([]);
  });

  it("gives the reserved send back when the line was already sent", async () => {
    const processor = getProcessor();
    await processor(job());
    expect(mockReleaseWorkspaceDMReservation).not.toHaveBeenCalled();
    await processor(job({ messageId: "mid_x", messageText: "Friday" }));
    expect(mockReleaseWorkspaceDMReservation).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when a keyword campaign already answered this message", async () => {
    mockPrisma.dmLog.findFirst.mockImplementation(async (args: { where: { commentId?: string } }) =>
      args.where.commentId === "dm:mid_t" ? { id: "log_kw" } : tapLog
    );
    const processor = getProcessor();
    await processor(job());
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("still sends the alert, and does not fail the job, when the answer cannot be sent", async () => {
    mockSendDirectMessage.mockRejectedValueOnce(new MetaApiError(10, undefined, undefined, "outside of allowed window"));
    const processor = getProcessor();
    await expect(processor(job())).resolves.toBeUndefined();
    expect(mockAlertOnHireReply).toHaveBeenCalled();
  });

  it("sends nothing when the workspace is over its monthly limit, and can still answer later", async () => {
    mockReserveWorkspaceDMSend.mockResolvedValueOnce({ allowed: false, limit: 10 });
    const processor = getProcessor();
    await processor(job());
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(claims.size).toBe(0);
  });
});

describe("DM Worker — automatic DM rules", () => {
  const metaAccount = { ...mockAutomation.instagramAccount, provider: "META" };
  const keywordCampaign = {
    ...mockAutomation,
    instagramAccount: metaAccount,
    dmTriggerEnabled: true,
    openOnAnyDm: false,
    requireFollow: false,
    followPromptMessage: null,
    followPromptButtonLabel: null,
    trackedLinks: [],
  };
  const openingCampaign = {
    ...keywordCampaign,
    dmTriggerEnabled: false,
    openOnAnyDm: true,
  };
  const latestCommentDm = {
    id: "log_comment",
    commentId: "1789",
    commenterName: "maria_h",
    automation: {
      ...keywordCampaign,
      typedReplyMessage: "Thanks {username}! We got your message.",
      askPhoneMessage: null,
      phoneThanksMessage: null,
    },
  };

  function messageJob(data: Record<string, unknown> = {}) {
    return {
      name: "process-message",
      data: {
        instagramAccountId: "ig_456",
        messageId: "mid_open",
        messageText: "hola",
        senderId: "commenter_999",
        ...data,
      },
      id: "message_job_open",
      attemptsMade: 0,
    };
  }

  // Lookups on dmLog.findFirst: the newest campaign DM (status SENT) or the
  // keyword-answer check (commentId dm:...), which is empty unless set.
  const newestCampaignDm = (log: unknown) =>
    mockPrisma.dmLog.findFirst.mockImplementation(async (args: { where: { commentId?: string } }) =>
      args.where.commentId ? null : log
    );

  beforeEach(() => {
    process.env.DM_AUTO_RULES = "on";
    mockPrisma.automation.findMany.mockResolvedValue([]);
    mockPrisma.automation.findFirst.mockResolvedValue(openingCampaign);
    mockMatchKeywords.mockReturnValue({ matched: false, matchedKeyword: null });
  });

  it("sends the opening, with the link button and the hire button, to a DM with no keyword", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...openingCampaign,
      linkButtonLabel: "Looking for work",
      secondButtonLabel: "Looking to hire us",
      secondButtonReply: "Great! Tell us the job, the city and the date.",
      trackedLinks: [
        { slug: "apply1", label: "Apply", destinationUrl: "https://example.com/apply" },
      ],
    });
    await getProcessor()(messageJob());
    expect(mockSendDirectMessageWithLinkButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      expect.any(String),
      [
        { title: "Looking for work", url: "http://localhost:3000/r/apply1" },
        { title: "Looking to hire us", payload: "ask:auto_789" },
      ]
    );
    expect(mockSendPrivateReply).not.toHaveBeenCalled();
  });

  it("logs the opening as dm:open:<message id>", async () => {
    await getProcessor()(messageJob());
    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Hey dm_person! Here is the link: https://example.com"
    );
    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          automationId_commentId: { automationId: "auto_789", commentId: "dm:open:mid_open" },
        },
        create: expect.objectContaining({ status: "SENT", commentId: "dm:open:mid_open" }),
      })
    );
  });

  it("sends the opening for a photo with no words", async () => {
    await getProcessor()(messageJob({ messageText: "", hasMedia: true }));
    expect(mockSendDirectMessage).toHaveBeenCalledTimes(1);
    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          commentId: "dm:open:mid_open",
          commentText: "(photo, video or voice note)",
        }),
      })
    );
  });

  it("sends no opening while DM_AUTO_RULES is off", async () => {
    delete process.env.DM_AUTO_RULES;
    await getProcessor()(messageJob());
    expect(mockPrisma.automation.findFirst).not.toHaveBeenCalled();
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("sends no opening when no campaign has openOnAnyDm on", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(null);
    await getProcessor()(messageJob());
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockSendDirectMessageWithLinkButton).not.toHaveBeenCalled();
  });

  it("sends no opening when a keyword campaign matched the message, even if the gate blocked that reply", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([keywordCampaign]);
    mockMatchKeywords.mockReturnValue({ matched: true, matchedKeyword: "LINK" });
    mockPrisma.dmChat.updateMany.mockResolvedValue({ count: 0 });
    await getProcessor()(messageJob({ messageText: "the LINK please" }));
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockPrisma.automation.findFirst).not.toHaveBeenCalled();
  });

  it("sends no opening to someone who got a comment DM in the last 7 days; the typed reply answers instead", async () => {
    newestCampaignDm(latestCommentDm);
    mockPrisma.dmLog.count.mockImplementation(async (args: { where: { NOT?: { commentId?: { startsWith?: string } } } }) =>
      args.where.NOT?.commentId?.startsWith ? 1 : 0
    );
    await getProcessor()(messageJob());
    expect(mockSendDirectMessage).toHaveBeenCalledTimes(1);
    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Thanks maria_h! We got your message."
    );
    expect(mockPrisma.dmLog.upsert).not.toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ commentId: "dm:open:mid_open" }),
      })
    );
  });

  it("sends neither a typed reply nor an opening twice for one message", async () => {
    await getProcessor()(messageJob());
    mockPrisma.dmLog.findUnique.mockImplementation(async (args: { where: { automationId_commentId: { commentId: string } } }) =>
      args.where.automationId_commentId.commentId === "dm:open:mid_open" ? { status: "SENT" } : null
    );
    await getProcessor()(messageJob());
    expect(mockSendDirectMessage).toHaveBeenCalledTimes(1);
  });

  it("sends no opening when a person on the account already replied", async () => {
    mockPrisma.dmChat.findUnique.mockResolvedValue({ humanRepliedAt: new Date() });
    await getProcessor()(messageJob());
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockPrisma.dmChat.updateMany).not.toHaveBeenCalled();
  });

  it("sends no second opening inside 24 hours", async () => {
    mockPrisma.dmLog.count.mockImplementation(async (args: { where: { NOT?: { commentId?: { startsWith?: string } } } }) =>
      args.where.NOT?.commentId?.startsWith ? 0 : 1
    );
    await getProcessor()(messageJob({ messageId: "mid_second" }));
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("gives the claim back when Instagram refuses the opening", async () => {
    mockSendDirectMessage.mockRejectedValueOnce(
      new MetaApiError(10, undefined, undefined, "This message is not allowed")
    );
    await expect(getProcessor()(messageJob())).rejects.toThrow();
    expect(mockPrisma.dmChat.updateMany).toHaveBeenCalledWith({
      where: { instagramAccountId: "ig_account_row_1", userId: "commenter_999", lastAutoDmMessageId: "mid_open" },
      data: { lastAutoDmAt: null, lastAutoDmMessageId: null },
    });
  });

  it("does not retry an opening whose delivery is unconfirmed", async () => {
    mockSendDirectMessage.mockRejectedValueOnce(new MetaApiError(1, undefined, undefined, "An unknown error occurred"));
    await expect(getProcessor()(messageJob())).rejects.toThrow();
    expect(mockPrisma.dmLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: "FAILED", dmDeliveryUnconfirmed: true }),
      })
    );
    mockPrisma.dmLog.findUnique.mockResolvedValue({ status: "FAILED", dmDeliveryUnconfirmed: true });
    await getProcessor()(messageJob({ messageId: "mid_open" }));
    expect(mockSendDirectMessage).toHaveBeenCalledTimes(1);
  });

  it("keeps the hire button on a keyword DM", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      {
        ...keywordCampaign,
        linkButtonLabel: "Looking for work",
        secondButtonLabel: "Looking to hire us",
        secondButtonReply: "Great! Tell us the job, the city and the date.",
        trackedLinks: [
          { slug: "apply1", label: "Apply", destinationUrl: "https://example.com/apply" },
        ],
      },
    ]);
    mockMatchKeywords.mockReturnValue({ matched: true, matchedKeyword: "LINK" });
    await getProcessor()(messageJob({ messageText: "the LINK please" }));
    expect(mockSendDirectMessageWithLinkButton).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      expect.any(String),
      [
        { title: "Looking for work", url: "http://localhost:3000/r/apply1" },
        { title: "Looking to hire us", payload: "ask:auto_789" },
      ]
    );
  });

  it("stops after the first keyword campaign when the rules are on", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      { ...keywordCampaign, id: "auto_A" },
      { ...keywordCampaign, id: "auto_B" },
    ]);
    mockMatchKeywords.mockReturnValue({ matched: true, matchedKeyword: "LINK" });
    await getProcessor()(messageJob({ messageText: "the LINK please" }));
    expect(mockSendDirectMessage).toHaveBeenCalledTimes(1);
  });

  it("does not send a keyword DM after a person replied", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([keywordCampaign]);
    mockMatchKeywords.mockReturnValue({ matched: true, matchedKeyword: "LINK" });
    mockPrisma.dmChat.findUnique.mockResolvedValue({ humanRepliedAt: new Date() });
    await getProcessor()(messageJob({ messageText: "the LINK please" }));
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
    expect(mockSendDirectMessageWithLinkButton).not.toHaveBeenCalled();
  });

  it("does not send the typed reply after a person replied", async () => {
    newestCampaignDm(latestCommentDm);
    mockPrisma.dmChat.findUnique.mockResolvedValue({ humanRepliedAt: new Date() });
    await getProcessor()(messageJob());
    expect(mockSendDirectMessage).not.toHaveBeenCalled();
  });

  it("leaves Zernio keyword DMs unchanged with the rules on", async () => {
    mockPrisma.zernioConnection.findUnique.mockResolvedValue({ apiKey: "encrypted_key" });
    const zernioAccount = {
      ...keywordCampaign.instagramAccount,
      provider: "ZERNIO",
      workspaceId: "workspace_123",
      zernioAccountId: "zernio_selected",
      accessToken: "",
    };
    mockPrisma.automation.findMany.mockResolvedValue([
      { ...keywordCampaign, instagramAccount: zernioAccount },
    ]);
    mockMatchKeywords.mockReturnValue({ matched: true, matchedKeyword: "LINK" });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ messageId: "sent" })));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await getProcessor()(messageJob({ messageText: "the LINK please" }));
      expect(fetchMock).toHaveBeenCalled();
      expect(mockPrisma.dmChat.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.dmChat.upsert).not.toHaveBeenCalled();
      expect(mockGetUserProfile).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("leaves keyword DMs unchanged with the rules off", async () => {
    delete process.env.DM_AUTO_RULES;
    mockPrisma.automation.findMany.mockResolvedValue([keywordCampaign]);
    mockMatchKeywords.mockReturnValue({ matched: true, matchedKeyword: "LINK" });
    await getProcessor()(messageJob({ messageText: "the LINK please" }));
    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      "decrypted_token",
      "ig_456",
      "commenter_999",
      "Hey commenter_user! Here is the link: https://example.com"
    );
    expect(mockPrisma.dmChat.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.dmChat.updateMany).not.toHaveBeenCalled();
  });

  it("marks worker sends so their ids are recorded", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue({
      ...openingCampaign,
      linkButtonLabel: "Looking for work",
      trackedLinks: [
        { slug: "apply1", label: "Apply", destinationUrl: "https://example.com/apply" },
      ],
    });
    await getProcessor()(messageJob());
    expect(mockSendDirectMessageWithLinkButton).toHaveBeenCalled();
    expect(mockPrisma.botMessage.createMany).toHaveBeenCalledWith({
      data: [{ id: "msg_006" }],
      skipDuplicates: true,
    });
  });
});

describe("DM Worker — lead webhook wiring", () => {
  const choiceAutomation = {
    ...mockAutomation,
    dmMessage: "Hi {username}! Are you looking for work, or looking to hire us?",
    linkButtonLabel: "Looking for work",
    secondButtonLabel: "Looking to hire us",
    secondButtonReply: "Great! Tell us the job, the city and the date.",
    trackedLinks: [],
  };

  it("queues a hire_tap lead after the hire reply, even when the reply fails", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(choiceAutomation);
    mockSendDirectMessage.mockRejectedValueOnce(new Error("boom"));
    const processor = getProcessor();
    await expect(
      processor(
        createMockPostbackJob({
          instagramAccountId: "ig_456",
          userId: "u_1",
          payload: "ask:auto_789",
          mid: "mid_L1",
        })
      )
    ).rejects.toThrow();
    expect(mockQueueLeadEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u_1",
        kind: "hire_tap",
        eventKey: "igdm:tap:auto_789:mid_L1",
      })
    );
  });

  it("queues a lead reply for every inbound DM, after the hire alert", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([]);
    const order: string[] = [];
    mockAlertOnHireReply.mockImplementationOnce(async () => {
      order.push("alert");
    });
    mockQueueLeadReply.mockImplementationOnce(async () => {
      order.push("lead");
    });
    const processor = getProcessor();
    const job = {
      name: "process-message",
      data: {
        instagramAccountId: "ig_456",
        messageId: "mid_lr",
        messageText: "Final clean in Katy",
        senderId: "u_3",
      },
      id: "message_job_lr",
      attemptsMade: 0,
    };
    await processor(job);
    expect(mockQueueLeadReply).toHaveBeenCalledWith(job.data);
    expect(order).toEqual(["alert", "lead"]);
  });

  it("throws so the queue retries when the lead webhook asks for a retry", async () => {
    mockDeliverLead.mockResolvedValueOnce("retry");
    const processor = getProcessor();
    await expect(
      processor({
        name: "deliver-lead",
        data: { instagramAccountId: "ig_456", leadDeliveryId: "lead_1" },
        id: "lead_job_1",
        attemptsMade: 0,
      })
    ).rejects.toThrow("Lead webhook did not accept the lead yet");
    expect(mockDeliverLead).toHaveBeenCalledWith("lead_1");
  });
});
