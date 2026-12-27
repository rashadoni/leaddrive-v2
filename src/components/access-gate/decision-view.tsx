"use client"

/**
 * The owner's answer to «let me see the program» (src/lib/access-gate; mockup — docs/mockups/demo-gate).
 * One card: who asks and how to reach them, and two buttons. Works from a phone without signing in —
 * the address from his letter is what lets it. Its words are Russian: he is the only reader.
 */
import { useCallback, useEffect, useState } from "react"
import { CircleCheck, CircleX, KeyRound, LoaderCircle, Mail, Phone, UserRound } from "lucide-react"
import { askTags, type AskDecision, type AskView } from "@/lib/access-gate/rules"
import "./access-gate.css"

type Answer = { success?: boolean; code?: string; view?: AskView }

async function ask(body: { token: string; decision?: AskDecision }): Promise<Answer> {
  try {
    const response = await fetch("/api/v1/public/access-decision", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    return ((await response.json().catch(() => null)) as Answer | null) ?? { code: "ERROR" }
  } catch {
    return { code: "NETWORK" }
  }
}

const day = (iso: string) => new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Baku" }).format(new Date(iso))

const WHAT = {
  demo: { title: "Просят показать демо", allow: "Разрешить демо", done: "Демо открыто. Письмо со ссылкой ушло клиенту.", gone: "Ссылка личная, работает 3 дня и в одном браузере.", close: "Закрыть демо", closed: "Демо закрыто. Ссылка больше не работает." },
  trial: { title: "Просят пробный доступ на 14 дней", allow: "Разрешить доступ", done: "Доступ открыт. Письмо ушло клиенту.", gone: "По ссылке из письма он задаст пароль и войдёт. На это у него 7 дней.", close: "Закрыть доступ", closed: "Доступ закрыт. Ссылка из письма больше не работает." },
} as const

const ERRORS: Record<string, string> = {
  LETTER_FAILED: "Письмо клиенту не ушло, поэтому ничего не открыто. Нажмите ещё раз через минуту.",
  NETWORK: "Нет связи с интернетом. Нажмите ещё раз.",
  SLOW_DOWN: "Слишком много нажатий подряд. Подождите пару минут.",
}

export function DecisionView({ token, refusing = false }: { token: string; refusing?: boolean }) {
  const [view, setView] = useState<AskView | null>(null)
  const [state, setState] = useState<"loading" | "ready" | "bad" | "offline">("loading")
  const [busy, setBusy] = useState<AskDecision | null>(null)
  const [said, setSaid] = useState<{ text: string; good: boolean } | null>(null)

  const load = useCallback(async () => {
    setState("loading")
    const answer = await ask({ token })
    if (answer.view) {
      setView(answer.view)
      setState("ready")
    } else setState(answer.code === "BAD_LINK" ? "bad" : "offline")
  }, [token])
  useEffect(() => { void load() }, [load])

  async function decide(decision: AskDecision) {
    setBusy(decision)
    setSaid(null)
    const answer = await ask({ token, decision })
    setBusy(null)
    if (answer.view) setView(answer.view)
    if (answer.success) return
    if (answer.code === "ALREADY") return setSaid({ text: "На эту заявку уже ответили. Вот как она стоит сейчас.", good: true })
    setSaid({ text: ERRORS[answer.code ?? ""] ?? "Не получилось. Нажмите ещё раз через минуту.", good: false })
  }

  if (state === "loading") return <main className="ag" data-testid="gate-loading"><div className="ag-card ag-wait"><LoaderCircle aria-hidden className="ag-spin" />Открываем заявку…</div></main>
  if (state !== "ready" || !view) {
    return (
      <main className="ag">
        <div className="ag-card" role="alert" data-testid={`gate-${state}`}>
          <h1>{state === "bad" ? "Ссылка не подходит" : "Заявка не открылась"}</h1>
          <p>{state === "bad" ? "Она старше 30 дней или скопирована не целиком. Все заявки стоят в Demo Center." : "Проверьте интернет и попробуйте ещё раз."}</p>
          {state === "offline" && <button type="button" className="ag-btn go" onClick={() => void load()}>Попробовать ещё раз</button>}
        </div>
      </main>
    )
  }

  const words = WHAT[view.kind]
  const refuseFirst = refusing && view.state === "waiting"

  return (
    <main className="ag">
      <article className="ag-card" data-testid="gate-card" data-state={view.state}>
        <header>
          <span className="ag-mark"><KeyRound aria-hidden /></span>
          <div>
            <p className="ag-kind">{words.title}{view.site ? ` · с сайта ${view.site}` : ""}</p>
            <h1>{view.company}</h1>
          </div>
        </header>
        <ul className="ag-tags">{askTags(view).map((item) => <li key={item.text} className={item.good ? "good" : "warn"}>{item.text}</li>)}</ul>

        <div className="ag-who">
          <p className="ag-line"><UserRound aria-hidden /><span><b>{view.person}</b>{view.jobTitle && <small>{view.jobTitle}</small>}</span></p>
          {view.phone && <a className="ag-line" href={`tel:${view.phone.replace(/[^\d+]/g, "")}`}><Phone aria-hidden /><span><b>{view.phone}</b><small>Позвонить</small></span></a>}
          <a className="ag-line" href={`mailto:${view.email}`}><Mail aria-hidden /><span><b>{view.email}</b><small>Написать</small></span></a>
        </div>
        {view.wants.length > 0 && <p className="ag-small">Интересует: {view.wants.join(", ")}</p>}
        {view.message && <blockquote>{view.message}</blockquote>}
        <p className="ag-small">Заявка пришла {day(view.askedAt)}</p>

        {said && <p className={`ag-said ${said.good ? "" : "bad"}`} role="alert" data-testid="gate-said">{said.text}</p>}

        {view.state === "waiting" && (
          <>
            {refuseFirst && <p className="ag-ask">Отказать этой компании? Клиент получит короткий вежливый ответ.</p>}
            <div className="ag-acts">
              <button type="button" className={`ag-btn ${refuseFirst ? "" : "go"}`} disabled={busy !== null} onClick={() => void decide("allow")} data-testid="gate-allow">
                {busy === "allow" ? "Отправляем письмо…" : words.allow}
              </button>
              <button type="button" className={`ag-btn ${refuseFirst ? "no" : ""}`} disabled={busy !== null} onClick={() => void decide("refuse")} data-testid="gate-refuse">
                {busy === "refuse" ? "Отказываем…" : "Отказать"}
              </button>
            </div>
          </>
        )}
        {view.state === "allowed" && (
          <>
            <div className="ag-done good" data-testid="gate-done"><CircleCheck aria-hidden /><div><b>{words.done}</b><span>{words.gone}</span></div></div>
            <div className="ag-acts"><button type="button" className="ag-btn" disabled={busy !== null} onClick={() => void decide("close")} data-testid="gate-close">{busy === "close" ? "Закрываем…" : words.close}</button></div>
          </>
        )}
        {view.state === "refused" && (
          <>
            <div className="ag-done" data-testid="gate-done"><CircleX aria-hidden /><div><b>Доступа нет.</b><span>Вы отказали или закрыли его{view.decidedAt ? ` ${day(view.decidedAt)}` : ""}.</span></div></div>
            <div className="ag-acts"><button type="button" className="ag-btn" disabled={busy !== null} onClick={() => void decide("allow")} data-testid="gate-allow">{busy === "allow" ? "Отправляем письмо…" : "Всё-таки разрешить"}</button></div>
          </>
        )}
        {view.state === "opened" && (
          <div className="ag-done good" data-testid="gate-done"><CircleCheck aria-hidden /><div><b>Клиент уже вошёл в программу.</b><span>Дни и тариф — в «Управление клиентами», карточка пробных доступов.</span></div></div>
        )}
      </article>
    </main>
  )
}
