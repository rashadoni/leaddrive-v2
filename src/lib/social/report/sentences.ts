import type { SocialReport } from "./model"

export type Say = (key: string, values?: Record<string, string | number>) => string

/** Whom it is about, and the two sentences everything else explains. */
export const reportTitle = (report: SocialReport, { t }: { t: Say }): string => report.brand ?? (report.brands.length <= 4 ? report.brands.join(", ") : t("allBrands", { n: report.brands.length }))
export const reportLead = (report: SocialReport, { t }: { t: Say }): string => [
  report.total ? t("lead", { n: report.total, bad: report.tones.bad }) : t("leadNone"),
  report.total && report.before !== null ? t(report.tones.bad === report.before ? "same" : report.tones.bad > report.before ? "more" : "fewer", { n: Math.abs(report.tones.bad - report.before) }) : "",
  report.topic ? t("topic", { word: report.topic }) : "",
].filter(Boolean).join(" ")
