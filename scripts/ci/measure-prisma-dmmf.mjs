#!/usr/bin/env node
/**
 * How close is prisma/schema.prisma to the point where `prisma generate` stops?
 *
 * The generator receives the description of the schema (DMMF) from its wasm
 * module as ONE JavaScript string, and V8's longest string is 536,870,888
 * UTF-16 units. On 2026-12-22 the description of 764 models was 535.8 million
 * long: about eight more tables, and every pull request and every deploy would
 * have failed on «Cannot create a string longer than 0x1fffffe8 characters».
 *
 * This calls the same wasm function with the same input as `prisma generate`,
 * but counts the characters in the wasm memory instead of making the string,
 * so it also works past the limit and says by how much. The Prisma bundle is
 * only read; nothing is patched and no client is written.
 *
 * Without --min-free it only reports: whatever goes wrong is a warning, so a
 * release that merely prints the number cannot be stopped by it. With --min-free
 * it is a gate. A Prisma whose wasm module is called differently is a warning
 * even then: the check could not be made, and `prisma generate` still says when
 * the limit is met (src/__tests__/ci-measure-prisma-dmmf.test.ts turns red on
 * such a Prisma, so the gate does not fall silent unnoticed).
 *
 * node scripts/ci/measure-prisma-dmmf.mjs [options]
 *   --schema <file>       default prisma/schema.prisma
 *   --prisma-dir <dir>    the installed `prisma` package; default: the one
 *                         this project resolves
 *   --min-free <percent>  exit 1 when less than this share of the limit is left
 *   --json                one JSON object instead of text
 */
import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

const NAME = "measure-prisma-dmmf"
/** v8::String::kMaxLength on 64-bit builds (0x1fffffe8), in UTF-16 units. */
export const V8_MAX_STRING_LENGTH = 536_870_888
const WASM_FILE = "build/prisma_schema_build_bg.wasm"

/** The measurement could not be made; says nothing about the schema. */
export class CannotMeasure extends Error {}
/** The schema itself is wrong; `prisma generate` would refuse it too. */
export class SchemaRefused extends Error {}

/**
 * UTF-16 units of a UTF-8 byte range: one for every character, two for the
 * characters that need a surrogate pair (lead byte 0xF0 and up). Continuation
 * bytes (10xxxxxx) count for nothing.
 */
export function utf16Length(bytes) {
  let units = 0
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]
    if ((byte & 0xc0) !== 0x80) units += byte >= 0xf0 ? 2 : 1
  }
  return units
}

function loadSchemaWasm(prismaDir) {
  const file = path.join(prismaDir, WASM_FILE)
  if (!existsSync(file)) throw new CannotMeasure(`${file} is not there; this Prisma is laid out differently`)

  let wasm
  const text = (pointer, length) =>
    new TextDecoder().decode(new Uint8Array(wasm.memory.buffer).subarray(pointer >>> 0, (pointer >>> 0) + length))
  // wasm-bindgen suffixes the names with a hash that changes between releases,
  // so the imports are recognised by what they are called without it.
  const known = {
    __wbg_set_message: (pointer, length) => {
      panic = text(pointer, length)
    },
    __wbg_Error: (pointer, length) => new Error(text(pointer, length)),
    __wbg___wbindgen_throw: (pointer, length) => {
      throw new Error(text(pointer, length))
    },
    __wbindgen_init_externref_table: () => {
      const table = wasm.__wbindgen_externrefs
      const offset = table.grow(4)
      table.set(0, undefined)
      table.set(offset + 0, undefined)
      table.set(offset + 1, null)
      table.set(offset + 2, true)
      table.set(offset + 3, false)
    },
  }
  let panic = null

  const compiled = new WebAssembly.Module(readFileSync(file))
  const imports = {}
  for (const { module: from, name } of WebAssembly.Module.imports(compiled)) {
    const implementation = known[name] ?? known[name.replace(/_[0-9a-f]{16}$/, "")]
    if (!implementation) throw new CannotMeasure(`the wasm module of this Prisma needs ${from}.${name}, unknown here`)
    imports[from] ??= {}
    imports[from][name] = implementation
  }
  wasm = new WebAssembly.Instance(compiled, imports).exports
  for (const name of ["memory", "get_dmmf", "__wbindgen_malloc", "__wbindgen_externrefs", "__wbindgen_start"]) {
    if (!wasm[name]) throw new CannotMeasure(`the wasm module of this Prisma has no ${name}`)
  }
  wasm.__wbindgen_start()
  return { wasm, panic: () => panic }
}

/**
 * The bytes of the description, still inside the wasm memory. Same input as
 * getDMMF in the Prisma CLI: `{prismaSchema: [[path, content]], noColor}`.
 */
export function describeSchema({ prismaDir, schemaPath, schema }) {
  const { wasm, panic } = loadSchemaWasm(prismaDir)
  const input = new TextEncoder().encode(JSON.stringify({ prismaSchema: [[schemaPath, schema]], noColor: true }))
  const at = wasm.__wbindgen_malloc(input.length, 1) >>> 0
  new Uint8Array(wasm.memory.buffer).set(input, at)

  let result
  try {
    result = wasm.get_dmmf(at, input.length)
  } catch (error) {
    // A trap: most likely the 4 GB a wasm module can address, far past the limit.
    throw new CannotMeasure(`the schema module stopped: ${panic() ?? error.message}`)
  }
  if (!Array.isArray(result) || result.length !== 4) {
    throw new CannotMeasure("get_dmmf of this Prisma returns something else than [pointer, length, error, failed]")
  }
  const [pointer, length, errorIndex, failed] = result
  if (failed) {
    const error = wasm.__wbindgen_externrefs.get(errorIndex)
    throw new SchemaRefused(error?.message ?? String(error))
  }
  return new Uint8Array(wasm.memory.buffer).subarray(pointer >>> 0, (pointer >>> 0) + (length >>> 0))
}

export function measure(options) {
  const bytes = describeSchema(options)
  const length = utf16Length(bytes)
  return { length, limit: V8_MAX_STRING_LENGTH, free: V8_MAX_STRING_LENGTH - length, bytes }
}

export function formatCount(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, " ")
}

export function report({ length, limit, free }) {
  const percent = ((100 * free) / limit).toFixed(1)
  return free >= 0
    ? `${formatCount(length)} of ${formatCount(limit)} characters, ${formatCount(free)} left (${percent} %)`
    : `${formatCount(length)} of ${formatCount(limit)} characters, ${formatCount(-free)} too many — prisma generate cannot run`
}

function parseArgs(argv) {
  const options = { schema: "prisma/schema.prisma", prismaDir: null, minFree: null, json: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`)
      return argv[++i]
    }
    if (arg === "--schema") options.schema = value()
    else if (arg === "--prisma-dir") options.prismaDir = value()
    else if (arg === "--min-free") {
      options.minFree = Number(value())
      if (!(options.minFree > 0 && options.minFree < 100)) throw new Error("--min-free is a percentage between 0 and 100")
    } else if (arg === "--json") options.json = true
    else throw new Error(`unknown argument ${arg}`)
  }
  return options
}

function main(options) {
  const schemaPath = path.resolve(options.schema)
  const schema = readFileSync(schemaPath, "utf8")
  let prismaDir = options.prismaDir && path.resolve(options.prismaDir)
  if (!prismaDir) {
    try {
      prismaDir = path.dirname(createRequire(path.join(process.cwd(), "package.json")).resolve("prisma/package.json"))
    } catch {
      throw new CannotMeasure("prisma is not installed here; pass --prisma-dir")
    }
  }

  const result = measure({ prismaDir, schemaPath, schema })
  const models = schema.match(/^model\s+\w+/gm)?.length ?? 0
  if (options.json) {
    console.log(JSON.stringify({ models, length: result.length, limit: result.limit, free: result.free }))
  } else {
    console.log(`${NAME}: ${models} models, ${report(result)}`)
  }
  if (options.minFree !== null && result.free < (result.limit * options.minFree) / 100) {
    console.error(
      `::error::${NAME}: less than ${options.minFree} % of the longest string is left. ` +
        "The cost is in models with very many relations: a new tenant table keeps organizationId as a plain column, " +
        "with its foreign key in the migration (see model Organization in prisma/schema.prisma).",
    )
    process.exitCode = 1
  }
}

function run() {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`::error::${NAME}: ${error.message}`)
    process.exitCode = 1
    return
  }
  try {
    main(options)
  } catch (error) {
    if (options.minFree === null || error instanceof CannotMeasure) {
      console.log(`::warning::${NAME}: ${error.message}. The headroom was not measured.`)
    } else {
      console.error(`::error::${NAME}: ${error.message}`)
      process.exitCode = 1
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run()
