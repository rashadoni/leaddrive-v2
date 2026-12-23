import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { eventOf, inspect, isOurs, report, validateOutput } from "./inspect-signing-templates.mjs"

const helper = fileURLToPath(new URL("./inspect-signing-templates.mjs", import.meta.url))
const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")
const line = (text, at = "2027-01-05 20:43:44 +01:00") => `${at}: ${text}`
const submitted = (fields) => line(`[esign] template submitted ${JSON.stringify(fields)}`)

test("a known line becomes an event of checked fields, in UTC", () => {
  assert.deepEqual(eventOf(submitted({ name: "contract_sign_request", language: "az", status: 200 })), {
    what: "submitted", at: "2027-01-05T19:43:44.000Z", name: "contract_sign_request", language: "az", status: 200,
  })
  assert.deepEqual(eventOf(submitted({ name: "contract_signed_copy", language: "ru", status: 400, code: 100, subcode: 2388042 })), {
    what: "submitted", at: "2027-01-05T19:43:44.000Z", name: "contract_signed_copy", language: "ru", status: 400, code: 100, subcode: 2388042,
  })
  assert.equal(eventOf(line('[esign] template not submitted {"name":"contract_signed_copy","language":"en","reason":"no_sample"}')).reason, "no_sample")
  assert.equal(eventOf(line("[esign] signing templates not submitted: no public address is configured")).what, "no_public_address")
  assert.deepEqual(eventOf(line('[whatsapp-upkeep] run {"keys":{"dead":0,"told":0},"templates":{"submitted":6,"held":0,"told":0}}')), {
    what: "run", at: "2027-01-05T19:43:44.000Z", submitted: 6, held: 0, told: 0,
  })
  assert.equal(eventOf(line("[whatsapp-upkeep] run failed TypeError")).what, "run_failed")
  assert.equal(eventOf(line("[whatsapp-upkeep] signing templates failed TypeError")).what, "templates_failed")
})

test("the lines it reads are the ones the CRM writes", () => {
  const templates = read("src/lib/esign/signing-templates.ts")
  const upkeep = read("src/lib/whatsapp-upkeep-tick.ts")
  assert(templates.includes("`[esign] template submitted ${JSON.stringify({ name: template.name, language: template.language, status: response.status,"))
  assert(templates.includes("{ code: refused.error.code, subcode: refused.error.error_subcode }"))
  assert(templates.includes('`[esign] template not submitted ${JSON.stringify({ name: template.name, language: template.language, reason: "no_sample" })}`'))
  assert(templates.includes('`[esign] template not submitted ${JSON.stringify({ name: template.name, language: template.language, reason: "network" })}`'))
  assert(templates.includes('"[esign] signing templates not submitted: no public address is configured"'))
  assert(upkeep.includes('"[whatsapp-upkeep] run", JSON.stringify({ keys, templates })'))
  assert(upkeep.includes('"[whatsapp-upkeep] run failed"'))
  assert(upkeep.includes('"[whatsapp-upkeep] signing templates failed"'))
  const ecosystem = read("ecosystem.config.cjs")
  assert(ecosystem.includes("${LOG_DIR}/jobs-out.log") && ecosystem.includes("${LOG_DIR}/jobs-error.log"))
  assert(ecosystem.includes('log_date_format: "YYYY-MM-DD HH:mm:ss Z"'))
})

test("nothing of any other line, and no unknown value, gets out", async () => {
  const PRIVATE = "PRIVATE Customer +994500000000"
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "signing-templates-"))
  try {
    fs.writeFileSync(path.join(directory, "jobs-out.log.1"), `${submitted({ name: "contract_sign_request", language: "en", status: 200 })}\n`)
    fs.writeFileSync(path.join(directory, "jobs-out.log"), [
      line(PRIVATE),
      PRIVATE,
      submitted({ name: PRIVATE, language: "az", status: 200 }),
      submitted({ name: "contract_sign_request", language: PRIVATE, status: 200 }),
      submitted({ name: "contract_sign_request", language: "az", status: 400, code: PRIVATE }),
      line(`[esign] template submitted ${PRIVATE}`),
      line(`[whatsapp-upkeep] run {"templates":{"submitted":"${PRIVATE}","held":0,"told":0}}`),
      line(`[whatsapp-upkeep] run failed ${PRIVATE}`, "2027-01-05 21:43:44 +01:00"),
      `${submitted({ name: "contract_signed_copy", language: "az", status: 200, note: PRIVATE })}`,
      line(`[esign] code not sent ${PRIVATE}`, "2027-01-05 22:00:00 +01:00"),
    ].join("\n"))
    const found = await inspect(directory)
    assert(!JSON.stringify(found).includes("PRIVATE"))
    assert(!report(found).includes("PRIVATE"))
    assert.deepEqual(found.events.map((event) => event.what).sort(), ["run_failed", "submitted", "submitted"])
    assert.equal(found.files, 2)
    assert.equal(found.unread, 5)
    assert.equal(found.lastLineAt, "2027-01-05T21:00:00.000Z")
    assert.deepEqual(validateOutput(found), found)
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test("an empty log says so instead of looking like an answer", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "signing-templates-"))
  try {
    const found = await inspect(directory)
    assert.deepEqual(found, { format: 1, files: 0, unread: 0, lastLineAt: null, events: [] })
    assert.match(report(found), /no line about the signing templates/)
    assert.equal(isOurs(line("[esign] code not sent")), false)
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test("the runner prints only a checked shape", () => {
  const valid = { format: 1, files: 2, unread: 0, lastLineAt: "2027-01-05T21:00:00.000Z", events: [{ what: "submitted", at: "2027-01-05T19:43:44.000Z", name: "contract_sign_request", language: "az", status: 200 }] }
  const gate = (input) => spawnSync(process.execPath, [helper, "--validate-output"], { input, encoding: "utf8", timeout: 10_000 })
  const passed = gate(JSON.stringify(valid))
  assert.equal(passed.status, 0, passed.stderr)
  assert.match(passed.stdout, /2027-01-05T19:43:44\.000Z submitted name=contract_sign_request language=az status=200/)
  for (const input of [
    "PRIVATE",
    JSON.stringify({ ...valid, note: "PRIVATE" }),
    JSON.stringify({ ...valid, lastLineAt: "PRIVATE" }),
    JSON.stringify({ ...valid, events: [{ ...valid.events[0], note: "PRIVATE" }] }),
    JSON.stringify({ ...valid, events: [{ ...valid.events[0], name: "PRIVATE" }] }),
    "x".repeat(40_000),
  ]) {
    const refused = gate(input)
    assert.equal(refused.status, 1)
    assert.equal(refused.stdout, "")
    assert(!refused.stderr.includes("PRIVATE"))
  }
})

test("the workflow tests it before production access and checks the output after", () => {
  const workflow = read(".github/workflows/tail-app-logs.yml")
  assert(workflow.includes("- signing-templates"))
  assert(workflow.indexOf("test-inspect-signing-templates.mjs") < workflow.indexOf("- name: Setup pinned production SSH"))
  assert(workflow.includes("inspect-signing-templates.mjs --validate-output"))
  assert(!workflow.includes("pull_request_target"))
})
