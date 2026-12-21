/**
 * E3 — public branded unsubscribe confirmation for sequence emails.
 *
 * /unsubscribe?o=<orgId>&e=<email>&t=<hmac>
 *
 * SAFETY: a GET NEVER mutates — mail-security scanners (SafeLinks, Mimecast…)
 * follow footer links with GET on delivery, and a GET-side opt-out would let
 * them silently unsubscribe recipients who never clicked. The GET renders a
 * confirm button; the suppression happens in the form's Server Action only.
 * (The RFC 8058 one-click POST endpoint stays the machine path.)
 *
 * The words are in the organization's language (az/ru/en), the same
 * language as the footer link of its campaign letters; a link that does not
 * verify names no organization, so that page speaks all three.
 */
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { runWithTenant, runWithRlsBypass } from "@/lib/rls-context"
import { verifySequenceUnsubToken, suppressSequenceEmail } from "@/lib/sequence-unsubscribe"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import type { Locale } from "@/i18n/routing"

export const dynamic = "force-dynamic"

async function resolveOrganization(organizationId: string): Promise<{ name: string | null; locale: Locale }> {
  const org = await runWithRlsBypass(() =>
    prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, settings: true } }),
  )
  return { name: org?.name ?? null, locale: organizationLocale(org?.settings) }
}

type Words = {
  errorTitle: string
  errorText: string
  doneTitle: string
  done: (email: string, organization: string | null) => string
  askTitle: string
  ask: (email: string, organization: string | null) => string
  button: string
}

const WORDS: Record<Locale, Words> = {
  az: {
    errorTitle: "Nəsə alınmadı",
    errorText: "Bir azdan yenidən cəhd edin.",
    doneTitle: "Abunəlikdən çıxdınız",
    done: (email, org) => `${email} ${org ? `«${org}» şirkətindən ` : ""}daha məktub almayacaq.`,
    askTitle: "Məktublardan imtina edirsiniz?",
    ask: (email, org) => `${email} ${org ? `«${org}» şirkətindən ` : ""}məktub almağı dayandıracaq.`,
    button: "Abunəlikdən çıx",
  },
  ru: {
    errorTitle: "Что-то пошло не так",
    errorText: "Попробуйте ещё раз чуть позже.",
    doneTitle: "Вы отписаны",
    done: (email, org) => `${email} больше не будет получать письма${org ? ` от «${org}»` : ""}.`,
    askTitle: "Отписаться от писем?",
    ask: (email, org) => `${email} перестанет получать письма${org ? ` от «${org}»` : ""}.`,
    button: "Отписаться",
  },
  en: {
    errorTitle: "Something went wrong",
    errorText: "Please try again in a moment.",
    doneTitle: "Unsubscribed",
    done: (email, org) => `${email} will no longer receive emails${org ? ` from “${org}”` : ""}.`,
    askTitle: "Unsubscribe?",
    ask: (email, org) => `${email} will stop receiving emails${org ? ` from “${org}”` : ""}.`,
    button: "Unsubscribe",
  },
}

async function confirmUnsubscribe(formData: FormData) {
  "use server"
  const organizationId = String(formData.get("o") ?? "")
  const email = String(formData.get("e") ?? "").trim().toLowerCase()
  const token = String(formData.get("t") ?? "")
  if (!organizationId || !email || !token || !verifySequenceUnsubToken(organizationId, email, token)) {
    redirect("/unsubscribe")
  }
  try {
    await runWithTenant(organizationId, () =>
      suppressSequenceEmail(prisma, { organizationId, email, reason: "unsubscribe_page" }),
    )
  } catch (err) {
    console.error("[/unsubscribe] action error:", err instanceof Error ? err.message : "unknown")
    redirect(`/unsubscribe?o=${encodeURIComponent(organizationId)}&e=${encodeURIComponent(email)}&t=${encodeURIComponent(token)}&err=1`)
  }
  redirect(`/unsubscribe?o=${encodeURIComponent(organizationId)}&e=${encodeURIComponent(email)}&t=${encodeURIComponent(token)}&done=1`)
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <div className="max-w-md w-full bg-card border border-zinc-200 dark:border-zinc-700 rounded-xl p-8 text-center shadow-sm">
        {children}
      </div>
    </main>
  )
}

export default async function SequenceUnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ o?: string; e?: string; t?: string; done?: string; err?: string }>
}) {
  const sp = await searchParams
  const organizationId = sp.o ?? ""
  const email = (sp.e ?? "").trim().toLowerCase()
  const token = sp.t ?? ""

  const valid =
    !!organizationId && !!email && !!token && verifySequenceUnsubToken(organizationId, email, token)

  if (!valid) {
    return (
      <Card>
        <div className="text-4xl mb-3">✕</div>
        <h1 className="text-xl font-semibold mb-2">Keçid etibarsızdır · Ссылка недействительна · Invalid link</h1>
        <p className="text-sm text-muted-foreground">
          Məktubdakı keçidi yenidən açın. / Откройте ссылку отписки из письма ещё раз. / Please reopen the unsubscribe link from the email.
        </p>
      </Card>
    )
  }

  const { name: organizationName, locale } = await resolveOrganization(organizationId)
  const words = WORDS[locale]

  if (sp.err) {
    return (
      <Card>
        <div className="text-4xl mb-3">⚠</div>
        <h1 className="text-xl font-semibold mb-2">{words.errorTitle}</h1>
        <p className="text-sm text-muted-foreground">{words.errorText}</p>
      </Card>
    )
  }

  if (sp.done) {
    return (
      <Card>
        <div className="text-4xl mb-3">✓</div>
        <h1 className="text-xl font-semibold mb-2">{words.doneTitle}</h1>
        <p className="text-sm text-muted-foreground leading-relaxed">{words.done(email, organizationName)}</p>
      </Card>
    )
  }

  // GET with a valid token → CONFIRMATION ONLY (no side effects: scanners
  // and prefetchers land here and must change nothing).
  return (
    <Card>
      <div className="text-4xl mb-3">✉</div>
      <h1 className="text-xl font-semibold mb-2">{words.askTitle}</h1>
      <p className="text-sm text-muted-foreground mb-6 leading-relaxed">{words.ask(email, organizationName)}</p>
      <form action={confirmUnsubscribe}>
        <input type="hidden" name="o" value={organizationId} />
        <input type="hidden" name="e" value={email} />
        <input type="hidden" name="t" value={token} />
        <button
          type="submit"
          className="w-full rounded-lg bg-primary text-primary-foreground py-2.5 text-sm font-medium hover:opacity-90"
        >
          {words.button}
        </button>
      </form>
    </Card>
  )
}
