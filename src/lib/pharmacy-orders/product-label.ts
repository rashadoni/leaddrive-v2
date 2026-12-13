/**
 * A 1C catalog label as people read it. The Azerbaijani names in Zeytun's
 * feed carry the feed's own markers — "Ketonal 2 ml № 10  /*qutu/*  \*LEK
 * ,Sloveniya\*" — which become "(qutu) (LEK, Sloveniya)". Only the drawing
 * changes: the stored label stays as 1C sent it.
 */
export function readableProductName(label: string): string {
  return label
    .replace(/\/\*\s*([^/*]*?)\s*\/\*/g, "($1)")
    .replace(/\\\*\s*([^\\*]*?)\s*\\\*/g, "($1)")
    // A comma inside a number is the number's own («0,5 q», «2,5 mq»): only a comma between words gets its space.
    .replace(/(?<!\d)\s*,\s*|\s*,\s*(?!\d)/g, ", ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s{2,}/g, " ")
    .trim()
}
