/**
 * «Первые шаги» on «Рассылки» (owner 2026-12-05, mockup «Маркетинг» — «Давай»): what a new company has to set up
 * once before its first campaign, and which of it is done. Three things — the company's mail, the clients, the
 * letter's signature — then the first campaign itself, which opens only when the three are there.
 *
 * Every «done» reads what the send itself reads: the mail is the company's proven domain (src/lib/company-mail),
 * the clients are the people a campaign to «all» reaches by e-mail, the signature is the foot every letter carries
 * (`letterFooter`). So the card cannot say «ready» while the send would refuse.
 *
 * Pure: the card (a client component) and the route read it.
 */

export type FirstStepsMailState = "none" | "pending" | "failed" | "live"

export interface FirstStepsData {
  mail: { state: FirstStepsMailState; domain: string | null; fromEmail: string | null }
  /** Contacts and leads, and how many of them have an e-mail address. */
  clients: { total: number; withEmail: number }
  /** The foot of every letter: the name (the organization's when none was given) and the address. */
  signature: { companyName: string; address: string }
  /** A campaign has gone out (or is going): the card has done its job and is not shown. */
  sentAny: boolean
  /** What this person may do from the card; the rest is said, not offered. */
  can: { mail: boolean; clients: boolean; signature: boolean }
}

export type FirstStepId = "mail" | "clients" | "signature" | "first"

export interface FirstStep {
  id: FirstStepId
  n: 1 | 2 | 3 | 4
  done: boolean
  /** The mail is waiting for its records, or stopped working: there is nothing to press but «open the records». */
  waiting: boolean
  /** The step the card points at now. */
  next: boolean
  /** The first campaign before the three are done. */
  locked: boolean
}

export interface FirstStepsPlan {
  steps: FirstStep[]
  /** How many of the three set-up steps are done (the fourth is the campaign itself). */
  done: number
  ready: boolean
}

export function firstStepsPlan(data: FirstStepsData): FirstStepsPlan {
  const done: Record<Exclude<FirstStepId, "first">, boolean> = {
    mail: data.mail.state === "live",
    clients: data.clients.withEmail > 0,
    signature: data.signature.address.trim() !== "" && data.signature.companyName.trim() !== "",
  }
  const waiting = data.mail.state === "pending" || data.mail.state === "failed"
  const setUp = (["mail", "clients", "signature"] as const)
  const count = setUp.filter((id) => done[id]).length
  const ready = count === setUp.length
  const nextId: FirstStepId | null = setUp.find((id) => !done[id] && !(id === "mail" && waiting)) ?? (ready ? "first" : null)
  const steps: FirstStep[] = [
    { id: "mail", n: 1, done: done.mail, waiting: !done.mail && waiting, next: nextId === "mail", locked: false },
    { id: "clients", n: 2, done: done.clients, waiting: false, next: nextId === "clients", locked: false },
    { id: "signature", n: 3, done: done.signature, waiting: false, next: nextId === "signature", locked: false },
    { id: "first", n: 4, done: false, waiting: false, next: nextId === "first", locked: !ready },
  ]
  return { steps, done: count, ready }
}
