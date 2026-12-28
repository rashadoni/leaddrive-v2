/** Where a notice of the night check opens (ERP card 048, rule D-7.14): the organization and the month it is about. Imports nothing: the bell and the push read it. */
export const EXPRESS_NOTICE_ENTITY = "erp_express_check"
export const EXPRESS_FOUND_KIND = "erp_express_check.found"
export const EXPRESS_MISSED_KIND = "erp_express_check.missed"
const PAGE = "/accounting/reports/express"
/** «<organization>:<YYYY-MM>» */
export const expressNoticeId = (legalEntityId: string, month: string) => `${legalEntityId}:${month}`
export function expressNoticeUrl(entityId?: string | null): string {
  const cut = entityId?.lastIndexOf(":") ?? -1
  return entityId && cut > 0 ? `${PAGE}?${new URLSearchParams({ organization: entityId.slice(0, cut), month: entityId.slice(cut + 1) })}` : PAGE
}
