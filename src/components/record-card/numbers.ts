/** Sums and days as every record card writes them: plain functions, no screen. */

/** «1 240», «1,240»: grouped the way the rest of the cards write a sum. */
export function numText(value: number, locale: string, digits = 0): string {
  const [whole, part] = Math.abs(value).toFixed(digits).split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, locale === "en" ? "," : "\u00a0")
  const rest = part?.replace(/0+$/, "")
  return `${value < 0 ? "−" : ""}${grouped}${rest ? `${locale === "en" ? "." : ","}${rest}` : ""}`
}

/** The calendar day a stored value means. A form keeps a day as midnight UTC; a moment is the person's own day. */
export function dayOf(value: string): string {
  return value.length === 10 || /T00:00:00(\.0+)?Z$/.test(value) ? value.slice(0, 10) : new Date(value).toLocaleDateString("en-CA")
}
