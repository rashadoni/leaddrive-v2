/** The official names of the forms and of their lines (ERP card 047o): Azerbaijani as the rules Q-15 have them — the paper is always in it — and what they mean in the languages of the screen. */
export type FormLocale = "az" | "ru" | "en"
type Words = Record<string, readonly [az: string, ru: string, en: string]>
const TITLES: Words = {
  balance: ["Maliyyə vəziyyəti haqqında hesabat", "Отчёт о финансовом положении (баланс)", "Statement of financial position (balance sheet)"],
  profit: ["Məcmu mənfəət və zərər haqqında hesabat", "Отчёт о совокупной прибыли и убытке", "Statement of comprehensive income"],
  nature: ["Xərclərin xüsusiyyətləri üzrə təsnifat əsasında əməliyyat xərcləri haqqında məlumat", "Операционные расходы по видам", "Operating expenses by nature"],
  balanceKind: ["(Aktiv və öhdəliklərin qısamüddətli və uzunmüddətli siniflərə bölünməsi qaydasında)", "(с делением на краткосрочные и долгосрочные)", "(current and non-current)"],
  natureKind: ["(xərclərin xarakteri üzrə)", "(по характеру расходов)", "(by nature of expense)"],
  profitKind: ["(xərclərin funksiyaları üzrə)", "(по функциям расходов)", "(by function of expense)"],
}
const COLUMNS: Words = {
  code: ["Bölmə №", "Раздел", "Section"], line: ["Maddələrin adı", "Название строки", "Line"], figure: ["Göstəricilərin adı", "Показатель", "Figure"], note: ["Qeyd №", "Примечание", "Note"],
  now: ["Hesabat dövrü üzrə", "Отчётный период", "Reporting period"], before: ["Əvvəlki dövr üzrə", "Предыдущий период", "Previous period"],
}
const LINES: Words = {
  assets: ["Aktivlər", "Активы", "Assets"], sources: ["Kapital və öhdəliklər", "Капитал и обязательства", "Equity and liabilities"],
  s1: ["Uzunmüddətli aktivlər", "Долгосрочные активы", "Non-current assets"], s2: ["Qısamüddətli aktivlər", "Краткосрочные активы", "Current assets"], s3: ["Kapital", "Капитал", "Equity"],
  s4: ["Uzunmüddətli öhdəliklər", "Долгосрочные обязательства", "Non-current liabilities"], s5: ["Qısamüddətli öhdəliklər", "Краткосрочные обязательства", "Current liabilities"],
  t1: ["Cəmi uzunmüddətli aktivlər", "Итого долгосрочные активы", "Total non-current assets"], t2: ["Cəmi qısamüddətli aktivlər", "Итого краткосрочные активы", "Total current assets"],
  tA: ["CƏMİ AKTİVLƏR", "ВСЕГО АКТИВЫ", "TOTAL ASSETS"], t3: ["Cəmi kapital", "Итого капитал", "Total equity"], t4: ["Cəmi uzunmüddətli öhdəliklər", "Итого долгосрочные обязательства", "Total non-current liabilities"],
  t5: ["Cəmi qısamüddətli öhdəliklər", "Итого краткосрочные обязательства", "Total current liabilities"], tL: ["Cəmi öhdəliklər", "Итого обязательства", "Total liabilities"],
  tP: ["CƏMİ KAPİTAL VƏ ÖHDƏLİKLƏR", "ВСЕГО КАПИТАЛ И ОБЯЗАТЕЛЬСТВА", "TOTAL EQUITY AND LIABILITIES"],
  10: ["Qeyri-maddi aktivlər", "Нематериальные активы", "Intangible assets"], 11: ["Torpaq, tikili və avadanlıqlar", "Земля, здания и оборудование", "Property, plant and equipment"],
  12: ["İnvestisiya mülkiyyəti", "Инвестиционная недвижимость", "Investment property"], 13: ["Bioloji aktivlər", "Биологические активы", "Biological assets"], 14: ["Mineral resurslar", "Минеральные ресурсы", "Mineral resources"],
  15: ["İştirak payı metodu ilə uçota alınmış investisiyalar", "Инвестиции по методу долевого участия", "Investments accounted for by the equity method"],
  16: ["Təxirə salınmış vergi aktivləri", "Отложенные налоговые активы", "Deferred tax assets"], 17: ["Uzunmüddətli debitor borcları", "Долгосрочная дебиторская задолженность", "Non-current receivables"],
  18: ["Sair uzunmüddətli maliyyə aktivləri", "Прочие долгосрочные финансовые активы", "Other non-current financial assets"], 19: ["Sair uzunmüddətli aktivlər", "Прочие долгосрочные активы", "Other non-current assets"],
  20: ["Ehtiyatlar", "Запасы", "Inventories"], 21: ["Qısamüddətli debitor borcları", "Краткосрочная дебиторская задолженность", "Current receivables"],
  22: ["Pul vəsaitləri və onların ekvivalentləri", "Деньги и их эквиваленты", "Cash and cash equivalents"], 23: ["Sair qısamüddətli maliyyə aktivləri", "Прочие краткосрочные финансовые активы", "Other current financial assets"],
  24: ["Sair qısamüddətli aktivlər", "Прочие краткосрочные активы", "Other current assets"], 30: ["Ödənilmiş nominal (nizamnamə) kapital", "Оплаченный уставный капитал", "Paid-in share capital"],
  31: ["Emissiya gəliri", "Эмиссионный доход", "Share premium"], 32: ["Geri alınmış kapital (səhmlər)", "Выкупленный капитал (акции)", "Treasury shares"], 33: ["Kapital ehtiyatları", "Резервы капитала", "Reserves"],
  34: ["Bölüşdürülməmiş mənfəət (ödənilməmiş zərər)", "Нераспределённая прибыль (непокрытый убыток)", "Retained earnings (accumulated loss)"],
  40: ["Uzunmüddətli faiz xərcləri yaradan öhdəliklər", "Долгосрочные обязательства с процентами", "Non-current interest-bearing liabilities"],
  41: ["Uzunmüddətli qiymətləndirilmiş öhdəliklər", "Долгосрочные оценочные обязательства", "Non-current provisions"], 42: ["Təxirə salınmış vergi öhdəlikləri", "Отложенные налоговые обязательства", "Deferred tax liabilities"],
  43: ["Uzunmüddətli kreditor borcları", "Долгосрочная кредиторская задолженность", "Non-current payables"], 44: ["Sair uzunmüddətli öhdəliklər", "Прочие долгосрочные обязательства", "Other non-current liabilities"],
  50: ["Qısamüddətli faiz xərcləri yaradan öhdəliklər", "Краткосрочные обязательства с процентами", "Current interest-bearing liabilities"],
  51: ["Qısamüddətli qiymətləndirilmiş öhdəliklər", "Краткосрочные оценочные обязательства", "Current provisions"], 52: ["Vergi və sair məcburi ödənişlər üzrə öhdəliklər", "Налоги и обязательные платежи", "Taxes and other mandatory payments"],
  53: ["Qısamüddətli kreditor borcları", "Краткосрочная кредиторская задолженность", "Current payables"], 54: ["Sair qısamüddətli öhdəliklər", "Прочие краткосрочные обязательства", "Other current liabilities"],
  60: ["Əsas əməliyyat gəlirləri", "Основные операционные доходы", "Revenue"], 70: ["Satışın maya dəyəri üzrə xərclər", "Себестоимость продаж", "Cost of sales"], gross: ["Ümumi mənfəət (zərər)", "Валовая прибыль (убыток)", "Gross profit (loss)"],
  61: ["Sair əməliyyat gəlirləri", "Прочие операционные доходы", "Other operating income"], 71: ["Kommersiya xərcləri", "Коммерческие расходы", "Selling expenses"], 72: ["İnzibati xərclər", "Административные расходы", "Administrative expenses"],
  73: ["Sair əməliyyat xərcləri", "Прочие операционные расходы", "Other operating expenses"],
  62: ["Fəaliyyətin dayandırılmasından yaranan mənfəətlər (zərərlər)", "Прибыль (убыток) от прекращения деятельности", "Profit (loss) from discontinued operations"],
  operating: ["Əməliyyat mənfəəti (zərəri)", "Операционная прибыль (убыток)", "Operating profit (loss)"], 63: ["Maliyyə mənfəəti (zərəri)", "Финансовая прибыль (убыток)", "Finance income (loss)"],
  64: ["Fövqəladə mənfəət (zərər)", "Чрезвычайная прибыль (убыток)", "Extraordinary profit (loss)"], 81: ["Asılı və birgə müəssisələrin mənfəətlərində (zərərlərində) pay", "Доля в прибыли зависимых и совместных компаний", "Share of profit of associates and joint ventures"],
  beforeTax: ["Vergiqoymadan əvvəl mənfəət (zərər)", "Прибыль (убыток) до налога", "Profit (loss) before tax"], 90: ["Mənfəət vergisi", "Налог на прибыль", "Profit tax"],
  net: ["Hesabat dövründə xalis mənfəət (zərər)", "Чистая прибыль (убыток) периода", "Net profit (loss) for the period"],
  minority: ["O cümlədən qeyri-nəzarət payları üzrə xalis mənfəət (zərər)", "В том числе доля неконтролирующих участников", "Attributable to non-controlling interests"],
  owners: ["Əsas cəmiyyətin sahiblərinin mənfəəti (zərəri)", "Прибыль (убыток) владельцев компании", "Attributable to the owners"], otherIncome: ["Digər məcmu gəlir", "Прочий совокупный доход", "Other comprehensive income"],
  comprehensive: ["Məcmu gəlir (xalis mənfəətin (zərərin) və digər məcmu gəlirin cəmi)", "Совокупный доход (чистая прибыль и прочий доход)", "Total comprehensive income"],
  minorityAll: ["O cümlədən qeyri-nəzarət payları üzrə xalis mənfəət (zərər)", "В том числе доля неконтролирующих участников", "Attributable to non-controlling interests"],
  ownersAll: ["Əsas cəmiyyətin sahiblərinin mənfəəti (zərəri)", "Прибыль (убыток) владельцев компании", "Attributable to the owners"],
  growth: ["Hazır məhsul və bitməmiş istehsal ehtiyatlarındakı artımlar (azalmalar)", "Прирост (уменьшение) готового и незавершённого", "Changes in finished goods and work in progress"],
  capitalized: ["Təşkilat tərəfindən yerinə yetirilmiş və kapitallaşdırılmış işlər", "Работы для себя, ставшие имуществом", "Own work capitalised"], materials: ["İstifadə edilmiş material ehtiyatları", "Использованные материалы и товары", "Materials and goods used"],
  staff: ["İşçi heyəti üzrə xərclər", "Расходы на персонал", "Staff costs"], wear: ["Amortizasiya xərcləri", "Износ", "Depreciation"], other: ["Digər əməliyyat xərcləri", "Другие операционные расходы", "Other operating expenses"],
  expenses: ["Cəmi əməliyyat xərcləri", "Всего операционных расходов", "Total operating expenses"],
}
const AT = { az: 0, ru: 1, en: 2 } as const
export const lineName = (key: string, locale: FormLocale): string => LINES[key]?.[AT[locale]] ?? key
export const formTitle = (key: keyof typeof TITLES, locale: FormLocale): string => TITLES[key][AT[locale]]
export const formColumn = (key: keyof typeof COLUMNS, locale: FormLocale): string => COLUMNS[key][AT[locale]]
export const formLocale = (locale: string | undefined): FormLocale => (locale === "ru" || locale === "en" ? locale : "az")
const MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"]
/** The ending of an ordinal follows the last vowel of the number said aloud: 2026-cı, 2027-ci, 2030-cu, 2040-cı. */
export function yearAz(year: number): string {
  const last = year % 10, ten = year % 100
  const ending = last ? ["ci", "ci", "cü", "cü", "ci", "cı", "ci", "ci", "cu"][last - 1] : ten ? ["cu", "ci", "cu", "cı", "ci", "cı", "ci", "ci", "cı"][ten / 10 - 1] : "ci"
  return `${year}-${ending}`
}
/** «31 dekabr 2026-cı il tarixə». */
export const dayAz = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${yearAz(Number(day.slice(0, 4)))} il tarixə`
/** An expense stands in brackets, as in a printed report; nothing is a dash, and what nobody has told is left empty: it is not a nothing. */
export function paperFigure(sum: string | null): string {
  if (sum === null) return ""
  if (!/[1-9]/.test(sum)) return "—"
  const [whole, kopecks] = sum.replace("-", "").split("."), text = `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${kopecks}`
  return sum.startsWith("-") ? `(${text})` : text
}
export const PAPER = {
  annex: (number: 1 | 2) => `“Kiçik və Orta Sahibkarlıq Subyektləri üçün Maliyyə Hesabatlarının Beynəlxalq Standartlarına əsasən mühasibat uçotunun aparılması Qaydaları”na ${number} nömrəli əlavə`,
  unit: "Ölçü vahidi: manat", draft: "İLKİN VARİANT. Hesabat hələ tam hazır deyil, rəqəmlər dəyişə bilər.", unknown: "Boş xana: məlumat yoxdur.", director: "Rəhbər", accountant: "Baş mühasib",
  head: [["voen", "VÖEN"], ["name", "Mühasibat uçotu subyektinin adı"], ["activity", "Sahə (fəaliyyət növü)"], ["ownership", "Mülkiyyət növü"], ["address", "Ünvan"], ["email", "Elektron poçt ünvanı"]],
} as const
