import { prisma } from "@/lib/db/client";
import type { InstagramContext } from "@/lib/instagram/context";

/**
 * Remember the id of a DM the worker sent, so its echo is not mistaken for a
 * person's reply. Only contexts the worker marks are recorded: a reply sent
 * from the dashboard inbox is a person's. Best-effort, never throws.
 */
export async function recordBotSend<T>(context: InstagramContext, result: T): Promise<T> {
  if (context.provider !== "META" || !context.recordBotSends) return result;
  const id = (result as { message_id?: unknown } | null)?.message_id;
  if (typeof id !== "string" || !id) return result;
  try {
    await prisma.botMessage.createMany({ data: [{ id }], skipDuplicates: true });
  } catch {
    // An unrecorded id only makes the bot go quiet in that chat.
  }
  return result;
}
