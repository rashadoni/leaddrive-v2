import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { FileRefusal, readGrid } from "@/lib/erp/nomenclature-file"
import { readStatement } from "@/lib/erp/opening-check"

const MAX_BYTES = 5 * 1024 * 1024

/** The turnover sheet of the previous program read into balances for the screen (rule A-76): nothing is written, the file is not kept. */
export const POST = withRlsAuth("accounting", "write", (req) => answer(async () => {
  const file = (await req.formData().catch(() => null))?.get("file")
  if (!(file instanceof File)) return refuse("INVALID", 400)
  if (file.size > MAX_BYTES) return refuse("FILE_TOO_BIG", 413, { maxBytes: MAX_BYTES })
  try {
    const read = readStatement(await readGrid(file.name, Buffer.from(await file.arrayBuffer())))
    return "problem" in read ? refuse(read.problem === "noColumns" ? "STATEMENT_NO_COLUMNS" : "STATEMENT_NO_ACCOUNTS", 400) : ok(read)
  } catch (error) {
    if (error instanceof FileRefusal) return refuse(error.code, 400, error.more)
    throw error
  }
}))
