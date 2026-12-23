"use client"

import { useEffect, useState } from "react"
import { useParams } from "next/navigation"
import { useTranslations, useLocale } from "next-intl"
import { formatDate, formatDateTime } from "@/lib/format-date"

const TYPE_EMOJI: Record<string, string> = {
  conference: "🎤", webinar: "💻", workshop: "🔧", meetup: "☕", exhibition: "🏛️", other: "📋",
}

/** What the public route says about an event. */
type PublicEvent = {
  name: string
  description: string | null
  type: string
  startDate: string
  endDate: string | null
  location: string | null
  isOnline: boolean
  maxParticipants: number | null
  registeredCount: number
  tags: string[]
  organizer: string
  timezone: string
  canRegister: boolean
  isFull: boolean
}

const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }

/** Each refusal of the server in the guest's words; anything else is «try again». */
const REFUSALS: Record<string, string> = {
  ALREADY_REGISTERED: "refusedAlready",
  EVENT_FULL: "refusedFull",
  REGISTRATION_CLOSED: "registrationClosedDesc",
  EMAIL_INVALID: "refusedEmail",
  NAME_INVALID: "refusedName",
  TOO_MANY_REQUESTS: "refusedTooMany",
}

export default function EventRegistrationPage() {
  const t = useTranslations("eventRegistration")
  const locale = useLocale()
  const params = useParams()
  const [event, setEvent] = useState<PublicEvent | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState<{ emailed: boolean; meetingUrl: string | null } | null>(null)
  const [error, setError] = useState("")

  const [form, setForm] = useState({
    name: "", email: "", phone: "", company: "", notes: "",
  })

  useEffect(() => {
    fetch(`/api/v1/public/events/${params.id}/register`)
      .then(r => r.json())
      .then(json => { if (json.success) setEvent(json.data) })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [params.id])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim() || !form.email.trim()) return setError(t("errorRequired"))
    setSubmitting(true)
    setError("")

    try {
      const res = await fetch(`/api/v1/public/events/${params.id}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) return setError(t(REFUSALS[json?.code] ?? "refusedOther"))
      setDone({ emailed: Boolean(json.data?.emailed), meetingUrl: json.data?.meetingUrl || null })
    } catch {
      setError(t("refusedOther"))
    } finally { setSubmitting(false) }
  }

  const set = (key: string, value: string) => setForm(f => ({ ...f, [key]: value }))

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-indigo-50 via-white to-purple-50 flex items-center justify-center">
        <div className="animate-pulse text-center">
          <div className="h-8 w-48 bg-muted rounded mx-auto mb-4" />
          <div className="h-4 w-32 bg-muted rounded mx-auto" />
        </div>
      </div>
    )
  }

  if (!event) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-red-50 via-white to-orange-50 flex items-center justify-center">
        <div className="text-center">
          <div className="text-6xl mb-4">😕</div>
          <h1 className="text-2xl font-bold text-foreground">{t("notFound")}</h1>
          <p className="text-muted-foreground mt-2">{t("notFoundDesc")}</p>
        </div>
      </div>
    )
  }

  // The hour the doors open: the organizer's clock, wherever the guest is.
  const zone = { timeZone: event.timezone as string }
  const moment = (value: string) => formatDateTime(value, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", ...zone })

  if (done) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-green-50 via-white to-emerald-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full text-center">
          <div className="text-7xl mb-6">🎉</div>
          <h1 className="text-3xl font-bold text-foreground mb-2">{t("confirmed")}</h1>
          <p className="text-muted-foreground mb-6">
            {t("confirmedDesc", { name: event.name })}
          </p>
          <div className="bg-card rounded-2xl shadow-lg p-6 text-left space-y-3">
            <div className="flex items-center gap-3">
              <span className="text-2xl">📅</span>
              <div>
                <p className="text-xs text-muted-foreground uppercase">{t("date")}</p>
                <p className="font-semibold">{moment(event.startDate)}</p>
              </div>
            </div>
            {event.location && (
              <div className="flex items-center gap-3">
                <span className="text-2xl">📍</span>
                <div>
                  <p className="text-xs text-muted-foreground uppercase">{t("location")}</p>
                  <p className="font-semibold">{event.location}</p>
                </div>
              </div>
            )}
            {done.meetingUrl && (
              <div className="flex items-center gap-3">
                <span className="text-2xl">🔗</span>
                <div>
                  <p className="text-xs text-muted-foreground uppercase">{t("joinOnline")}</p>
                  <a href={done.meetingUrl} className="break-all font-semibold text-indigo-600 hover:underline" target="_blank" rel="noreferrer">{done.meetingUrl}</a>
                </div>
              </div>
            )}
          </div>

          {/* Said only when the letter really left. */}
          {done.emailed ? (
            <div className="mt-6 bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800 text-left">
              <p className="font-semibold mb-1">{t("checkEmail")}</p>
              <p className="text-amber-700 text-xs">{t("checkEmailDesc")}</p>
            </div>
          ) : (
            <p className="mt-6 text-sm text-muted-foreground">{t("noLetter")}</p>
          )}
        </div>
      </div>
    )
  }

  const canRegister = event.canRegister && !event.isFull
  const spotsLeft = event.maxParticipants ? event.maxParticipants - event.registeredCount : null

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-50 via-white to-purple-50">
      {/* Hero Banner */}
      <div className="bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-500 text-white">
        <div className="max-w-3xl mx-auto px-4 py-12 md:py-16 text-center">
          <div className="text-5xl mb-4">{TYPE_EMOJI[event.type] || "📋"}</div>
          <h1 className="text-3xl md:text-4xl font-bold mb-3">{event.name}</h1>
          {event.organizer && <p className="-mt-1 mb-3 text-sm opacity-90">{t("organizer", { name: event.organizer })}</p>}
          <div className="flex items-center justify-center gap-4 text-sm opacity-90 flex-wrap">
            <span className="flex items-center gap-1.5">
              📅 {formatDate(event.startDate, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "long", year: "numeric", ...zone })}
            </span>
            {event.location && <span className="flex items-center gap-1.5">📍 {event.location}</span>}
            {event.isOnline && <span className="flex items-center gap-1.5">🌐 {t("onlineEvent")}</span>}
          </div>
          {spotsLeft !== null && spotsLeft > 0 && (
            <div className="mt-4 inline-block bg-white/20 rounded-full px-4 py-1.5 text-sm font-medium backdrop-blur-sm">
              {t("spotsRemaining", { count: spotsLeft })}
            </div>
          )}
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 -mt-8">
        <div className="grid md:grid-cols-5 gap-6">
          {/* Registration Form */}
          <div className="md:col-span-3">
            <div className="bg-card rounded-2xl shadow-xl p-6 md:p-8">
              <h2 className="text-xl font-bold text-foreground mb-1">{t("registerNow")}</h2>
              <p className="text-sm text-muted-foreground mb-6">{t("registerDesc")}</p>

              {!canRegister ? (
                <div className="text-center py-8">
                  <div className="text-5xl mb-4">{event.isFull ? "😔" : "🔒"}</div>
                  <h3 className="text-lg font-bold text-foreground/70">
                    {event.isFull ? t("eventFull") : t("registrationClosed")}
                  </h3>
                  <p className="text-muted-foreground text-sm mt-1">
                    {event.isFull ? t("eventFullDesc") : t("registrationClosedDesc")}
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-foreground/70 mb-1">{t("labelName")}</label>
                    <input
                      type="text" required value={form.name} onChange={e => set("name", e.target.value)}
                      className="w-full px-4 py-3 border border-border rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all text-sm"
                      placeholder={t("placeholderName")}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-foreground/70 mb-1">{t("labelEmail")}</label>
                    <input
                      type="email" required value={form.email} onChange={e => set("email", e.target.value)}
                      className="w-full px-4 py-3 border border-border rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all text-sm"
                      placeholder="ad@example.az"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-foreground/70 mb-1">{t("labelPhone")}</label>
                      <input
                        type="tel" value={form.phone} onChange={e => set("phone", e.target.value)}
                        className="w-full px-4 py-3 border border-border rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all text-sm"
                        placeholder="+994..."
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-foreground/70 mb-1">{t("labelCompany")}</label>
                      <input
                        type="text" value={form.company} onChange={e => set("company", e.target.value)}
                        className="w-full px-4 py-3 border border-border rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all text-sm"
                        placeholder={t("placeholderCompany")}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-foreground/70 mb-1">{t("labelNotes")}</label>
                    <textarea
                      value={form.notes} onChange={e => set("notes", e.target.value)} rows={2}
                      className="w-full px-4 py-3 border border-border rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all text-sm resize-none"
                      placeholder={t("placeholderNotes")}
                    />
                  </div>

                  {error && (
                    <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-xl" role="alert">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit" disabled={submitting}
                    className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-semibold py-3.5 rounded-xl hover:from-indigo-700 hover:to-purple-700 transition-all shadow-lg shadow-indigo-500/25 disabled:opacity-60"
                  >
                    {submitting ? t("registering") : t("registerForEvent")}
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* Event Info Sidebar */}
          <div className="md:col-span-2 space-y-4">
            <div className="bg-card rounded-2xl shadow-lg p-5">
              <h3 className="font-bold text-foreground mb-3">{t("eventDetails")}</h3>
              <div className="space-y-3 text-sm">
                <div className="flex gap-3">
                  <span className="text-lg">📅</span>
                  <div>
                    <p className="text-muted-foreground text-xs">{t("dateTime")}</p>
                    <p className="font-medium">{moment(event.startDate)}</p>
                    {event.endDate && (
                      <p className="text-muted-foreground text-xs mt-0.5">
                        {t("until", { moment: moment(event.endDate) })}
                      </p>
                    )}
                  </div>
                </div>
                {event.location && (
                  <div className="flex gap-3">
                    <span className="text-lg">📍</span>
                    <div>
                      <p className="text-muted-foreground text-xs">{t("location")}</p>
                      <p className="font-medium">{event.location}</p>
                    </div>
                  </div>
                )}
                {event.isOnline && (
                  <div className="flex gap-3">
                    <span className="text-lg">🌐</span>
                    <div>
                      <p className="text-muted-foreground text-xs">{t("format")}</p>
                      <p className="font-medium">{t("onlineEvent")}</p>
                    </div>
                  </div>
                )}
                <div className="flex gap-3">
                  <span className="text-lg">👥</span>
                  <div>
                    <p className="text-muted-foreground text-xs">{t("registered")}</p>
                    <p className="font-medium">
                      {event.maxParticipants
                        ? t("participantsOf", { count: event.registeredCount, max: event.maxParticipants })
                        : t("participants", { count: event.registeredCount })}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {event.description && (
              <div className="bg-card rounded-2xl shadow-lg p-5">
                <h3 className="font-bold text-foreground mb-2">{t("about")}</h3>
                <p className="text-sm text-muted-foreground whitespace-pre-wrap">{event.description}</p>
              </div>
            )}

            {event.tags?.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {event.tags.map((tag: string) => (
                  <span key={tag} className="bg-card shadow-sm px-3 py-1 rounded-full text-xs font-medium text-muted-foreground">
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="text-center py-8 text-xs text-muted-foreground">
          {t("poweredBy")}
        </div>
      </div>
    </div>
  )
}
