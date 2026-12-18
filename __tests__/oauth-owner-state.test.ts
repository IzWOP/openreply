import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOAuthState,
  createOwnerConnectState,
  verifyOAuthState,
} from "../lib/meta/oauth";

const START = new Date("2026-01-01T00:00:00Z");
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

beforeEach(() => {
  vi.stubEnv("NEXTAUTH_SECRET", "test-secret-for-owner-connect-links");
  vi.useFakeTimers();
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("owner connect state", () => {
  it("verifies as an owner state for the workspace", () => {
    const state = createOwnerConnectState("ws1");
    expect(verifyOAuthState(state)).toMatchObject({
      workspaceId: "ws1",
      owner: true,
    });
  });

  it("still verifies 6 days later", () => {
    const state = createOwnerConnectState("ws1");
    vi.setSystemTime(new Date(START.getTime() + 6 * DAY));
    expect(verifyOAuthState(state)).toMatchObject({ workspaceId: "ws1", owner: true });
  });

  it("fails 8 days later", () => {
    const state = createOwnerConnectState("ws1");
    vi.setSystemTime(new Date(START.getTime() + 8 * DAY));
    expect(verifyOAuthState(state)).toBeNull();
  });

  it("rejects a tampered payload", () => {
    const state = createOwnerConnectState("ws1");
    const [payload, signature] = state.split(".");
    const flipped = payload[0] === "A" ? "B" : "A";
    const tampered = `${flipped}${payload.slice(1)}.${signature}`;
    expect(verifyOAuthState(tampered)).toBeNull();
  });
});

describe("normal OAuth state", () => {
  it("fails 11 minutes later", () => {
    const state = createOAuthState("ws1");
    vi.setSystemTime(new Date(START.getTime() + 11 * MINUTE));
    expect(verifyOAuthState(state)).toBeNull();
  });
});
