"use client"

import * as React from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  DEFAULT_PHONE_COUNTRY,
  PHONE_COUNTRIES,
  countryOfNumber,
  flagOf,
  isWholePhoneNumber,
  phoneCountry,
  type PhoneCountry,
} from "@/lib/phone-countries"

/**
 * A phone number with its country (owner, 2026-12-08: «сделай полноценную форму
 * с кодом страны и по умолчанию чтоб был азербайджанский флаг и названием»).
 * A country list — Azerbaijan, its flag and its name first — and the number's
 * own digits beside it. The field counts them: a number one digit short is
 * said so on leaving the field, not discovered when a code never arrives (his
 * own agent card held +994 77 320 10 0 for a week).
 *
 * The value stays what it was for every form and API: «+», the country code
 * and the digits (`+994501234567`), or "" for no number. A number from an
 * unlisted country, or an old one typed the national way, is shown and edited
 * as it is («Другая страна»).
 */
export const AZ_PHONE_DIGITS = 12 // 994 + nine
export const MAX_PHONE_DIGITS = 15

/** «+» and digits only, as typed or pasted; «00» is «+»; an Azerbaijani number stops at its nine digits. */
export function typedPhone(raw: string): string {
  let digits = raw.replace(/\D/g, "")
  if (digits.startsWith("00")) digits = digits.slice(2)
  digits = digits.slice(0, digits.startsWith("994") ? AZ_PHONE_DIGITS : MAX_PHONE_DIGITS)
  return digits ? `+${digits}` : raw.includes("+") ? "+" : ""
}

/** A whole number: «+», a country code, and as many digits as that country's numbers have. */
export function isFullPhone(value: string): boolean {
  return isWholePhoneNumber(value)
}

/**
 * The number's own digits as typed into the field of a chosen country. A
 * leading «0» (how numbers are said at home: 050…) and the country's own code
 * typed again (994 50… with Azerbaijan chosen) are dropped; the rest stops at
 * the country's longest number.
 */
export function nationalDigits(raw: string, country: PhoneCountry): string {
  let digits = raw.replace(/\D/g, "")
  if (digits.startsWith("00")) digits = digits.slice(2)
  if (digits.length > country.max && digits.startsWith(country.dial)) digits = digits.slice(country.dial.length)
  if (!country.keepsZero) digits = digits.replace(/^0+/, "")
  return digits.slice(0, country.max)
}

type Lang = "az" | "ru" | "en"
const WORDS: Record<Lang, { country: string; other: string; short: (need: number, have: number) => string }> = {
  az: { country: "Ölkə", other: "Başqa ölkə", short: (need, have) => `Nömrədə ${need} rəqəm olmalıdır, ${have} yazılıb` },
  ru: { country: "Страна", other: "Другая страна", short: (need, have) => `В номере должно быть ${need} цифр, введено ${have}` },
  en: { country: "Country", other: "Other country", short: (need, have) => `The number needs ${need} digits, ${have} typed` },
}

const subscribe = () => () => {}
function useLang(): Lang {
  const lang = React.useSyncExternalStore(subscribe, () => document.documentElement.lang, () => "az")
  return lang === "ru" || lang === "en" ? lang : "az"
}

const OTHER = "OTHER"

/** The country the field opens on for a value it is given. */
function countryFor(value: string, previous: string | null): string {
  if (!value || value === "+") return previous ?? DEFAULT_PHONE_COUNTRY
  if (!value.startsWith("+")) return OTHER
  const found = countryOfNumber(value)
  if (!found) return OTHER
  // +7 and +1 are shared: keep the one chosen if it has this code.
  if (previous && previous !== OTHER && phoneCountry(previous).dial === found.dial) return previous
  return found.iso
}

type PhoneInputProps = Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "type"> & {
  value: string
  onValueChange: (value: string) => void
}

export function PhoneInput({ value, onValueChange, onBlur, className, placeholder: _placeholder, disabled, ...props }: PhoneInputProps) {
  const lang = useLang(), words = WORDS[lang]
  const [iso, setIso] = React.useState(() => countryFor(value, null))
  const [left, setLeft] = React.useState(false)
  // A value set from outside (another card opened, a form reset) picks its own country.
  React.useEffect(() => { setIso(current => countryFor(value, current)) }, [value])

  const country = iso === OTHER ? null : phoneCountry(iso)
  const national = country && value.startsWith(`+${country.dial}`) ? value.slice(country.dial.length + 1) : ""
  const shown = country ? national : value
  const short = country !== null && national.length > 0 && national.length < country.min

  const emit = (text: string) => {
    if (!country) {
      const next = typedPhone(text)
      if (!next) setIso(DEFAULT_PHONE_COUNTRY)
      onValueChange(next)
      return
    }
    // A whole international number typed or pasted: its own country decides.
    if (text.trim().startsWith("+")) {
      const next = typedPhone(text)
      const found = next.length > 1 ? countryOfNumber(next) : null
      if (found && next.length - 1 > found.dial.length) {
        setIso(found.dial === country.dial ? country.iso : found.iso)
        const own = found.dial === country.dial ? country : found
        // Written internationally, the digits after the code are the number itself.
        onValueChange(`+${own.dial}${next.slice(own.dial.length + 1, own.dial.length + 1 + own.max)}`)
      } else if (found) {
        setIso(found.dial === country.dial ? country.iso : found.iso)
        onValueChange("")
      } else {
        setIso(OTHER)
        onValueChange(next)
      }
      return
    }
    const digits = nationalDigits(text, country)
    onValueChange(digits ? `+${country.dial}${digits}` : "")
  }

  const choose = (next: string) => {
    setIso(next)
    if (next === OTHER) { onValueChange(national && country ? `+${country.dial}${national}` : ""); return }
    const chosen = phoneCountry(next)
    onValueChange(national ? `+${chosen.dial}${national.slice(0, chosen.max)}` : "")
  }

  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <select
          aria-label={words.country}
          value={iso}
          disabled={disabled}
          onChange={event => choose(event.target.value)}
          className="h-9 min-w-0 max-w-[48%] shrink-0 rounded-md border border-input bg-background px-2 text-sm text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          data-testid="phone-country"
        >
          {PHONE_COUNTRIES.map(option => (
            <option key={option.iso} value={option.iso}>{`${flagOf(option.iso)} ${option.names[lang]} +${option.dial}`}</option>
          ))}
          <option value={OTHER}>{`🌐 ${words.other}`}</option>
        </select>
        <Input
          {...props}
          disabled={disabled}
          type="tel"
          inputMode="tel"
          autoComplete={props.autoComplete ?? "tel-national"}
          maxLength={country ? country.max + 4 : MAX_PHONE_DIGITS + 1}
          placeholder={country ? "501234567".padEnd(country.min, "0").slice(0, country.min) : "+"}
          value={shown}
          aria-invalid={props["aria-invalid"] ?? (left && short ? true : undefined)}
          className={cn("min-w-0 flex-1", left && short && "border-destructive focus-visible:ring-destructive", className)}
          onChange={event => { setLeft(false); emit(event.target.value) }}
          onBlur={event => { setLeft(true); onBlur?.(event) }}
        />
      </div>
      {left && short && country ? (
        <p className="text-xs text-destructive" role="alert" data-testid="phone-too-short">{words.short(country.min, national.length)}</p>
      ) : null}
    </div>
  )
}
