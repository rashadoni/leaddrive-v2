import { withRlsAuth } from "@/lib/with-rls"
import { checkCompanyMail } from "@/lib/company-mail/store"
import { companyMailResponse } from "@/lib/company-mail/http"

/**
 * «Проверить записи»: public DNS record by record at once, and the mail service's own verification when
 * every record is there (src/lib/company-mail/store.ts).
 */
export const POST = withRlsAuth("settings", "write", async (_req, auth) => {
  return companyMailResponse(await checkCompanyMail(auth.orgId))
})
