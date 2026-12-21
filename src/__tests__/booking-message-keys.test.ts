/**
 * Every label a meetings screen asks for exists in the messages.
 *
 * The «Sil» button on a service nobody booked (#1590, 2026-11-13) read
 * `t("delete")`, and `booking.delete` was in no language: for three weeks the
 * card said «booking.delete». check-translations compares the three message
 * files with each other, so a key missing from all three passes it; this
 * compares the screens with the messages.
 */
import { describe, expect, it } from "vitest"
import { readFileSync, readdirSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const DIR = "src/components/booking"

function has(messages: Messages, key: string): boolean {
  let node: string | Messages | undefined = messages
  for (const part of key.split(".")) {
    if (!node || typeof node === "string") return false
    node = node[part]
  }
  return node !== undefined
}

describe("meetings screens ask only for labels that exist", () => {
  for (const locale of ["az", "ru", "en"]) {
    it(`in ${locale}`, () => {
      const booking = (JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as Messages).booking as Messages
      const missing: string[] = []
      for (const name of readdirSync(DIR).filter((file) => file.endsWith(".tsx"))) {
        const source = readFileSync(`${DIR}/${name}`, "utf8")
        // Only translators bound to the «booking» namespace; a file may hold others.
        for (const [, variable] of source.matchAll(/const (\w+) = useTranslations\("booking"\)/g)) {
          for (const [, key] of source.matchAll(new RegExp(`\\b${variable}\\("([^"]+)"`, "g"))) {
            if (!has(booking, key)) missing.push(`${name}: ${key}`)
          }
        }
      }
      expect([...new Set(missing)]).toEqual([])
    })
  }
})
