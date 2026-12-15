"use client"

/**
 * The one switch of this page. It always says its state in words: «некоторые переключаются,
 * некоторые on/off, голову сломать можно» (owner, 2026-12-14).
 */
export function TenantSwitch({ checked, label, words, disabled, onChange }: {
  checked: boolean
  label: string
  words: { on: string; off: string }
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      data-crm-color-role="toggle"
      onClick={() => onChange(!checked)}
      className="flex min-h-11 shrink-0 items-center gap-3 rounded-lg text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed max-sm:flex-row-reverse"
    >
      <span className={`w-24 text-right max-sm:w-auto max-sm:text-left ${checked ? "text-green-800 dark:text-green-300" : "text-muted-foreground"}`}>
        {checked ? words.on : words.off}
      </span>
      <span aria-hidden="true" className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors motion-reduce:transition-none ${checked ? "bg-green-700" : "bg-zinc-400 dark:bg-zinc-600"} ${disabled ? "opacity-50" : ""}`}>
        <span className={`absolute left-[3px] top-[3px] h-6 w-6 rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${checked ? "translate-x-5" : ""}`} />
      </span>
    </button>
  )
}
