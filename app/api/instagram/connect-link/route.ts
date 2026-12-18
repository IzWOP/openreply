import { NextResponse } from "next/server";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";
import { getBaseUrl, getMissingInstagramOAuthEnv } from "@/lib/env";
import { createOwnerConnectState, getAuthorizationUrl } from "@/lib/meta/oauth";

export const dynamic = "force-dynamic";

export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) {
    return NextResponse.json({ error: "login required" }, { status: 401 });
  }
  if (!canManageWorkspace(context.role)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  // getAuthorizationUrl and createOwnerConnectState call requireEnv, which throws.
  const missingEnv = getMissingInstagramOAuthEnv();
  if (missingEnv.length > 0) {
    return NextResponse.json(
      { error: "misconfigured", missing: missingEnv },
      { status: 500 }
    );
  }

  const redirectUri = `${getBaseUrl()}/api/instagram/callback`;
  return NextResponse.json({
    url: getAuthorizationUrl(redirectUri, createOwnerConnectState(context.workspaceId)),
    expiresInDays: 7,
    workspace: context.workspaceId,
  });
}
