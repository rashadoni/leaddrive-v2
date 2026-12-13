"use client"

/**
 * «Təbrik mətni» — what clients are wished on their birthday, written once by the administrator.
 *
 * The client's name is a tag, not letters: it is put in or taken out whole, and nothing inside it can be
 * spoiled. (The first version wrote «[Müştərinin adı]» into a plain field, and the owner saw it at once,
 * 2026-12-13: «случайно если скобку заденет, то потом будет жаловаться, что не ушло».) Taken out, the
 * window says so and offers it back. A gift is a press, and the message is drawn beside the text as the
 * client will see it in WhatsApp. What is stored is plain text with `{{name}}` (lib/booking/birthday-greeting).
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { EditorContent, Node, mergeAttributes, useEditor, type JSONContent } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { CheckCheck, Gift, TriangleAlert, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { GREETING_GIFTS, GREETING_MAX, GREETING_NAME, birthdayGreeting, greetingGift, withGreetingGift } from "@/lib/booking/birthday-greeting"
import { BOARD_URL, boardOf, type BirthdayBoard } from "./booking-birthdays"
import { avatarStyle, initials } from "./booking-client-face"

const NAME_NODE = "clientName"
const TAG = "mx-px inline-flex items-center rounded-md bg-sky-100 px-1.5 text-[13px] font-semibold leading-6 whitespace-nowrap text-sky-900 ring-1 ring-inset ring-sky-300 select-none dark:bg-sky-950 dark:text-sky-200 dark:ring-sky-800"

function nameNode(label: string) {
  return Node.create({
    name: NAME_NODE,
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    parseHTML: () => [{ tag: "span[data-client-name]" }],
    renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes, { "data-client-name": "", class: TAG, contenteditable: "false" }), label],
    renderText: () => GREETING_NAME,
  })
}

/** A paragraph per line, a tag per name. */
function toDoc(text: string): JSONContent {
  return {
    type: "doc",
    content: text.split("\n").map((line) => {
      const content = line.split(GREETING_NAME).flatMap((part, index): JSONContent[] => [
        ...(index > 0 ? [{ type: NAME_NODE }] : []),
        ...(part ? [{ type: "text", text: part }] : []),
      ])
      return content.length ? { type: "paragraph", content } : { type: "paragraph" }
    }),
  }
}

function fromDoc(doc: JSONContent): string {
  return (doc.content ?? []).map((block) => (block.content ?? []).map((node) => node.type === NAME_NODE ? GREETING_NAME : node.text ?? "").join("")).join("\n")
}

export function GreetingDialog({ board, onClose, onSaved }: { board: BirthdayBoard; onClose: () => void; onSaved: (next: BirthdayBoard) => void }) {
  const t = useTranslations("booking")
  const [text, setText] = useState(board.text)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const label = t("birthdaysInsertName")
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      // Plain text only: WhatsApp would not show a heading or a list the way it is drawn here.
      StarterKit.configure({
        blockquote: false, bold: false, bulletList: false, code: false, codeBlock: false, dropcursor: false, hardBreak: false,
        heading: false, horizontalRule: false, italic: false, listItem: false, listKeymap: false, link: false,
        orderedList: false, strike: false, underline: false, trailingNode: false,
      }),
      nameNode(label),
    ],
    content: toDoc(board.text),
    editorProps: {
      attributes: {
        class: "min-h-32 px-3.5 py-2.5 text-sm leading-7 outline-none [&_p]:min-h-7",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": t("birthdaysTextLabel"),
        "data-testid": "booking-greeting-text",
      },
    },
    onUpdate: ({ editor: current }) => setText(fromDoc(current.getJSON())),
  })

  const named = text.includes(GREETING_NAME)
  const gift = greetingGift(text, board.textLocale)
  const length = text.trim().length
  const tooLong = length > GREETING_MAX
  const person = board.items[0]?.name ?? t("birthdaysSample")

  function put(next: string) {
    editor?.commands.setContent(toDoc(next))
    setText(next)
  }

  /** An unchanged standard text stays the standard one; an emptied one brings it back. */
  async function save(value: string) {
    if (busy || (value && tooLong)) return
    if (board.textIsDefault && value === board.text) { onClose(); return }
    setBusy(true); setFailed(false)
    try {
      onSaved(await fetch(BOARD_URL, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: value }) }).then(boardOf))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }} widthClassName="max-w-3xl">
      <form onSubmit={(event) => { event.preventDefault(); void save(text.trim()) }}>
        <DialogHeader>
          <DialogTitle>{t("birthdaysText")}</DialogTitle>
          <DialogDescription>{t("birthdaysTextHint")}</DialogDescription>
        </DialogHeader>
        <DialogContent>
          <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_17rem]">
            <div className="min-w-0 space-y-4">
              <div>
                <p className="mb-1.5 text-sm font-medium">{t("birthdaysTextLabel")}</p>
                <div className={`rounded-lg border bg-card focus-within:ring-2 focus-within:ring-primary/20 ${tooLong ? "border-destructive" : "border-input focus-within:border-primary/40"}`}>
                  <EditorContent editor={editor} />
                </div>
                {named ? (
                  <p className="mt-1.5 text-xs text-muted-foreground">{t("birthdaysTextTip")}</p>
                ) : (
                  <div role="status" data-testid="booking-greeting-nameless" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                    <span className="flex min-w-0 items-start gap-1.5"><TriangleAlert aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />{t("birthdaysNameLost")}</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => put(`${GREETING_NAME}, ${text.replace(/^[\s,]+/, "")}`)}><UserRound aria-hidden="true" className="h-4 w-4" />{t("birthdaysNameBack")}</Button>
                  </div>
                )}
                {tooLong ? <p role="alert" className="mt-1.5 text-xs text-destructive">{t("birthdaysTooLong", { count: length, max: GREETING_MAX })}</p> : null}
              </div>
              <div role="group" aria-label={t("birthdaysGiftLabel")}>
                <p className="mb-1.5 flex items-center gap-1.5 text-sm font-medium"><Gift aria-hidden="true" className="h-4 w-4 text-primary" />{t("birthdaysGiftLabel")}</p>
                <div className="flex flex-wrap gap-2">
                  {GREETING_GIFTS.map((item) => (
                    <Button key={item} type="button" size="sm" variant={gift === item ? "selected" : "outline"} aria-pressed={gift === item} onClick={() => put(withGreetingGift(text, board.textLocale, gift === item ? null : item))}>{t(`birthdaysGift_${item}`)}</Button>
                  ))}
                </div>
              </div>
            </div>
            <div className="min-w-0">
              <p className="mb-1.5 text-sm font-medium">{t("birthdaysPreview")}</p>
              {/* WhatsApp's own colours, the same in both themes: this is the client's phone, not our screen. */}
              <div className="overflow-hidden rounded-2xl border border-border bg-[#efeae2] text-[#111b21]">
                <div className="flex items-center gap-2 bg-[#f0f2f5] px-3 py-2">
                  <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[10px] font-bold ${avatarStyle(board.items[0]?.id ?? "sample")}`}>{initials(person)}</span>
                  <span className="truncate text-xs font-semibold">{person}</span>
                </div>
                <div className="px-3 py-4">
                  <div className="ml-auto w-fit max-w-[95%] rounded-lg rounded-tr-none bg-[#d9fdd3] px-2.5 pb-1 pt-1.5 text-[13px] leading-5 shadow-sm">
                    <p data-testid="booking-greeting-preview" className="whitespace-pre-line break-words">{birthdayGreeting(text.trim(), person) || "—"}</p>
                    <p aria-hidden="true" className="flex items-center justify-end gap-1 text-[10px] text-[#667781]">10:00<CheckCheck className="h-3.5 w-3.5 text-[#53bdeb]" /></p>
                  </div>
                </div>
              </div>
            </div>
          </div>
          {failed ? <p role="alert" className="mt-4 text-sm text-destructive">{t("birthdaysFailed")}</p> : null}
        </DialogContent>
        <DialogFooter>
          {board.textIsDefault ? null : <Button type="button" variant="ghost" disabled={busy} onClick={() => void save("")}>{t("birthdaysTextReset")}</Button>}
          <Button type="button" variant="outline" onClick={onClose}>{t("clientsCancel")}</Button>
          <Button type="submit" disabled={busy}>{t("birthdaysTextSave")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
