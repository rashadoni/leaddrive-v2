/**
 * The browser's autofill stays out of requisites (owner 2026-12-08, «Bizim rekvizitlər»: the name and the VÖEN read
 * «321221/2-28674/2026» and the phone was somebody's own — Chrome had laid a saved address card over three fields at
 * once, the VÖEN the file had just filled among them).
 *
 * A requisites form holds a company's or a counterparty's details, never the person's own, so nothing Chrome keeps about
 * its user belongs there. Chrome has ignored autocomplete="off" on address and company fields for years; a token it
 * does not know turns its autofill off for the field. Every input of a requisites form carries it — the forms are
 * listed in src/__tests__/requisites-no-browser-autofill.test.ts.
 */
export const NO_AUTOFILL = "ld-requisites"
