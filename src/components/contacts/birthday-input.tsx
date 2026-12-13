"use client"

/**
 * A birthday as three small fields — day, month by name, year — because the year is the one thing people
 * do not give (owner, 2026-12-13). A browser's date field cannot hold «14 декабря» without a year, and
 * shows the month as a number the American way round. The rules are lib/contacts/birthday.
 */
import { useLocale, useTranslations } from "next-intl"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { birthdayToIso, daysInMonth, monthNames, type Birthday } from "@/lib/contacts/birthday"

export interface BirthdayDraft {
  day: string
  month: string
  year: string
}

export const EMPTY_BIRTHDAY: BirthdayDraft = { day: "", month: "", year: "" }

export function birthdayDraft(birthday: Birthday | null | undefined): BirthdayDraft {
  return birthday ? { day: String(birthday.day), month: String(birthday.month), year: birthday.year === null ? "" : String(birthday.year) } : EMPTY_BIRTHDAY
}

/** What was chosen: a birthday, none at all, or something that is not a day («31 февраля», a day without a month). */
export function birthdayOf(draft: BirthdayDraft): { ok: true; birthday: Birthday | null } | { ok: false } {
  const year = draft.year.trim()
  if (!draft.day && !draft.month && !year) return { ok: true, birthday: null }
  const birthday = { day: Number(draft.day), month: Number(draft.month), year: year ? Number(year) : null }
  return birthdayToIso(birthday) ? { ok: true, birthday } : { ok: false }
}

export function BirthdayInput({ idPrefix, value, onChange, disabled, problem }: {
  idPrefix: string
  value: BirthdayDraft
  onChange: (next: BirthdayDraft) => void
  disabled?: boolean
  /** Drawn in red, with the reason under the fields. */
  problem?: boolean
}) {
  const t = useTranslations("birthday")
  const locale = useLocale()
  const days = value.month ? daysInMonth(Number(value.month), value.year.length === 4 ? Number(value.year) : null) : 31
  const ring = problem ? "border-destructive" : ""
  return (
    <div>
      <div className="grid grid-cols-[4.75rem_minmax(0,1fr)_5.25rem] gap-2" data-birthday-input>
        <Select id={`${idPrefix}-day`} aria-label={t("day")} aria-invalid={problem} className={ring} disabled={disabled} value={value.day} onChange={(event) => onChange({ ...value, day: event.target.value })}>
          <option value="">{t("day")}</option>
          {Array.from({ length: Math.max(days, Number(value.day) || 0) }, (_, index) => <option key={index} value={String(index + 1)}>{index + 1}</option>)}
        </Select>
        <Select id={`${idPrefix}-month`} aria-label={t("month")} aria-invalid={problem} className={ring} disabled={disabled} value={value.month} onChange={(event) => onChange({ ...value, month: event.target.value })}>
          <option value="">{t("month")}</option>
          {monthNames(locale).map((name, index) => <option key={name} value={String(index + 1)}>{name}</option>)}
        </Select>
        <Input id={`${idPrefix}-year`} aria-label={t("yearOptional")} aria-invalid={problem} className={ring} inputMode="numeric" maxLength={4} autoComplete={NO_AUTOFILL} placeholder={t("year")} disabled={disabled} value={value.year} onChange={(event) => onChange({ ...value, year: event.target.value.replace(/\D/g, "") })} />
      </div>
      {problem ? <p className="mt-1 text-xs text-destructive" data-testid="field-problem">{t("problem")}</p> : null}
    </div>
  )
}
