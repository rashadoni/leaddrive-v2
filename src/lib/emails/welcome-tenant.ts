import type { Brand } from "@/lib/brand"
import type { Locale } from "@/i18n/routing"
import { welcomeLetter } from "@/lib/emails/account-letter"

interface WelcomeTenantData {
  companyName: string
  loginUrl: string
  adminEmail: string
  tempPassword: string
  planName: string
  brand?: Brand
  locale?: Locale
}

/** The first letter to a company the operator created: its address, name and temporary password. */
export function getWelcomeTenantEmail({ brand = "leaddrive", locale = "az", ...data }: WelcomeTenantData): { subject: string; html: string } {
  return welcomeLetter({ brand, locale, ...data })
}
