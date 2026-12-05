import { Resolver } from "node:dns/promises"
import { recordHost, type StoredRecord } from "./model"

/**
 * Whether public DNS already shows each record — the answer the page gives at once, record by record.
 *
 * The provider checks the same records itself, asynchronously, and only its word makes the mail
 * «connected». This look is what lets the page say «two of three are there, MX on send is not yet»
 * the moment the person presses «Проверить», and what spares the provider a call while nothing is there.
 * Public resolvers first (a fresh record, not the host's cache), the host's own if they cannot be reached.
 */

const NOT_THERE = new Set(["ENOTFOUND", "ENODATA", "ENONAME", "NXDOMAIN", "NOTFOUND", "NODATA"])

function resolvers(): Resolver[] {
  const pub = new Resolver({ timeout: 3_000, tries: 2 })
  pub.setServers(["1.1.1.1", "8.8.8.8"])
  const system = new Resolver({ timeout: 3_000, tries: 2 })
  return [pub, system]
}

type Lookup = (resolver: Resolver, host: string) => Promise<string[]>

const LOOKUPS: Record<StoredRecord["type"], Lookup> = {
  TXT: async (r, host) => (await r.resolveTxt(host)).map((chunks) => chunks.join("")),
  MX: async (r, host) => (await r.resolveMx(host)).map((mx) => mx.exchange),
  CNAME: async (r, host) => r.resolveCname(host),
}

/** Spaces and quotes do not matter in what a registrar's form stores; case does not matter in a host. */
function same(type: StoredRecord["type"], seen: string, wanted: string): boolean {
  if (type === "TXT") {
    const a = seen.replace(/[\s"]/g, "")
    const b = wanted.replace(/[\s"]/g, "")
    return a === b || a.includes(b)
  }
  return seen.toLowerCase().replace(/\.$/, "") === wanted.toLowerCase().replace(/\.$/, "")
}

async function lookOnce(type: StoredRecord["type"], host: string): Promise<string[] | "missing"> {
  let lastError: unknown = null
  for (const resolver of resolvers()) {
    try {
      return await LOOKUPS[type](resolver, host)
    } catch (error) {
      const code = (error as { code?: string })?.code ?? ""
      if (NOT_THERE.has(code)) return "missing"
      lastError = error
    }
  }
  throw lastError ?? new Error("dns lookup failed")
}

/**
 * Each record with `seen` set: found, missing, or — when no resolver answered at all — left as it was.
 * `proven` — records the provider has already confirmed (`type name`): those count as found whatever DNS says.
 */
export async function lookAtRecords(records: StoredRecord[], domain: string, proven: string[] = []): Promise<StoredRecord[]> {
  return Promise.all(records.map(async (record): Promise<StoredRecord> => {
    if (proven.includes(`${record.type} ${record.name}`)) return { ...record, seen: "found" }
    try {
      const values = await lookOnce(record.type, recordHost(record, domain))
      if (values === "missing") return { ...record, seen: "missing" }
      return { ...record, seen: values.some((value) => same(record.type, value, record.value)) ? "found" : "missing" }
    } catch {
      return record
    }
  }))
}
