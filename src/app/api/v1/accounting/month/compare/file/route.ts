import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { readTurnovers } from "@/lib/erp/month-compare"
import { FileRefusal, readGrid } from "@/lib/erp/nomenclature-file"
import { prisma } from "@/lib/prisma"

const MAX_BYTES = 5 * 1024 * 1024

/** The turnover sheet of the previous program read into the figures of the comparison (rules D-8.1, A-38): nothing is written, the file is not kept. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId }) => answer(async () => {
  const form = await req.formData().catch(() => null)
  const file = form?.get("file"), legalEntityId = form?.get("legalEntityId")
  if (!(file instanceof File) || typeof legalEntityId !== "string") return refuse("INVALID", 400)
  if (file.size > MAX_BYTES) return refuse("FILE_TOO_BIG", 413, { maxBytes: MAX_BYTES })
  const table: { theirs: string; ours: string }[] = await prisma.erpClientAccount.findMany({ where: { organizationId: orgId, legalEntityId }, select: { theirs: true, ours: true } })
  try {
    const read = readTurnovers(await readGrid(file.name, Buffer.from(await file.arrayBuffer())), table)
    return "problem" in read ? refuse(read.problem === "noColumns" ? "STATEMENT_NO_COLUMNS" : "STATEMENT_NO_ACCOUNTS", 400) : ok(read)
  } catch (error) {
    if (error instanceof FileRefusal) return refuse(error.code, 400, error.more)
    throw error
  }
}))
