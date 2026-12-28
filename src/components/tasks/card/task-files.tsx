"use client"

import { useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Download, FileText, Loader2, Plus, X } from "lucide-react"
import { toast } from "sonner"
import { formatFileSize } from "@/lib/format-file-size"
import { filesFromPicker, sendTaskFiles, type TaskFileToSend } from "@/lib/tasks/task-file-upload"
import { TASK_FILE_EXTENSIONS } from "@/lib/tasks/task-file-rules"
import { Block, useCardDays } from "./kit"

export interface CardFile { id: string; fileName: string; originalName: string; fileSize: number; createdAt: string }

/** The task's files. With none the block is one line: a title and «add». */
export function TaskFiles({ taskId, orgId, files, onRefresh }: { taskId: string; orgId?: string; files: CardFile[]; onRefresh: () => void }) {
  const t = useTranslations("tasks")
  const { day } = useCardDays()
  const locale = useLocale()
  const picker = useRef<HTMLInputElement | null>(null)
  const [uploading, setUploading] = useState(false)

  // Several at once and up to 100 MB each, in parts — the same way as the board's card (task-file-upload.ts).
  const upload = async (items: TaskFileToSend[]) => {
    if (items.length === 0) return
    setUploading(true)
    try {
      const { added, failed } = await sendTaskFiles(taskId, items, { onFileDone: () => onRefresh() })
      for (const failure of failed) toast.error(`${failure.name}: ${failure.refusal === "too_big" ? t("attachTooLarge") : failure.message || t("attachError")}`)
      if (added.length > 0) onRefresh()
    } catch { toast.error(t("attachError")) } finally { setUploading(false) }
  }
  const remove = async (id: string) => {
    try {
      const res = await fetch(`/api/v1/tasks/${taskId}/files/${id}`, { method: "DELETE", headers: orgId ? { "x-organization-id": orgId } : {} })
      if (!res.ok) throw new Error()
      onRefresh()
    } catch { toast.error(t("attachDeleteError")) }
  }

  return (
    <Block
      title={t("card.files")} testId="task-files"
      side={<><input ref={picker} type="file" multiple aria-label={t("attachAdd")} accept={[...TASK_FILE_EXTENSIONS].join(",")} className="hidden" onChange={(event) => { const chosen = filesFromPicker(event.target.files); event.target.value = ""; void upload(chosen) }} /><button type="button" disabled={uploading} onClick={() => picker.current?.click()} className="-my-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 font-semibold text-orange-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 dark:text-orange-300">{uploading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}{t("card.add")}</button></>}
    >
      {files.length > 0 ? (
        <ul>
          {files.map((file) => (
            <li key={file.id} className="flex min-h-[52px] items-center gap-3 border-t first:border-t-0">
              <FileText className="h-5 w-5 shrink-0 text-orange-700 dark:text-orange-300" aria-hidden />
              <div className="min-w-0 flex-1 py-1.5"><p className="truncate font-medium" title={file.originalName}>{file.originalName}</p><p className="text-[13px] text-muted-foreground">{formatFileSize(file.fileSize, locale)}, {day(file.createdAt)}</p></div>
              <a href={`/uploads/tasks/${file.fileName}`} target="_blank" rel="noopener noreferrer" aria-label={`${t("attachDownload")}: ${file.originalName}`} className="grid h-11 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Download className="h-[18px] w-[18px]" aria-hidden /></a>
              <button type="button" onClick={() => void remove(file.id)} aria-label={`${t("attachRemove")}: ${file.originalName}`} className="grid h-11 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="h-4 w-4" aria-hidden /></button>
            </li>
          ))}
        </ul>
      ) : null}
    </Block>
  )
}
