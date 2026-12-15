import { Fingerprint } from "lucide-react"

/** The card every screen before the sign-in shares. */
export function PlatformFrame({ title, text, children, error }: { title: string; text?: string; children?: React.ReactNode; error?: string | null }) {
  return (
    <main data-crm-workspace="" className="grid min-h-screen place-items-center bg-background p-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-7 text-center shadow-sm">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-xl bg-primary text-primary-foreground">
          <Fingerprint className="h-7 w-7" aria-hidden />
        </div>
        <h1 className="text-2xl font-bold">{title}</h1>
        {text ? <p className="mx-auto mt-2 max-w-sm text-base text-muted-foreground">{text}</p> : null}
        <div className="mt-6 space-y-3">{children}</div>
        <p role="alert" className="mt-4 min-h-5 text-sm font-medium text-red-700 dark:text-red-300">{error}</p>
      </div>
    </main>
  )
}
