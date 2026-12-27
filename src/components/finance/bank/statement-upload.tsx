"use client"

/** A statement from the internet bank: whose, which file, and — for a table seen for the first time — what each column is. */
import { useRef, useState } from "react"
import { Check, FileUp } from "lucide-react"
import { toast } from "sonner"
import { Choice, LIGHT, QUIET } from "@/components/invoices/board/kit"
import { useUploadStatement } from "@/lib/finance/hooks"
import type { BankColumnRole, BankData, BankTableShape } from "@/lib/finance/types"
import { cn } from "@/lib/utils"
import { useBankWords } from "./kit"

const ROLES: BankColumnRole[] = ["date", "credit", "debit", "amount", "counterparty", "taxId", "account", "purpose", "reference"]
const ACCEPT = ".xlsx,.csv,.txt,.sta,.mt940,.940"
type Columns = Partial<Record<BankColumnRole, number>>

export function StatementUpload({ accounts, account, onClose }: { accounts: BankData["accounts"]; account: string | null; onClose: () => void }) {
  const words = useBankWords()
  const { t } = words
  const upload = useUploadStatement()
  const picker = useRef<HTMLInputElement>(null)
  // The account whose statement is the oldest is most likely the one that is brought.
  const [whose, setWhose] = useState(() => account ?? [...accounts].sort((a, b) => (a.balanceOn ?? "").localeCompare(b.balanceOn ?? ""))[0].id)
  const [file, setFile] = useState<File | null>(null)
  const [shape, setShape] = useState<BankTableShape | null>(null)
  const [columns, setColumns] = useState<Columns>({})
  const [problem, setProblem] = useState<string | null>(null)
  const enough = columns.date !== undefined && (columns.amount !== undefined || columns.credit !== undefined || columns.debit !== undefined)

  const send = async (chosen: File, named?: Columns) => {
    setProblem(null)
    try {
      const result = await upload.mutateAsync({ bankAccountId: whose, file: chosen, columns: named })
      if (result.kind === "columns") { setShape(result.shape); setColumns(result.shape.guess); return }
      toast.success(result.added === 0 ? t("up.known") : t("up.done", { count: result.lines, added: result.added }), { duration: 7000 })
      onClose()
    } catch (error) { setProblem(words.refusal(error)) }
  }
  const roleOf = (index: number) => (Object.entries(columns).find(([, at]) => at === index)?.[0] as BankColumnRole | undefined) ?? ""
  const setRole = (index: number, role: string) => {
    setProblem(null)
    setColumns((now) => {
      const next = Object.fromEntries(Object.entries(now).filter(([key, at]) => at !== index && key !== role)) as Columns
      if (role) next[role as BankColumnRole] = index
      return next
    })
  }
  const said = problem && <p role="alert" data-testid="statement-problem" className="max-w-[64ch] rounded-[13px] bg-[#7c2418] px-3.5 py-2 text-[14.5px] font-medium text-[#fff8f2]">{problem}</p>
  const close = <button type="button" className={QUIET} disabled={upload.isPending} data-testid="upload-close" onClick={onClose}>{t("close")}</button>

  if (upload.isPending) {
    return (
      <div className="grid gap-3 py-6" role="status" data-testid="upload-reading">
        <b className="text-lg font-semibold">{t("up.reading")}</b>
        <div className="h-2 w-full max-w-[420px] overflow-hidden rounded-full bg-white/15"><i className="block h-full w-2/5 animate-pulse rounded-full bg-[#ffb98f]" /></div>
      </div>
    )
  }
  if (shape && file) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5" data-testid="statement-columns">
        <p className="max-w-[70ch] text-[#dcc9ba]"><b className="font-semibold text-[#fff8f2]">{t("up.unknown")}</b> {t("up.unknownText")}</p>
        <div className="grid grid-cols-2 gap-2 @[760px]:grid-cols-4">
          {shape.header.map((cell, index) => {
            const name = cell || `#${index + 1}`
            const sample = shape.sample.map((row) => row[index]).filter(Boolean).slice(0, 2)
            const role = roleOf(index)
            return (
              <div key={index} className="grid content-between gap-2 rounded-2xl bg-white/[0.07] p-3">
                <span className="min-w-0"><small className="block text-[13px] text-[#dcc9ba]">{name}</small>{sample.length > 0 ? sample.map((value, line) => <b key={line} className="block truncate text-[14px] font-semibold">{value}</b>) : <b className="block text-[14px]">—</b>}</span>
                <select aria-label={t("up.column", { name })} value={role} onChange={(event) => setRole(index, event.target.value)} className={cn("min-h-10 w-full rounded-xl border px-2 text-[14px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] [&_option]:bg-white [&_option]:text-[#2a1c12]", role ? "border-[#ffe3cf] bg-[#ffe3cf] text-[#5a2003]" : "border-white/30 bg-transparent text-[#dcc9ba]")}>
                  <option value="">{t("up.role.none")}</option>
                  {ROLES.map((one) => <option key={one} value={one}>{t(`up.role.${one}`)}</option>)}
                </select>
              </div>
            )
          })}
        </div>
        {said}
        <div className="flex flex-wrap gap-2.5"><button type="button" className={cn(LIGHT, "max-[480px]:flex-1")} data-testid="columns-read" onClick={() => (enough ? void send(file, columns) : setProblem(t("up.need")))}><Check aria-hidden />{t("up.read")}</button>{close}</div>
      </div>
    )
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" data-testid="statement-upload">
      <p className="max-w-[70ch] text-[#dcc9ba]"><b className="font-semibold text-[#fff8f2]">{t("up.title")}</b> {t("up.text")}</p>
      {accounts.length > 1 && (
        <div className="grid gap-2"><span className="text-sm font-medium text-[#dcc9ba]">{t("up.whose")}</span>
          <Choice dark label={t("up.whose")} value={whose} onChange={(id) => { setWhose(id); setProblem(null) }} options={accounts.map((one) => ({ id: one.id, label: `${one.accountName}, ${one.currency}` }))} />
        </div>
      )}
      {said}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className={cn(LIGHT, "max-[480px]:flex-1")} data-testid="choose-file" onClick={() => picker.current?.click()}><FileUp aria-hidden />{t("up.choose")}</button>{close}
        <input ref={picker} type="file" hidden accept={ACCEPT} data-testid="statement-file" onChange={(event) => { const chosen = event.target.files?.[0]; event.target.value = ""; if (chosen) { setFile(chosen); void send(chosen) } }} />
      </div>
    </div>
  )
}
