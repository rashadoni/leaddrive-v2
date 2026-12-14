"use client"

import { useCallback, useState, useRef, useEffect } from "react"
import { isAiRefusalText } from "@/lib/ai/gateway/refusal-text"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { X, ArrowUp, Loader2, SquarePen, Brain, CheckCircle2, XCircle, Clock, PanelRight, Maximize2 } from "lucide-react"
import { useTranslations } from "next-intl"
import { QueryResultCard, type QueryResult, type SearchUiText } from "@/components/ai/query-result-card"
import { markdownToHtml } from "@/lib/simple-markdown"
import { sanitizeRichHtml } from "@/lib/sanitize"
import { HelpButton } from "@/components/help/help-button"
import { parseSseChunk } from "@/lib/ai/chat-live-reply"

interface AiAction {
  tool: string
  input: Record<string, unknown>
  status: "executed" | "pending_approval" | "failed"
  result?: unknown
  error?: string
  pendingActionId?: string
  riskLevel?: string
}

interface Message {
  id: string
  role: "user" | "assistant"
  content: string
  timestamp: Date
  actions?: AiAction[]
  queryResult?: QueryResult
  queryError?: string
}

// Tool labels are locale-keyed inside UI_TEXT.toolLabels

const UI_TEXT: Record<string, { title: string; greeting: string; placeholder: string; suggestions: string[]; approve: string; reject: string; approved: string; rejected: string; executed: string; failed: string; pending: string; connectionError: string; noAnswerInTime: string; capabilityDisabled: string; tooManyRequests: string; configurationMissing: string; noResponse: string; collapse: string; expand: string; clear: string; close: string; send: string; recipient: string; fields: string; unknownAction: string; toolLabels: Record<string, string>; search: SearchUiText }> = {
  en: {
    title: "Da Vinci",
    greeting: "What would you like to know about your CRM?",
    placeholder: "Ask Da Vinci...",
    suggestions: ["Summarize my sales pipeline", "Which deals are at risk?", "Top clients by revenue"],
    approve: "Approve",
    reject: "Reject",
    approved: "Approved",
    rejected: "Rejected",
    executed: "Done",
    failed: "Failed",
    pending: "Awaiting approval",
    connectionError: "Connection error. Please try again.",
    noAnswerInTime: "Da Vinci did not answer. Please ask again.",
    capabilityDisabled: "This feature is available in demo mode. Live access needs approval from an admin or LeadDrive.",
    tooManyRequests: "Too many Da Vinci requests. Please try again in a minute.",
    configurationMissing: "Da Vinci is not configured for this organization yet. Ask an admin to check AI settings.",
    noResponse: "No response",
    collapse: "Move to the side",
    expand: "Open in the centre",
    clear: "New conversation",
    close: "Close Da Vinci",
    send: "Send message",
    recipient: "To",
    fields: "Fields",
    unknownAction: "Action",
    toolLabels: { add_note: "Note", log_activity: "Activity", create_task: "Task", update_deal_stage: "Deal stage", create_ticket: "Ticket", create_deal: "Deal", send_email: "Email", update_contact: "Contact" },
    search: {
      results: "{count} results",
      showingOf: "Showing {shown} of {total}",
      openFullList: "Open full list",
      noResults: "No matching records",
      queryFailed: "Couldn't run that search",
      columns: { number: "Number", name: "Name", title: "Title", subject: "Subject", status: "Status", priority: "Priority", amount: "Amount", date: "Date", closeDate: "Close date", dueDate: "Due", email: "Email", phone: "Phone", category: "Category", stage: "Stage" },
    },
  },
  ru: {
    title: "Da Vinci",
    greeting: "Что узнать в вашей CRM?",
    placeholder: "Спросить Da Vinci...",
    suggestions: ["Сводка по воронке продаж", "Какие сделки под угрозой?", "Топ клиенты по выручке"],
    approve: "Одобрить",
    reject: "Отклонить",
    approved: "Одобрено",
    rejected: "Отклонено",
    executed: "Выполнено",
    failed: "Ошибка",
    pending: "Ожидает одобрения",
    connectionError: "Ошибка соединения. Попробуйте еще раз.",
    noAnswerInTime: "Da Vinci не ответил. Задайте вопрос ещё раз.",
    capabilityDisabled: "Функция доступна в демо-режиме. Для live-доступа нужно одобрение администратора или LeadDrive.",
    tooManyRequests: "Слишком много запросов к Da Vinci. Попробуйте еще раз через минуту.",
    configurationMissing: "Da Vinci еще не настроен для этой организации. Попросите администратора проверить AI-настройки.",
    noResponse: "Нет ответа",
    collapse: "Поставить сбоку",
    expand: "Открыть по центру",
    clear: "Новый разговор",
    close: "Закрыть Da Vinci",
    send: "Отправить сообщение",
    recipient: "Кому",
    fields: "Поля",
    unknownAction: "Действие",
    toolLabels: { add_note: "Заметка", log_activity: "Активность", create_task: "Задача", update_deal_stage: "Стадия сделки", create_ticket: "Тикет", create_deal: "Сделка", send_email: "Email", update_contact: "Контакт" },
    search: {
      results: "{count} результатов",
      showingOf: "Показано {shown} из {total}",
      openFullList: "Открыть весь список",
      noResults: "Нет подходящих записей",
      queryFailed: "Не удалось выполнить поиск",
      columns: { number: "Номер", name: "Название", title: "Заголовок", subject: "Тема", status: "Статус", priority: "Приоритет", amount: "Сумма", date: "Дата", closeDate: "Закрытие", dueDate: "Срок", email: "Email", phone: "Телефон", category: "Категория", stage: "Этап" },
    },
  },
  az: {
    title: "Da Vinci",
    greeting: "CRM-də nəyi öyrənmək istəyirsiniz?",
    placeholder: "Da Vinci-dan soruş...",
    suggestions: ["Satışlarda vəziyyət necədir?", "Hansı sövdələşmələr risk altındadır?", "Gəlirə görə ən yaxşı müştərilər"],
    approve: "Təsdiq et",
    reject: "İmtina et",
    approved: "Təsdiqləndi",
    rejected: "İmtina edildi",
    executed: "Tamamlandı",
    failed: "Xəta",
    pending: "Təsdiq gözləyir",
    connectionError: "Bağlantı xətası. Yenidən cəhd edin.",
    noAnswerInTime: "Da Vinci cavab vermədi. Sualı yenidən verin.",
    capabilityDisabled: "Bu funksiya demo rejimində əlçatandır. Live giriş üçün admin və ya LeadDrive təsdiqi lazımdır.",
    tooManyRequests: "Da Vinci üçün çox sorğu göndərildi. Bir dəqiqə sonra yenidən cəhd edin.",
    configurationMissing: "Da Vinci bu təşkilat üçün hələ qurulmayıb. Admin AI ayarlarını yoxlamalıdır.",
    noResponse: "Cavab yoxdur",
    collapse: "Yana keçir",
    expand: "Mərkəzdə aç",
    clear: "Yeni söhbət",
    close: "Da Vinci-ni bağla",
    send: "Mesajı göndər",
    recipient: "Kimə",
    fields: "Sahələr",
    unknownAction: "Əməliyyat",
    toolLabels: { add_note: "Qeyd", log_activity: "Fəaliyyət", create_task: "Tapşırıq", update_deal_stage: "Sövdələşmə mərhələsi", create_ticket: "Bilet", create_deal: "Sövdələşmə", send_email: "Email", update_contact: "Kontakt" },
    search: {
      results: "{count} nəticə",
      showingOf: "{total}-dən {shown} göstərilir",
      openFullList: "Tam siyahını aç",
      noResults: "Uyğun qeyd yoxdur",
      queryFailed: "Axtarış alınmadı",
      columns: { number: "Nömrə", name: "Ad", title: "Başlıq", subject: "Mövzu", status: "Status", priority: "Prioritet", amount: "Məbləğ", date: "Tarix", closeDate: "Bağlanma", dueDate: "Son tarix", email: "Email", phone: "Telefon", category: "Kateqoriya", stage: "Mərhələ" },
    },
  },
}

/** An answer reads as a page of text, not as a bubble. The blank lines between blocks come from the margins, so the
 *  `<br>` the markdown leaves for them is not drawn: with both, an answer stood half empty. */
const ANSWER_TEXT = [
  "min-w-0 break-words text-[15px] leading-relaxed text-foreground [&>*:first-child]:mt-0 [&_br]:hidden [&_hr]:my-4",
  "[&_p]:my-2 [&_strong]:font-semibold [&_h3]:mb-1 [&_h3]:mt-5 [&_h3]:text-base [&_h3]:font-semibold [&_h4]:mb-1 [&_h4]:mt-4 [&_h4]:text-[15px] [&_h4]:font-semibold",
  "[&_ul]:my-2 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_li]:marker:text-muted-foreground",
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-sm",
  // A table wider than the column scrolls inside it instead of running over its edge.
  "[&_table]:my-3 [&_table]:block [&_table]:w-fit [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:text-sm [&_table]:tabular-nums",
  "[&_th]:border-b [&_th]:py-2 [&_th]:pr-5 [&_th]:text-left [&_th]:align-bottom [&_th]:font-semibold [&_td]:whitespace-nowrap [&_td]:border-b [&_td]:py-2 [&_td]:pr-5 [&_td]:align-top",
].join(" ")

function getLocale(): string {
  if (typeof document === "undefined") return "ru"
  const cookie = document.cookie.split(";").map(c => c.trim()).find(c => c.startsWith("NEXT_LOCALE="))
  return cookie?.split("=")[1] || "ru"
}

function displayAiError(raw: unknown, uiText: typeof UI_TEXT["ru"]) {
  const message = typeof raw === "string" ? raw : ""
  if (!message) return uiText.noResponse
  if (
    /TENANT_CAPABILITY_DISABLED/i.test(message) ||
    /Demo is available, but live activation requires admin or LeadDrive approval/i.test(message)
  ) {
    return uiText.capabilityDisabled
  }
  if (/Too many Da Vinci requests/i.test(message)) return uiText.tooManyRequests
  if (/did not answer in time/i.test(message)) return uiText.noAnswerInTime
  // No AI key or the day's AI budget used up: the server's own words say what to do.
  if (isAiRefusalText(message)) return message
  if (/Da Vinci AI requires configuration|ANTHROPIC_API_KEY/i.test(message)) return uiText.configurationMissing
  if (/Unauthorized/i.test(message)) return uiText.connectionError
  return uiText.connectionError
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function ActionCard({ action, t, onApprove, onReject }: {
  action: AiAction
  t: typeof UI_TEXT["ru"]
  onApprove: () => void
  onReject: () => void
}) {
  const label = t.toolLabels?.[action.tool] || t.unknownAction

  if (action.status === "executed") {
    return (
      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
        <span className="text-emerald-700 dark:text-emerald-400">{t.executed}: {label}</span>
      </div>
    )
  }

  if (action.status === "failed") {
    return (
      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-red-500/10 border border-red-500/20 text-xs">
        <XCircle className="h-3.5 w-3.5 text-red-500 shrink-0" />
        <span className="text-red-700 dark:text-red-400">{t.failed}: {label}</span>
      </div>
    )
  }

  // pending_approval
  return (
    <div className="px-2.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 space-y-1.5">
      <div className="flex items-center gap-2 text-xs">
        <Clock className="h-3.5 w-3.5 text-amber-500 shrink-0" />
        <span className="text-amber-700 dark:text-amber-400 font-medium">{t.pending}: {label}</span>
      </div>
      <div className="pl-5.5 text-xs text-muted-foreground">
        {action.tool === "send_email" && typeof action.input.to === "string" && <span>{t.recipient}: {action.input.to}</span>}
        {action.tool === "update_contact" && <span>{t.fields}: {Object.keys(asRecord(action.input.fields)).length}</span>}
      </div>
      <div className="flex gap-1.5 pl-5.5">
        <Button size="sm" variant="outline" className="h-11 border-emerald-300 px-2 text-xs text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 sm:h-9" onClick={onApprove}>
          {t.approve}
        </Button>
        <Button size="sm" variant="outline" className="h-11 border-red-300 px-2 text-xs text-red-700 hover:bg-red-50 dark:text-red-300 sm:h-9" onClick={onReject}>
          {t.reject}
        </Button>
      </div>
    </div>
  )
}

interface AiAssistantPanelProps {
  showFloatingLauncher?: boolean
}

export function AiAssistantPanel({ showFloatingLauncher = true }: AiAssistantPanelProps) {
  const t = useTranslations("ai")
  const router = useRouter()
  const [open, setOpen] = useState(false)
  // The conversation opens in the middle of the screen (owner, 2026-12-14: «чтоб был по центру»). It stands at the
  // side only while the person works on a record next to it: by the header button or after opening one from an answer.
  const [docked, setDocked] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  // Id of the answer being written right now (streamed), if any.
  const [liveId, setLiveId] = useState<string | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [locale, setLocale] = useState("ru")
  const launcherRef = useRef<HTMLButtonElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const panelRef = useRef<HTMLElement>(null)

  useEffect(() => { setLocale(getLocale()) }, [open])

  const uiText = UI_TEXT[locale] || UI_TEXT.ru

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    bottomRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" })
  }, [messages])

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  const closePanel = useCallback(() => {
    setOpen(false)
    window.requestAnimationFrame(() => launcherRef.current?.focus())
  }, [])

  useEffect(() => {
    if (!open || helpOpen) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { closePanel(); return }
      // The centred window covers the page, so Tab stays inside it.
      if (event.key !== "Tab" || docked || !panelRef.current) return
      const stops = [...panelRef.current.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), textarea, [tabindex='0']")]
      const first = stops[0]
      const last = stops.at(-1)
      const inside = panelRef.current.contains(document.activeElement)
      if (event.shiftKey ? (!inside || document.activeElement === first) : (!inside || document.activeElement === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first)?.focus()
      }
    }
    window.addEventListener("keydown", handleEscape)
    return () => window.removeEventListener("keydown", handleEscape)
  }, [closePanel, docked, helpOpen, open])

  const handleApproveAction = async (msgId: string, actionIndex: number, decision: "approve" | "reject") => {
    const msg = messages.find(m => m.id === msgId)
    const action = msg?.actions?.[actionIndex]
    if (!action?.pendingActionId) return

    try {
      const res = await fetch("/api/v1/ai/approve-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionId: action.pendingActionId, decision }),
      })
      const json = await res.json()

      setMessages(prev => prev.map(m => {
        if (m.id !== msgId || !m.actions) return m
        const newActions = [...m.actions]
        newActions[actionIndex] = {
          ...newActions[actionIndex],
          status: decision === "approve" && json.success ? "executed" : decision === "reject" ? "failed" : "pending_approval",
        }
        return { ...m, actions: newActions }
      }))
    } catch {
      // silently fail
    }
  }

  const sendMessage = async (override?: string) => {
    // `override` lets the header AI-search box (and suggestion chips) send a
    // query directly. onClick passes a MouseEvent, so guard with typeof.
    const text = (typeof override === "string" ? override : input).trim()
    if (!text || loading) return

    const userMsg: Message = { id: Date.now().toString(), role: "user", content: text, timestamp: new Date() }
    setMessages(prev => [...prev, userMsg])
    setInput("")
    setLoading(true)
    const answerId = (Date.now() + 1).toString()

    try {
      const pageContext = {
        url: window.location.pathname,
        title: document.title,
      }

      const res = await fetch("/api/v1/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, context: pageContext, history: messages.slice(-6), locale, stream: true }),
      })
      // The server streams the answer as it is written (src/lib/ai/chat-live-reply.ts)
      // and ends with the same JSON body it otherwise returns; a plain JSON
      // reply (an error, or a user whose phones are hidden) is read as before.
      let json: { data?: { reply?: string; actions?: AiAction[]; queryResult?: QueryResult; queryError?: string }; error?: string }
      if (res.body && res.headers.get("content-type")?.includes("text/event-stream")) {
        json = {}
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        let shown = ""
        const show = (content: string) => {
          shown = content
          setLiveId(content ? answerId : null)
          setMessages(prev => {
            const others = prev.filter(m => m.id !== answerId)
            return content ? [...others, { id: answerId, role: "assistant", content, timestamp: new Date() }] : others
          })
        }
        for (;;) {
          const { value, done } = await reader.read()
          if (value) buffer += decoder.decode(value, { stream: true })
          const parsed = parseSseChunk(done ? `${buffer}\n\n` : buffer)
          buffer = parsed.rest
          for (const event of parsed.events) {
            if (event.type === "delta") show(shown + event.text)
            else if (event.type === "reset") show("")
            else if (event.type === "done") json = (event.body ?? {}) as typeof json
          }
          if (done) break
        }
        setLiveId(null)
      } else {
        json = await res.json()
      }

      const aiMsg: Message = {
        id: answerId,
        role: "assistant",
        content: json.data?.reply || displayAiError(json.error, uiText),
        timestamp: new Date(),
        actions: json.data?.actions,
        queryResult: json.data?.queryResult,
        queryError: json.data?.queryError,
      }
      setMessages(prev => [...prev.filter(m => m.id !== answerId), aiMsg])
    } catch {
      setLiveId(null)
      setMessages(prev => [...prev.filter(m => m.id !== answerId), {
        id: (Date.now() + 1).toString(), role: "assistant",
        content: uiText.connectionError, timestamp: new Date(),
      }])
    } finally {
      setLoading(false)
    }
  }

  // The question box grows with what is typed, up to about six lines.
  useEffect(() => {
    const box = inputRef.current
    if (!box) return
    box.style.height = "auto"
    box.style.height = `${Math.min(box.scrollHeight, 160)}px`
  }, [input, open, docked])

  // Header AI-search box dispatches "davinci:open" → open the panel and, if a
  // query was typed, run it as a smart search. Ref keeps the listener calling
  // the latest sendMessage (fresh locale/messages) without re-binding.
  const sendMessageRef = useRef(sendMessage)
  sendMessageRef.current = sendMessage
  useEffect(() => {
    function onDaVinciOpen(e: Event) {
      setOpen(true)
      setDocked(false)
      setLocale(getLocale())
      const q = (e as CustomEvent).detail?.query
      const text = typeof q === "string" ? q.trim() : ""
      if (text) {
        setInput(text)
        setTimeout(() => sendMessageRef.current(text), 60)
      }
    }
    window.addEventListener("davinci:open", onDaVinciOpen as EventListener)
    return () => window.removeEventListener("davinci:open", onDaVinciOpen as EventListener)
  }, [])

  return (
    <>
      {/* FAB Button */}
      {!open && showFloatingLauncher && (
        <button
          ref={launcherRef}
          type="button"
          onClick={() => { setDocked(false); setOpen(true) }}
          data-testid="ai-assistant-launcher"
          aria-label={uiText.title}
          className="fixed bottom-6 right-6 z-50 flex h-14 w-14 items-center justify-center rounded-full border bg-primary text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none" data-crm-button="default"
        >
          <Brain className="h-6 w-6" />
        </button>
      )}

      {/* Panel */}
      {open && (
        <div
          data-testid="ai-assistant-frame"
          data-place={docked ? "side" : "centre"}
          className={docked ? "contents" : "fixed inset-0 z-50 flex items-center justify-center bg-black/50 sm:p-6"}
          onMouseDown={event => { if (!docked && event.target === event.currentTarget) closePanel() }}
        >
        <aside
          ref={panelRef}
          role="dialog"
          aria-modal={!docked}
          aria-label={uiText.title}
          className={`flex max-w-full flex-col ${docked
            ? "fixed bottom-0 right-0 top-0 z-50 w-full border-l bg-background shadow-lg sm:w-[420px]"
            : "h-full w-full overflow-hidden bg-background shadow-lg sm:h-[min(820px,100%)] sm:max-w-[940px] sm:rounded-2xl sm:border"}`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 py-2 pl-5 pr-2">
            <h3 className="text-sm font-semibold">{uiText.title}</h3>
            <div className="flex gap-1">
              <HelpButton
                slug="ai-assistant"
                className="h-11 w-11 bg-transparent text-muted-foreground ring-0 hover:bg-muted hover:text-foreground sm:h-9 sm:w-9"
                onOpenChange={setHelpOpen}
              />
              {messages.length > 0 && (
                <Button type="button" variant="ghost" size="icon" className="h-11 w-11 text-muted-foreground sm:h-9 sm:w-9"
                  aria-label={uiText.clear}
                  title={uiText.clear}
                  disabled={loading}
                  onClick={() => { setMessages([]); inputRef.current?.focus() }}>
                  <SquarePen className="h-4 w-4" />
                </Button>
              )}
              <Button type="button" variant="ghost" size="icon" className="hidden text-muted-foreground sm:inline-flex sm:h-9 sm:w-9"
                onClick={() => setDocked(side => !side)}
                aria-label={docked ? uiText.expand : uiText.collapse}
                title={docked ? uiText.expand : uiText.collapse}>
                {docked ? <Maximize2 className="h-4 w-4" /> : <PanelRight className="h-4 w-4" />}
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-11 w-11 text-muted-foreground sm:h-9 sm:w-9"
                aria-label={uiText.close}
                title={uiText.close}
                onClick={closePanel}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Messages */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-live="polite">
            <div className={`mx-auto flex min-h-full w-full max-w-[720px] flex-col ${docked ? "px-4 py-3" : "px-5 py-4"}`}>
            {messages.length === 0 && (
              <div className="my-auto py-6">
                <p className={`text-balance font-semibold ${docked ? "text-base" : "text-xl"}`}>{uiText.greeting}</p>
                <div className="mt-5 flex flex-wrap gap-2">
                  {uiText.suggestions.map(q => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendMessage(q)}
                      className="min-h-11 rounded-full border px-4 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map(msg => msg.role === "user" ? (
              <div key={msg.id} data-testid="ai-question" className="mb-5 mt-3 flex flex-col items-end">
                <time className="mb-1 text-xs tabular-nums text-muted-foreground">{msg.timestamp.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</time>
                <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary/15 px-4 py-2.5 text-[15px] leading-relaxed text-foreground">{msg.content}</p>
              </div>
            ) : (
              <div key={msg.id} data-testid="ai-answer" className="mb-6 min-w-0 space-y-3">
                <div
                  className={ANSWER_TEXT}
                  dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(markdownToHtml(msg.content)) }}
                />
                {/* Smart AI Search — read-only result table (navigation only) */}
                {msg.queryError && (
                  <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2.5 text-sm text-red-700 dark:text-red-400">
                    {uiText.search.queryFailed}
                  </div>
                )}
                {msg.queryResult && (
                  <QueryResultCard
                    result={msg.queryResult}
                    search={uiText.search}
                    locale={locale}
                    onNavigate={(href) => {
                      // The record opens and the conversation goes on beside it; a phone has room for one of them.
                      if (window.matchMedia("(min-width: 1024px)").matches) setDocked(true)
                      else setOpen(false)
                      router.push(href)
                    }}
                  />
                )}
                {/* Actions */}
                {msg.actions && msg.actions.length > 0 && (
                  <div className="space-y-1.5">
                    {msg.actions.map((action, idx) => (
                      <ActionCard
                        key={idx}
                        action={action}
                        t={uiText}
                        onApprove={() => handleApproveAction(msg.id, idx, "approve")}
                        onReject={() => handleApproveAction(msg.id, idx, "reject")}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}

            {loading && !liveId && (
              <div className="flex items-center gap-2 pb-4 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin text-primary motion-reduce:animate-none" />
                {t("thinking")}
              </div>
            )}
            <div ref={bottomRef} />
            </div>
          </div>

          {/* Input */}
          <div className={`mx-auto w-full max-w-[720px] ${docked ? "p-3" : "px-5 pb-5 pt-2"}`}>
            <div className="flex items-end gap-2 rounded-2xl border bg-card p-2 pl-4 transition-colors focus-within:border-primary motion-reduce:transition-none">
              <textarea
                ref={inputRef}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendMessage() } }}
                placeholder={uiText.placeholder}
                aria-label={uiText.placeholder}
                rows={1}
                className="min-h-11 flex-1 resize-none bg-transparent py-2.5 text-[15px] leading-relaxed placeholder:text-muted-foreground focus:outline-none"
              />
              <Button
                size="icon"
                type="button"
                aria-label={uiText.send}
                className="h-11 w-11 shrink-0 rounded-xl"
                onClick={() => sendMessage()}
                disabled={loading || !input.trim()}
              >
                <ArrowUp className="h-5 w-5" />
              </Button>
            </div>
          </div>
        </aside>
        </div>
      )}
    </>
  )
}
