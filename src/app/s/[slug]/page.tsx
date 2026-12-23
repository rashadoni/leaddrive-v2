import { prisma } from "@/lib/prisma"
import { notFound } from "next/navigation"
import { runWithTenant, runWithRlsBypass } from "@/lib/rls-context"
import { getLocale } from "next-intl/server"
import type { Locale } from "@/i18n/routing"
import { answerOf, openInvitation } from "@/lib/surveys/survey-page"
import { shownQuestions, shownThanks } from "@/lib/surveys/survey-texts"
import { SurveyForm } from "./survey-form"

export const dynamic = "force-dynamic"

export default async function PublicSurveyPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const { slug } = await params
  const sp = await searchParams
  // RLS: this lookup IS the org resolution (public slug is the external identifier) → bypass scope.
  const survey = await runWithRlsBypass(() =>
    prisma.survey.findUnique({
      where: { publicSlug: slug },
      include: { organization: { select: { name: true, branding: true, logo: true } } },
    })
  )
  if (!survey || survey.status !== "active") notFound()

  // A personal link (`?i=`) names the invitation; what the client answered before is shown by it alone.
  // RLS: org resolved — the invitation and its answer are read tenant-scoped.
  const { invitation, prior } = await runWithTenant(survey.organizationId, async () => {
    const opened = await openInvitation(survey.id, sp.i)
    return { invitation: opened, prior: opened ? await answerOf(opened.id) : null }
  })
  const locale = (await getLocale()) as Locale

  const branding = (survey.organization.branding ?? {}) as { primaryColor?: string; companyName?: string; logo?: string }
  const primaryColor = branding.primaryColor || "#EA580C"
  const companyName = branding.companyName || survey.organization.name
  const logo = survey.organization.logo || branding.logo || null

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-900 dark:to-slate-800 flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-card rounded-2xl shadow-xl border p-8">
        <div className="mb-6 flex items-start gap-3">
          {logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={companyName} className="h-10 w-10 object-contain rounded" />
          )}
          <div className="flex-1">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">{companyName}</p>
            <h1 className="text-2xl font-bold mt-1">{survey.name}</h1>
            {survey.description && <p className="text-sm text-muted-foreground mt-2">{survey.description}</p>}
          </div>
        </div>
        <SurveyForm
          slug={slug}
          questions={shownQuestions(survey.type, survey.questions, locale)}
          thankYouText={shownThanks(survey.thankYouText, locale)}
          primaryColor={primaryColor}
          initialScore={prior?.score ?? null}
          initialComment={prior?.comment ?? null}
          invitation={invitation ? sp.i : null}
          // Links sent before 2026-12-23 carry the address and the ticket themselves.
          initialEmail={invitation ? null : sp.e?.trim() || null}
          initialPhone={invitation ? null : sp.p || null}
          initialTicketId={invitation ? null : sp.t || null}
        />
      </div>
    </div>
  )
}
