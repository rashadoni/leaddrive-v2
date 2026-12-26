import { describe, expect, it } from "vitest"
import { builtImportsOf, chainsToNode, currentChains, importsOf } from "../../scripts/ci/browser-graph.mjs"

const chains = (files: Record<string, string>): string[] => (chainsToNode(Object.keys(files), (file: string) => files[file]) as string[][]).map((chain) => chain.join(" → "))

describe("what a screen brings into the browser", () => {
  it("reaches no module of Node anywhere in the CRM: the build of the browser refuses it, and no check of a pull request builds", () => {
    expect((currentChains() as string[][]).map((chain) => chain.join(" → ")), "take what the screen needs out of the file that uses Node: src/lib/finance/bank-statement/line-key.ts is the example").toEqual([])
  })

  it("names the way that stopped the release of 2026-12-26: a text helper in a file that also hashed", () => {
    const files = {
      "src/components/erp/statement.tsx": '"use client"\nimport { foldText } from "@/lib/erp/accounts"\nexport const Page = () => <b>{foldText("a")}</b>',
      "src/lib/erp/accounts.ts": 'export { foldText } from "@/lib/finance/model"',
      "src/lib/finance/model.ts": 'import { createHash } from "node:crypto"\nexport const foldText = (text: string) => text\nexport const key = (text: string) => createHash("sha256").update(text).digest("hex")',
    }
    expect(chains(files)).toEqual(["src/components/erp/statement.tsx → src/lib/erp/accounts.ts → src/lib/finance/model.ts → node:crypto"])
  })

  it("lets a screen take the types of a server's file, however they are written", () => {
    const store = 'import { randomUUID } from "node:crypto"\nexport interface Row { id: string }\nexport const fresh = (): Row => ({ id: randomUUID() })'
    for (const taken of ['import type { Row } from "../lib/store"', 'import { type Row } from "../lib/store"', 'import { Row } from "../lib/store"', 'export type { Row } from "../lib/store"']) {
      expect(chains({ "src/components/list.tsx": `"use client"\n${taken}\nexport const ids = (rows: { id: string }[]) => rows.map((row) => row.id)`, "src/lib/store.ts": store }), taken).toEqual([])
    }
    expect(chains({ "src/components/list.tsx": '"use client"\nimport { fresh } from "../lib/store"\nexport const one = fresh()', "src/lib/store.ts": store })).toHaveLength(1)
  })

  it("does not ask of a page of the server, and sees an import that is made on a press", () => {
    const hash = 'import { createHash } from "node:crypto"\nexport const hash = (text: string) => createHash("md5").update(text).digest("hex")'
    expect(chains({ "src/app/page.tsx": 'import { hash } from "@/lib/hash"\nexport default function Page() { return hash("a") }', "src/lib/hash.ts": hash })).toEqual([])
    expect(chains({ "src/components/button.tsx": '// a note\n"use client"\nexport const press = async () => (await import("@/lib/hash")).hash("a")', "src/lib/hash.ts": hash })).toHaveLength(1)
    expect(importsOf('import {\n  a,\n  type B,\n} from "../x"\nexport * from "z"\nimport "w"')).toEqual(["../x", "z", "w"])
    expect(builtImportsOf('import { a, type B } from "../x"\nexport const c = a', "one.ts")).toEqual(["../x"])
  })
})
