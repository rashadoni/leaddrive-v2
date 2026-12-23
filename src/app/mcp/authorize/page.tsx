import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import { readConsentRequest } from "@/lib/mcp/consent"
import { readMcpPerson } from "@/lib/mcp/person"
import { ConsentView, ConsentRefused } from "@/components/mcp-connect/consent-view"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "MCP Connect · LeadDrive", robots: { index: false, follow: false }, referrer: "no-referrer" }

const FIELDS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "resource"] as const

/**
 * /mcp/authorize — where Claude or ChatGPT sends its person to allow it to read the CRM. Behind the ordinary sign-in
 * (the proxy sends a stranger to /login and back). It says who is connecting what, and nothing is written until «Allow».
 */
export default async function McpAuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [query, session, t] = await Promise.all([searchParams, auth(), getTranslations("mcpConnect.consent")])
  const user = session?.user as { id?: string; organizationId?: string; needs2fa?: boolean; needsSetup2fa?: boolean } | undefined
  if (!user?.id || !user.organizationId || user.needs2fa || user.needsSetup2fa) redirect("/login")

  const request = readConsentRequest((name) => query[name])
  if (!request) return <ConsentRefused title={t("badTitle")} text={t("badText")} back={t("toCrm")} />
  const read = await readMcpPerson(user.organizationId, user.id)
  if (!read.ok) return <ConsentRefused title={t("refusedTitle")} text={t(`reasons.${read.reason}`)} back={t("toCrm")} />

  return (
    <ConsentView
      app={request.client.app}
      person={read.person.name}
      company={read.person.orgName}
      mayWrite={read.person.writesOn}
      request={Object.fromEntries(FIELDS.flatMap((name) => typeof query[name] === "string" ? [[name, query[name] as string]] : []))}
    />
  )
}
