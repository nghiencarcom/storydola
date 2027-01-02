import { headers } from "next/headers";
import { resolveLocalDefaultUser } from "./local-user";

export async function getCurrentUserId() {
  const userId = (await headers()).get("x-storyai-user-id")?.trim();
  return userId || resolveLocalDefaultUser().id;
}
