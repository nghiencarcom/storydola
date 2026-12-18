import { NextResponse } from "next/server";
import { headers } from "next/headers";

export async function GET() {
  const requestHeaders = await headers();
  const id = requestHeaders.get("x-storyai-user-id")?.trim();
  const email = decodeURIComponent(requestHeaders.get("x-storyai-user-email") || "");
  const name = decodeURIComponent(requestHeaders.get("x-storyai-user-name") || "");
  const role = decodeURIComponent(requestHeaders.get("x-storyai-user-role") || "");
  const user = id && email ? { id, email, name: name || email.split("@")[0], ...(role ? { role } : {}) } : null;
  return NextResponse.json({ user }, { headers: { "Cache-Control": "no-store" } });
}
