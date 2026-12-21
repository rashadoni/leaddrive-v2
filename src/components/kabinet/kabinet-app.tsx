"use client"

/**
 * «Kabinetim» as a page: is this browser signed in (the httpOnly cookie, asked of the server), then the panel or the
 * sign-in. A request that finds the session gone — the password changed, the person let go — brings the sign-in back.
 */
import { useCallback, useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { COMPANY_KEY, KabinetError, kabinetCall, readStored, type KabinetPanel } from "@/components/kabinet/kabinet-api"
import { KabinetSignIn } from "@/components/kabinet/kabinet-sign-in"
import { KabinetPanelView } from "@/components/kabinet/kabinet-panel"
import { useRefusal } from "@/components/kabinet/use-refusal"
import "@/components/app-launcher.css"
import "@/components/kabinet/kabinet.css"

type State = { kind: "checking" } | { kind: "out"; note: string | null } | { kind: "in"; panel: KabinetPanel | null; problem: string | null }

const LANGUAGES = [{ code: "az", label: "AZ" }, { code: "ru", label: "RU" }, { code: "en", label: "EN" }] as const

export function KabinetApp({ company }: { company: string | null }) {
  const t = useTranslations("kabinet"), locale = useLocale(), refusal = useRefusal()
  const [state, setState] = useState<State>({ kind: "checking" })
  const [initialCompany, setInitialCompany] = useState<string | null>(company)

  const loadPanel = useCallback(async () => {
    try {
      const panel = await kabinetCall<KabinetPanel>("/panel")
      setState({ kind: "in", panel, problem: null })
    } catch (error) {
      if (error instanceof KabinetError && error.status === 401) setState({ kind: "out", note: t("errors.KABINET_SIGNED_OUT") })
      else setState((current) => ({ kind: "in", panel: current.kind === "in" ? current.panel : null, problem: refusal(error) }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    // The company the person signs in to: the link, then the company's own address, then what this browser kept.
    if (!company) {
      void import("@/lib/tenant-domain").then(({ getOrgSubdomain }) => {
        const fromHost = getOrgSubdomain(window.location.hostname)
        setInitialCompany(fromHost ?? readStored(COMPANY_KEY))
      }).catch(() => setInitialCompany(readStored(COMPANY_KEY)))
    }
    kabinetCall("/session").then(() => loadPanel(), () => setState({ kind: "out", note: null }))
  }, [company, loadPanel])

  if (state.kind === "checking") return <div className="mw-screen kb-screen"><p className="kb-empty kb-center" role="status">{t("loading")}</p></div>

  if (state.kind === "out") {
    return (
      <div className="mw-screen kb-screen">
        <nav aria-label={t("languageLabel")} className="kb-languages">
          {LANGUAGES.map((language) => <a key={language.code} href={`?lang=${language.code}`} aria-current={language.code === locale ? "true" : undefined}>{language.label}</a>)}
        </nav>
        {state.note && <p className="kb-note kb-center" role="status">{state.note}</p>}
        <KabinetSignIn key={initialCompany ?? "none"} initialCompany={initialCompany} onSignedIn={() => { setState({ kind: "in", panel: null, problem: null }); void loadPanel() }} />
      </div>
    )
  }

  if (!state.panel) {
    return (
      <div className="mw-screen kb-screen">
        {state.problem
          ? <div className="kb-center kb-stack"><p className="kb-error" role="alert">{state.problem}</p><button type="button" className="mw-btn" onClick={() => void loadPanel()}>{t("retry")}</button></div>
          : <p className="kb-empty kb-center" role="status">{t("loading")}</p>}
      </div>
    )
  }
  return <KabinetPanelView panel={state.panel} reload={() => void loadPanel()} onSignedOut={() => setState({ kind: "out", note: null })} />
}
