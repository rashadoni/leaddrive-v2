import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"

/**
 * The browser's autofill stays out of requisites (owner 2026-12-08: on «Bizim rekvizitlər» Chrome laid a saved address
 * card over the name, the VÖEN and the phone — «321221/2-28674/2026» in two of them). Chrome ignores autocomplete="off"
 * on such fields; a token it does not know turns autofill off. Every input of a requisites form carries it: a new field
 * in one of these forms without it is red here.
 */
const FORMS: Record<string, (element: string) => boolean> = {
  "src/components/contracts/our-requisites-form.tsx": () => true,
  "src/components/contracts/counterparty-requisites.tsx": () => true,
  "src/components/erp/legal-entity-card.tsx": () => true,
  "src/components/erp/legal-entity-signers.tsx": () => true,
  "src/components/companies/voen-field.tsx": () => true,
  "src/components/contacts/person-document-panel.tsx": () => true,
  "src/components/contracts/wizard-person.tsx": (el) => !el.includes("wizard-person-search"),
  "src/components/contracts/contract-wizard.tsx": (el) =>
    ['id="wizard-voen"', 'id="wizard-name"', 'id="wizard-address"', 'id="wizard-director"', "id={`wizard-${field}`}"].some((key) => el.includes(key)),
  "src/components/company-form.tsx": (el) =>
    ['id="name"', 'id="director"', 'id="email"', 'id="phone"', 'id="city"', 'id="country"', 'id="address"', "id={field}"].some((key) => el.includes(key)),
  "src/app/(dashboard)/settings/invoice-settings/page.tsx": (el) =>
    ["settings.companyName", "settings.companyAddress", "settings.companyVoen", "settings.companyEmail", "settings.companyPhone", "settings.bank", "signer-name", "signer-title"].some((key) => el.includes(key)),
}

const elements = (source: string) => [...source.matchAll(/<(Input|Textarea)\b/g)].map((m) => source.slice(m.index, source.indexOf("/>", m.index)))

describe("requisites forms keep the browser's autofill out", () => {
  it("the token is one Chrome does not know — not «off», which it ignores here", () => {
    expect(NO_AUTOFILL).not.toMatch(/^(on|off)$/)
    expect(NO_AUTOFILL).not.toMatch(/^(section-|shipping|billing|name|organization|tel|email|street|address|country|postal)/)
  })

  for (const [file, isRequisite] of Object.entries(FORMS)) {
    it(`every requisites field of ${file} carries it`, () => {
      const fields = elements(readFileSync(path.join(process.cwd(), file), "utf8")).filter(isRequisite)
      expect(fields.length).toBeGreaterThan(0)
      const bare = fields.filter((el) => !el.includes("autoComplete={NO_AUTOFILL}"))
      expect(bare).toEqual([])
    })
  }
})
