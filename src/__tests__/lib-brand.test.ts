import { afterEach, describe, expect, it, vi } from "vitest"
import { brandOfHost, companyAddress, isStaffDriveHost, ownDomainOfHost, withSessionCookieOfHost } from "@/lib/brand"
import { getOrgSubdomain } from "@/lib/tenant-domain"
import { menuAtAddress } from "@/lib/brand-menu"
import { resolveTenantLandingPath } from "@/lib/tenant-landing"
import { passwordResetLetter } from "@/lib/emails/account-letter"
import { messagesUnderStaffDrive } from "@/lib/brand-messages"
import { getWelcomeTenantEmail } from "@/lib/emails/welcome-tenant"

afterEach(() => vi.unstubAllEnvs())

describe("whose address it is", () => {
  it("is StaffDrive's under staffdrive.app and nowhere else", () => {
    expect(["numune.staffdrive.app", "app.staffdrive.app", "NUMUNE.StaffDrive.app:443"].map(isStaffDriveHost)).toEqual([true, true, true])
    // The bare domain is the selling site; look-alikes are strangers.
    expect(["staffdrive.app", "staffdrive.app.evil.com", "evilstaffdrive.app", "numune.leaddrivecrm.org", "", null].map(isStaffDriveHost)).toEqual(Array(6).fill(false))
    expect(brandOfHost("numune.staffdrive.app")).toBe("staffdrive")
  })
  it("keeps leaddrive.app LeadDrive's, an address of our own", () => {
    expect(ownDomainOfHost("numune.leaddrive.app:443")).toBe("leaddrive.app")
    expect(ownDomainOfHost("numune.staffdrive.app")).toBe("staffdrive.app")
    expect(["leaddrive.app", "leaddrive.app.evil.com", "evilleaddrive.app", "numune.leaddrivecrm.org", null].map(ownDomainOfHost)).toEqual(Array(5).fill(null))
    expect(brandOfHost("numune.leaddrive.app")).toBe("leaddrive")
    expect(getOrgSubdomain("numune.leaddrive.app")).toBe("numune")
    expect(getOrgSubdomain("app.leaddrive.app")).toBeNull()
  })
  it("names the same company at both addresses", () => {
    expect(getOrgSubdomain("numune.staffdrive.app")).toBe("numune")
    expect(getOrgSubdomain("numune.leaddrivecrm.org")).toBe("numune")
    expect(getOrgSubdomain("app.staffdrive.app")).toBeNull()
    expect(getOrgSubdomain("a.b.staffdrive.app")).toBeNull()
    // Asked about one domain, it answers about that one.
    expect(getOrgSubdomain("numune.staffdrive.app", "leaddrivecrm.org")).toBeNull()
    expect(companyAddress("numune", "staffdrive")).toBe("https://numune.staffdrive.app")
    expect(companyAddress("numune", "leaddrive")).toBe("https://numune.leaddrivecrm.org")
  })
})

describe("the session cookie at a StaffDrive address", () => {
  const signedIn = () => {
    const response = new Response(null)
    response.headers.append("set-cookie", "__Secure-authjs.session-token=abc; Path=/; Expires=Wed, 27 Jan 2027 10:00:00 GMT; Domain=.leaddrivecrm.org; HttpOnly; Secure; SameSite=Lax")
    response.headers.append("set-cookie", "__Host-authjs.csrf-token=x; Path=/; Secure")
    return response
  }
  it("names StaffDrive's domain, keeping everything else of it", () => {
    vi.stubEnv("COOKIE_DOMAIN", ".leaddrivecrm.org")
    expect(withSessionCookieOfHost(signedIn(), "numune.staffdrive.app").headers.getSetCookie()).toEqual([
      "__Secure-authjs.session-token=abc; Path=/; Expires=Wed, 27 Jan 2027 10:00:00 GMT; Domain=.staffdrive.app; HttpOnly; Secure; SameSite=Lax",
      "__Host-authjs.csrf-token=x; Path=/; Secure",
    ])
  })
  it("is left alone at a LeadDrive address", () => {
    vi.stubEnv("COOKIE_DOMAIN", ".leaddrivecrm.org")
    expect(withSessionCookieOfHost(signedIn(), "numune.leaddrivecrm.org").headers.getSetCookie()[0]).toContain("Domain=.leaddrivecrm.org")
  })
})

describe("the menu and the first page at a StaffDrive address", () => {
  const items = [{ group: "Sales" }, { group: "Personnel" }, { group: "Personnel" }] as never[]
  it("is Personnel alone for a company that has more, and whole for the rest", () => {
    expect(menuAtAddress(items, true)).toHaveLength(2)
    expect(menuAtAddress(items, false)).toHaveLength(3)
    expect(menuAtAddress([{ group: "Sales" }] as never[], true)).toHaveLength(1)
  })
  it("starts with Personnel there and with the company's own page elsewhere", () => {
    const org = { plan: "enterprise", addons: [], role: "admin", modules: { crm: true, sales: true, personnel: true }, landingPath: "/deals" } as never
    expect(resolveTenantLandingPath(org, true)).toBe("/mtm/attendance")
    expect(resolveTenantLandingPath(org)).toBe("/deals")
    const noPersonnel = { plan: "enterprise", addons: [], role: "admin", modules: { crm: true, sales: true, personnel: false }, landingPath: "/deals" } as never
    expect(resolveTenantLandingPath(noPersonnel, true)).toBe("/deals")
  })
})

describe("the letters about getting in", () => {
  const reset = (brand: "staffdrive" | "leaddrive", locale: "az" | "ru" | "en") =>
    passwordResetLetter({ brand, locale, name: "Səbinə", company: "Nümunə <b>MMC</b>", url: "https://numune.staffdrive.app/reset-password?token=t" })
  it("come from StaffDrive in the reader's language, with the company's name as text", () => {
    const az = reset("staffdrive", "az")
    expect(az.subject).toBe("Yeni şifrə təyin edin · Nümunə <b>MMC</b>")
    expect(az.html).toContain("Salam, Səbinə.")
    expect(az.html).toContain("StaffDrive LeadDrive məhsuludur.")
    expect(az.html).not.toContain("LeadDrive CRM")
    expect(az.html).not.toContain("<b>MMC</b>")
    expect(reset("staffdrive", "ru").html).toContain("Задать новый пароль")
  })
  it("stay LeadDrive's for LeadDrive's clients", () => {
    const en = reset("leaddrive", "en").html
    expect(en).toContain("LeadDrive CRM")
    expect(en).not.toContain("StaffDrive is")
  })
  it("tell a new company its own address", () => {
    const letter = getWelcomeTenantEmail({ brand: "staffdrive", companyName: "Nümunə", loginUrl: "https://numune.staffdrive.app", adminEmail: "a@b.az", tempPassword: "x<y", planName: "Professional" })
    expect(letter.subject).toBe("StaffDrive hazırdır · Nümunə")
    expect(letter.html).toContain('href="https://numune.staffdrive.app"')
    expect(letter.html).toContain("x&lt;y")
  })
})

describe("the interface under StaffDrive's name", () => {
  const az = (text: string) => messagesUnderStaffDrive({ a: { b: text } }, "az").a.b
  it("calls the program StaffDrive, with the ending that word takes", () => {
    expect(az("Tutulmaları CRM hesablayır, CRM-dən kənar yox, CRM-in bilmədiyi, CRM-ə daxil olun")).toBe("Tutulmaları StaffDrive hesablayır, StaffDrive-dan kənar yox, StaffDrive-ın bilmədiyi, StaffDrive-a daxil olun")
    expect(az("LeadDrive-dan əvvəl; LeadDrive əl ilə əlavə edəcək; LeadDrive CRM")).toBe("StaffDrive-dan əvvəl; StaffDrive əl ilə əlavə edəcək; StaffDrive")
    expect(messagesUnderStaffDrive({ a: "Считает CRM. CRM-контакт" }, "ru").a).toBe("Считает StaffDrive. StaffDrive-контакт")
  })
  it("leaves the app's name, codes and values", () => {
    expect(az("LeadDrive Time tətbiqi")).toBe("LeadDrive Time tətbiqi")
    expect(az("StaffDrive LeadDrive məhsuludur.")).toBe("StaffDrive LeadDrive məhsuludur.")
    expect(az("CRM_PAYMENT {CRM}")).toBe("CRM_PAYMENT {CRM}")
  })
  it("breaks no sentence of the real catalogs and leaves no «CRM» in Personnel's", async () => {
    for (const locale of ["az", "ru", "en"] as const) {
      const catalog = (await import(`../../messages/${locale}.json`)).default
      const said = messagesUnderStaffDrive(catalog, locale) as typeof catalog
      const personnel = JSON.stringify([said.personnel, said.mtmAttendance, said.personnelPayroll, said.personnelLeave, said.kabinet, said.nav.marketplace])
      expect(personnel.match(/.{0,40}(?:(?<![\w{])CRM(?![\w}])|LeadDrive(?! Time)).{0,20}/)?.[0] ?? null).toBeNull()
    }
  })
})
