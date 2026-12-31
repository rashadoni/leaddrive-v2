import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"

/**
 * Findings F-11, F-12 and F-13 (docs/isms/ISMS-02-gap-analysis.md).
 *
 * A privacy policy is a statement by a named operator about what it does with
 * other people's personal data. Three things were wrong with it:
 *
 *   F-11 it named "LeadDrive Inc.", a company that is not the legal entity;
 *   F-12 it described its subprocessors as "hosting, email service", while text
 *        also went to language models and calls were recorded by a telephony
 *        provider;
 *   F-13 it claimed "All data is stored in an encrypted PostgreSQL database".
 *        Checked on production: no LUKS, no dm-crypt, plain ext4 on /dev/sda1.
 *        41 columns and the OAuth tokens are encrypted at the application layer;
 *        the database as a whole is not.
 *
 * An unverified claim of protection is worse than no claim: it is the thing a
 * regulator penalises and an auditor writes up. This gate holds the corrected
 * text in place across all three locales.
 */

const LOCALES = ["en", "ru", "az"] as const

function privacy(locale: string): Record<string, string> {
  return JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")).privacy
}

describe.each(LOCALES)("privacy policy — %s", locale => {
  const p = privacy(locale)

  it("names the actual legal entity", () => {
    expect(p.p1).toContain("FANUM")
    expect(p.p1).not.toContain("LeadDrive Inc")
  })

  it("does not claim the whole database is encrypted", () => {
    // Production has no disk encryption. The claim must describe field-level
    // encryption, which is what actually exists.
    expect(p.p4).not.toMatch(/encrypted PostgreSQL database|зашифрованной базе|şifrələnmiş.*bazada/i)
    expect(p.p4).toMatch(/AES-256-GCM/)
  })

  it("names every subprocessor that receives personal data", () => {
    const listed = [
      p.p5_l1, p.p5_l2, p.p5_l3, p.p5_l4, p.p5_l5,
      p.p5_l6, p.p5_l7, p.p5_l8, p.p5_l9, p.p5_l10,
      p.p5_l11, p.p5_l12, p.p5_l13, p.p5_l14, p.p5_l15,
    ].join(" ")
    for (const provider of ["Contabo", "Cloudflare", "Meta", "Anthropic", "OpenAI", "Google", "Sentry", "Backblaze", "Resend", "Apify", "Telegram", "TikTok", "TypeSafe", "DocuSign", "OpenStreetMap"]) {
      expect(listed, `${provider} receives personal data and must be named`).toContain(provider)
    }
  })

  it("discloses region-dependent processing without inventing a hosting location", () => {
    expect(p.p5_note).toBeTruthy()
    expect(p.p5_note).toMatch(/region|регион/i)
    expect(p.p5_note).toMatch(/safeguard|гарант|təminat/i)
    expect(p.p5_note).toMatch(/under review|проверяются|nəzərdən keçirilir/i)
    expect(p.p5_note).not.toMatch(
      /are subject to applicable transfer safeguards|применяются предусмотренные законом гарантии|qüvvədə olan transsərhəd ötürmə təminatları tətbiq olunur/i,
    )
    expect(p.p5_note).not.toMatch(/confirmed current|подтверждённые актуальные|təsdiqlənmiş cari/i)
    expect(p.p5_note).not.toMatch(/processed in Germany|обработка ведётся в Германии|Emal Almaniyada/i)
  })

  it("states the real deletion window instead of promising the impossible", () => {
    // "Deleted immediately" is a promise no system with backups can keep, so the note must state a
    // real active-systems window.
    expect(p.p7_note).toBeTruthy()
    expect(p.p7_note).toMatch(/30/)
  })

  it("says of the backups what they are, and no more", () => {
    // F-13, third pass. In September 2026 the policy had to say "not encrypted, removed by an operator": that was what
    // ran. It changed in October and November, and was checked on 2026-12-31 on the copies themselves: every nightly
    // dump on the second host is an age file sealed to the owner's key, that night's was in Backblaze, and the daily
    // prune had just removed the ones of 1 December (docs/BACKUP_RUNBOOK.md, «Срок хранения — 30 дней везде»).
    //
    // Object Lock and the 400-day tiers of `scripts/backup/postgres-backup.sh` still do not run. Before anyone claims
    // them, that timer has to be enabled and green — a policy claim is only as true as its least-checked sentence.
    const deletion = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")).dataDeletion.p4 as string
    const backupClaims = `${p.p4} ${p.p7_note} ${p.p5_l2} ${p.p5_l10} ${deletion}`
    expect(p.p4).toMatch(/backups are encrypted|копии базы шифруются|nüsxələri .*şifrələnir/i)
    expect(p.p5_l2).toMatch(/30/)
    expect(backupClaims).not.toMatch(/not (?:themselves|separately) encrypted, held|дампы PostgreSQL|dump-larıdır/i)
    expect(backupClaims).not.toMatch(/immutable|неизменяем|dəyişdirilməz/i)
    expect(backupClaims).not.toMatch(/\b400\b/)
  })

  it("says which data is not separately encrypted", () => {
    expect(p.p4).toMatch(/invoice records .*not separately encrypted|записи счетов .*не шифруются|hesab-faktura qeydləri .*şifrələnmir/i)
    expect(p.p4).toMatch(/disk is not separately encrypted|диск отдельно не зашифрован|diski ayrıca şifrələnmir/i)
  })

  it("does not name a subprocessor that no longer processes anything", () => {
    // Hetzner was dropped in September 2026 and the server deleted. Naming it as the holder of
    // backups points a data subject's rights, and a regulator's letter, at a company that has none
    // of their data.
    const allSubprocessors = [
      p.p5_l1, p.p5_l2, p.p5_l3, p.p5_l4, p.p5_l5,
      p.p5_l6, p.p5_l7, p.p5_l8, p.p5_l9, p.p5_l10,
      p.p5_l11, p.p5_l12, p.p5_l13, p.p5_l14, p.p5_l15,
    ].join(" ")
    expect(allSubprocessors).not.toMatch(/Hetzner/i)
    expect(allSubprocessors).not.toMatch(/Helsinki|Хельсинки/i)
  })

  it("discloses Workforce location purpose, lifecycle, roles and employee rights", () => {
    for (const key of ["s9", "p9", "p9_l1", "p9_l2", "p9_l3", "p9_l4", "p9_controller", "p9_note"] as const) {
      expect(p[key], `${key} must remain published in ${locale}`).toBeTruthy()
    }
    expect(p.p9_l4).toMatch(/30/)
    expect(p.p9_l4).toMatch(/day|дн|gün/i)
    expect(`${p.p9} ${p.p9_controller}`).toMatch(/employer|работодател|işəgötürən/i)
    expect(p.p9_note).toMatch(/section 7|раздела 7|7-ci bölmə/i)
  })
})

describe.each(LOCALES)("the e-qaimə Chrome extension — %s", locale => {
  // The Chrome Web Store listing points here. What it says must match the
  // extension: it reads the signed-in company's invoices, sends them to
  // LeadDrive only, and the portal's pass never leaves the browser
  // (extensions/e-qaime, checked by e-qaime-extension.test.ts).
  const p = privacy(locale)

  it("describes what is read, where it goes, and what never leaves the browser", () => {
    for (const key of ["sExt", "pExt", "pExt_l1", "pExt_l2", "pExt_l3", "pExt_l4", "pExt_note"] as const) {
      expect(p[key], `${key} must remain published in ${locale}`).toBeTruthy()
    }
    expect(p.pExt).toContain("new.e-taxes.gov.az")
    expect(p.pExt_l3).toMatch(/never|никогда|heç vaxt/i)
    expect(p.pExt_l4).toContain("leaddrivecrm.org")
    expect(p.pExt_note).toContain("Limited Use")
    expect(p.s10).toMatch(/^11\./)
  })
})

describe("the privacy page renders the corrected sections", () => {
  const page = readFileSync("src/app/(marketing)/legal/privacy/page.tsx", "utf8")

  it.each([...Array.from({ length: 15 }, (_, index) => `p5_l${index + 1}`), "p5_note", "p7_note"])(
    "renders %s — a translated key nothing displays is not a disclosure",
    key => {
      expect(page).toContain(`t("${key}")`)
    },
  )

  it.each(["s9", "p9", "p9_l1", "p9_l2", "p9_l3", "p9_l4", "p9_controller", "p9_note", "s10", "p10"])(
    "renders Workforce privacy key %s",
    key => expect(page).toContain(`t("${key}")`),
  )

  it.each(["sExt", "pExt", "pExt_l1", "pExt_l2", "pExt_l3", "pExt_l4", "pExt_note"])(
    "renders e-qaimə extension key %s",
    key => expect(page).toContain(`t("${key}")`),
  )
})

/**
 * F-11, second pass. Correcting the policy TEXT was not enough and the live site
 * proved it: while messages/*.json said one thing, three legal pages each
 * carried their own hardcoded "LeadDrive Inc., Warsaw, Poland" in the contact
 * block, the footer claimed copyright for that company on every page, the Terms
 * of Service named it as the provider in all three locales, and the schema.org
 * markup published a Polish postal address for machines to index.
 *
 * The identity of a data controller is not branding. It is the party a data
 * subject exercises rights against and a regulator writes to. A privacy policy
 * that names a company which does not exist, in a country where it does not
 * operate, points those rights at nobody.
 *
 * These now live in one constant each, and this holds them there.
 */
describe("the site names one legal entity, in one place", () => {
  const constants = readFileSync("src/lib/constants.ts", "utf8")

  it("declares the entity centrally", () => {
    expect(constants).toContain("COMPANY_LEGAL_NAME = '\"FANUM\" MMC'")
    expect(constants).toContain("VÖEN 1704197981")
    expect(constants).toMatch(/COMPANY_LEGAL_ADDRESS = "Abbasqulu Abbaszadə 13\/5, AZ1073, Baku, Azerbaijan"/)
  })

  it.each([
    "src/app/(marketing)/legal/privacy/page.tsx",
    "src/app/(marketing)/legal/terms/page.tsx",
    "src/app/(marketing)/legal/data-deletion/page.tsx",
  ])("%s takes the contact identity from the constant", path => {
    const source = readFileSync(path, "utf8")
    expect(source).toContain("COMPANY_LEGAL_NAME")
    expect(source).toContain("COMPANY_LEGAL_ADDRESS")
    expect(source, "a hardcoded copy is how these drifted from the policy text").not.toContain("LeadDrive Inc")
  })

  it("does not claim copyright for a company that does not exist", () => {
    const footer = readFileSync("src/components/marketing/footer.tsx", "utf8")
    expect(footer).toContain("{COMPANY_LEGAL_NAME}")
    expect(footer).not.toContain("LeadDrive Inc")
  })

  it.each([
    "src/app/(marketing)/home/page.tsx",
    "src/app/(marketing)/about/page.tsx",
  ])("%s publishes the real address in structured data", path => {
    // JSON-LD is a machine-readable factual claim that search engines index.
    const source = readFileSync(path, "utf8")
    expect(source).not.toMatch(/addressLocality:\s*"Warsaw"/)
    expect(source).not.toMatch(/addressCountry:\s*"PL"/)
    // Either the literal or the shared constant — what matters is that the
    // published country is Azerbaijan, not that it is spelled inline.
    expect(source).toMatch(/addressCountry:\s*("AZ"|COMPANY_LEGAL_COUNTRY_CODE)/)
  })

  describe.each(LOCALES)("%s", locale => {
    const all = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

    it("names the real provider in the Terms of Service", () => {
      expect(all.terms.p1).toContain("FANUM")
      expect(all.terms.p1).not.toContain("LeadDrive Inc")
    })

    it("does not put the footer in the wrong country", () => {
      expect(all.marketing.footer.location).not.toMatch(/Warsaw|Варшав|Poland|Польш|Polşa/i)
      expect(all.marketing.footer.location).toMatch(/Baku|Баку|Bak\u0131/i)
    })
  })
})
