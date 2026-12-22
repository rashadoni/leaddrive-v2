import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

/**
 * Most tenant tables have no relation to Organization in the schema (see model
 * Organization). `include: { organization: … }` on one of them fails when it is
 * called — «Unknown field `organization`» — and nothing earlier notices: the
 * `prisma` the code imports is `any`, and a mocked client answers anything. So
 * every query is read here, and followed from its model to the `organization`
 * it names.
 */

const ROOT = process.cwd()
const METHODS = new Set([
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "create", "createMany", "createManyAndReturn",
  "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany", "count", "aggregate", "groupBy",
])

type Schema = Map<string, Map<string, string>>
function readSchema(text: string): Schema {
  return new Map([...text.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)].map(([, name, body]) => [
    name,
    new Map([...body.matchAll(/^\s+(\w+)\s+(\w+)/gm)].map(([, field, type]) => [field, type])),
  ]))
}

/** `Model at file:line` for every query that reaches `organization` on a model without it; `seen` counts the ones that have it. */
function readQueries(fileName: string, source: string, schema: Schema): { missing: string[]; seen: number } {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const accessors = new Map([...schema.keys()].map((name) => [name[0].toLowerCase() + name.slice(1), name]))
  const constants = new Map<string, ts.Expression[]>()
  const missing = new Set<string>()
  const met = new Set<ts.Node>()
  const visited = new Map<ts.Node, Set<string>>()

  const walk = (node: ts.Node | undefined, model: string): void => {
    if (!node) return
    const models = visited.get(node) ?? new Set<string>()
    if (models.has(model)) return
    visited.set(node, models.add(model))
    if (ts.isIdentifier(node)) return constants.get(node.text)?.forEach((value) => walk(value, model))
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) return walk(node.expression, model)
    if (ts.isConditionalExpression(node)) return [node.whenTrue, node.whenFalse].forEach((side) => walk(side, model))
    if (ts.isBinaryExpression(node)) return [node.left, node.right].forEach((side) => walk(side, model))
    if (ts.isArrayLiteralExpression(node)) return node.elements.forEach((element) => walk(ts.isSpreadElement(element) ? element.expression : element, model))
    if (!ts.isObjectLiteralExpression(node)) return
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) { walk(property.expression, model); continue }
      if (!property.name || !(ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))) continue
      const key = property.name.text
      const value = ts.isPropertyAssignment(property) ? property.initializer : property.name
      const type = schema.get(model)?.get(key)
      if (key === "organization") {
        if (type === "Organization") met.add(property)
        else missing.add(`${model} at ${fileName}:${file.getLineAndCharacterOfPosition(property.getStart(file)).line + 1}`)
      }
      // A relation leads to its model; a column holds data; anything else (where, include, AND, some…) stays on the model.
      if (type && schema.has(type)) walk(value, type)
      else if (!type && key !== "organization") walk(value, model)
    }
  }
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) constants.set(node.name.text, [...(constants.get(node.name.text) ?? []), node.initializer])
    ts.forEachChild(node, collect)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && METHODS.has(node.expression.name.text)) {
      const owner = node.expression.expression
      const model = accessors.get(ts.isPropertyAccessExpression(owner) ? owner.name.text : ts.isIdentifier(owner) ? owner.text : "")
      if (model) node.arguments.forEach((argument) => walk(argument, model))
    }
    ts.forEachChild(node, visit)
  }
  collect(file)
  visit(file)
  return { missing: [...missing], seen: met.size }
}

const SCHEMA = readSchema(readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8"))

describe("queries that go through `organization`", () => {
  it("only name models that have the relation", () => {
    const listed = spawnSync("git", ["grep", "-lE", String.raw`organization["']?\s*(:|,|\})`, "--", "src/**/*.ts", "src/**/*.tsx", "scripts/**/*.ts", "scripts/**/*.mjs"], { cwd: ROOT, encoding: "utf8" })
    const files = listed.stdout.split("\n").filter((file) => file && !/__tests__|\.test\./.test(file))
    const results = files.map((file) => readQueries(file, readFileSync(path.join(ROOT, file), "utf8"), SCHEMA))
    // Read the row's organization by its organizationId, or give the model its relation back (both sides, see model Organization).
    expect(results.flatMap((result) => result.missing)).toEqual([])
    // The reading itself works: the code has dozens of such queries on the models that kept the relation.
    expect(results.reduce((sum, result) => sum + result.seen, 0)).toBeGreaterThan(40)
  }, 60_000)

  it("are followed through relations, constants and conditions", () => {
    const schema = readSchema([
      "model Organization {\n  id String\n  users User[]\n}",
      "model User {\n  id String\n  organizationId String\n  organization Organization @relation(x)\n  shifts Shift[]\n  data Json\n}",
      "model Shift {\n  id String\n  organizationId String\n  user User @relation(x)\n}",
    ].join("\n"))
    const read = (source: string) => readQueries("a.ts", source, schema)
    expect(read("prisma.user.findMany({ where: { organization: { isActive: true } } })")).toEqual({ missing: [], seen: 1 })
    expect(read("tx.shift.findMany({ include: { user: { include: { organization: true } } } })")).toEqual({ missing: [], seen: 1 })
    expect(read("prisma.user.update({ data: { data: { organization: { name: 1 } } } })")).toEqual({ missing: [], seen: 0 })
    expect(read("(prisma as any).shift.findFirst({ where: { organizationId }, select: { organization: { select: { name: true } } } })").missing).toEqual(["Shift at a.ts:1"])
    expect(read("const withOrg = { organization: true }\nprisma.user.findMany({\n  include: { shifts: { include: full ? withOrg : undefined } },\n})").missing).toEqual(["Shift at a.ts:1"])
    expect(read("prisma.shift.create({ data: { id, organization: { connect: { id: orgId } } } })").missing).toEqual(["Shift at a.ts:1"])
  })
})
