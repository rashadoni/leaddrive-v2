import { prisma } from "@/lib/prisma"

/**
 * The assistant a record was created through, or null for one made by hand. Creating tools only (`create_…`): a comment
 * or a changed date also leaves a row with the record's id, and would call a colleague's own task the assistant's.
 * `other` — a program on the person's computer, or a connection that is no longer kept.
 */
export async function madeThrough(orgId: string, type: string, id: string): Promise<string | null> {
  const write: { connectionId: string } | null = await prisma.mcpWrite.findFirst({
    where: { organizationId: orgId, entityType: type, entityId: id, tool: { startsWith: "create_" } }, select: { connectionId: true },
  })
  if (!write) return null
  const connection: { app: string } | null = await prisma.mcpConnection.findFirst({ where: { id: write.connectionId, organizationId: orgId }, select: { app: true } })
  return connection?.app === "claude" || connection?.app === "chatgpt" ? connection.app : "other"
}
