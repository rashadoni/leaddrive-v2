/**
 * «Отправить ссылку» on the loyalty dashboard (owner 2026-12-15, the day Google
 * opened Google Wallet to every phone; the panel's «Не сделано» since 12-06):
 * the members whose card is in no phone wallet hear from the company's number
 * that it can be — the button opens their card, the card has «Add to wallet».
 *
 * The same press as «Напомнить в WhatsApp» (src/lib/loyalty/reward-reminders.ts),
 * with its own who and its own text:
 *   - Who: a member none of whose wallet buttons was ever pressed
 *     (`walletGoogleAt` and `walletAppleAt` both empty — that is all the CRM
 *     knows; a card added and later removed from the phone is not asked again).
 *   - Only while a wallet is connected on this server (`googleWalletConfig` /
 *     `appleWalletConfig`): without one the card has no button to press.
 *   - Who not, and the panel says how many of each: STOP, the member's own switch
 *     on the card, no phone, invited in the last INVITE_GAP_DAYS.
 *   - Each member is claimed BEFORE the send (`walletInviteAt`, compare-and-swap).
 *   - The text is the company's own WhatsApp template (`wallet_invite`), submitted
 *     the first time anybody opens the invite; until Meta approves it nothing goes.
 *
 * Runs in the caller's tenant scope.
 */
import { prisma } from "@/lib/prisma"
import { walletsAvailable } from "./wallet/config"
import { WALLET_INVITE_KIND } from "./whatsapp-templates"
import {
  loadReach,
  orgSender,
  panelTemplateState,
  pressSend,
  senderBlock,
  sortTargets,
  type PanelTarget,
} from "./reward-reminders"
import type { OrgSender } from "./whatsapp-notices"

/** A member is not invited again sooner than this. */
export const INVITE_GAP_DAYS = 30
/** Members invited by one press. */
export const INVITES_PER_PRESS = 100

type Fetch = typeof fetch

export type InviteRefusal = "NO_WALLET" | "NOT_ENABLED" | "NO_NUMBER" | "TEMPLATE_PENDING" | "TEMPLATE_REJECTED" | "NOBODY"

export interface InvitePlan {
  refusal: InviteRefusal | null
  template: { status: string; category: string | null } | null
  /** Members whose card is in no wallet yet. */
  notInWallet: number
  ready: number
  notReached: { noPhone: number; stopped: number; turnedOff: number; recent: number }
  gapDays: number
  perPress: number
  /** Which wallet buttons the card page has — an iPhone without Apple Wallet only opens the card. */
  wallets: { google: boolean; apple: boolean }
}

/** Is a phone wallet connected on this server — the card page then has its button. */
export function walletOffered(): boolean {
  const { google, apple } = walletsAvailable()
  return google || apple
}

/** Every member whose card is in no wallet, with where they are written to. */
async function loadTargets(orgId: string, sender: OrgSender | null): Promise<PanelTarget[]> {
  const accounts: Array<{ id: string; contactId: string; points: number; cardLinkVersion: number; whatsappNoticesOffAt: Date | null; walletInviteAt: Date | null }> =
    await prisma.loyaltyAccount.findMany({
      where: { organizationId: orgId, walletGoogleAt: null, walletAppleAt: null },
      select: { id: true, contactId: true, points: true, cardLinkVersion: true, whatsappNoticesOffAt: true, walletInviteAt: true },
      orderBy: [{ points: "desc" }, { id: "asc" }],
    })
  const reach = await loadReach(orgId, accounts, sender?.timezone ?? null)
  return accounts.map((account) => ({
    id: account.id,
    points: account.points,
    cardLinkVersion: account.cardLinkVersion,
    stampAt: account.walletInviteAt,
    reach: reach.get(account.id)!,
    body: [sender?.name ?? "", String(account.points)],
  }))
}

function refusalOf(offered: boolean, sender: OrgSender | null, template: { status: string } | null, notInWallet: number): InviteRefusal | null {
  if (!offered) return "NO_WALLET"
  if (!sender || !sender.setting.enabled) return "NOT_ENABLED"
  if (!sender.config) return "NO_NUMBER"
  if (notInWallet === 0) return "NOBODY"
  return senderBlock(sender, template)
}

async function prepare(orgId: string, deps: { fetch?: Fetch }) {
  const offered = walletOffered()
  const sender = await orgSender(orgId)
  const targets = await loadTargets(orgId, sender)
  const template = offered && sender?.setting.enabled && sender.config ? await panelTemplateState(sender, WALLET_INVITE_KIND, deps) : null
  return { sender, targets, template, refusal: refusalOf(offered, sender, template, targets.length) }
}

/** What a press would do now. Submits the invite text to Meta the first time. */
export async function planWalletInvites(orgId: string, now: Date = new Date(), deps: { fetch?: Fetch } = {}): Promise<InvitePlan> {
  const { targets, template, refusal } = await prepare(orgId, deps)
  const { ready, notReached } = sortTargets(targets, INVITE_GAP_DAYS, now)
  return {
    refusal,
    template,
    notInWallet: targets.length,
    ready: ready.length,
    notReached,
    gapDays: INVITE_GAP_DAYS,
    perPress: INVITES_PER_PRESS,
    wallets: walletsAvailable(),
  }
}

export type InviteResult =
  | { ok: false; code: InviteRefusal }
  | { ok: true; sent: number; failed: number; skipped: number; left: number }

/** The press: invite the ready members, at most INVITES_PER_PRESS of them. */
export async function sendWalletInvites(
  orgId: string,
  now: Date = new Date(),
  deps: { fetch?: Fetch; retryDelayMs?: number } = {},
): Promise<InviteResult> {
  const { sender, targets, refusal } = await prepare(orgId, deps)
  if (refusal || !sender?.config) return { ok: false, code: refusal ?? "NO_NUMBER" }
  const { ready } = sortTargets(targets, INVITE_GAP_DAYS, now)
  const outcome = await pressSend({ orgId, sender, kind: WALLET_INVITE_KIND, stamp: "walletInviteAt", ready, perPress: INVITES_PER_PRESS, now, deps })
  return { ok: true, ...outcome }
}
