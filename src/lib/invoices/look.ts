/**
 * How the company's invoice looks (owner 2026-12-28, docs/mockups/finance-settings — «Давай, строй»): the colour of the
 * sheet. Pure: the settings page, the sheet on the screen, the PDF, the letter and the customer's page read one choice.
 */
export const SHEET_COLORS = [
  { id: "orange", hex: "#b8430f" },
  { id: "green", hex: "#0e6a40" },
  { id: "sea", hex: "#0b6f6a" },
  { id: "wine", hex: "#8a2036" },
  { id: "graphite", hex: "#3a332d" },
] as const

export type SheetColor = (typeof SHEET_COLORS)[number]["id"]
export const SHEET_COLOR_IDS = SHEET_COLORS.map((one) => one.id) as [SheetColor, ...SheetColor[]]

/** The hex of a stored choice; nothing chosen — the first one. */
export function sheetHex(choice: unknown): string {
  return (SHEET_COLORS.find((one) => one.id === choice) ?? SHEET_COLORS[0]).hex
}

/** The first letter of the name in a square of the company's colour: what stands where there is no logo. */
export function sheetLetter(name: string): string {
  return [...name.replace(/[«»"“”„'’]/g, "").trim()][0]?.toLocaleUpperCase("az") ?? "·"
}
