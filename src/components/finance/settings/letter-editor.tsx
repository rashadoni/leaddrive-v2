"use client"

/**
 * The company's letter as it is written: plain text with solid chips where the CRM puts the customer's own sum, day and
 * number. The text is kept with `{{sum}}` in it (src/lib/invoices/letter.ts); a person never sees the braces, so they
 * cannot break one.
 */
import { useEffect, useRef } from "react"
import { EditorContent, mergeAttributes, Node, useEditor, type Editor, type JSONContent } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { LETTER_FIELDS, type LetterField, type LetterValues } from "@/lib/invoices/letter"

const NODE = "letterField"
const PIECE = new RegExp(`\\{\\{\\s*(${LETTER_FIELDS.join("|")})\\s*\\}\\}`)
const CHIP = "mx-px inline-block select-none whitespace-nowrap rounded-[7px] bg-[#ffe3cf] px-2 text-[0.94em] font-semibold leading-normal text-[#7a2c03]"

const chipNode = (valueOf: (field: LetterField) => string) => Node.create({
  name: NODE, group: "inline", inline: true, atom: true, selectable: true,
  addAttributes: () => ({
    field: { default: "sum", parseHTML: (element: HTMLElement) => element.getAttribute("data-letter-field"), renderHTML: (attributes: { field: string }) => ({ "data-letter-field": attributes.field }) },
    // What it was drawn with: ProseMirror keeps the DOM of a node that did not change, so a new value redraws it by this.
    drawn: { default: "", rendered: false },
  }),
  parseHTML: () => [{ tag: "span[data-letter-field]" }],
  renderHTML: ({ node, HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes, { class: CHIP, contenteditable: "false" }), valueOf(node.attrs.field as LetterField)],
  renderText: ({ node }) => `{{${node.attrs.field as string}}}`,
})

/** A paragraph per line, a chip per place. */
export function toDoc(text: string): JSONContent {
  return {
    type: "doc",
    content: text.split("\n").map((line) => {
      // split() with a group keeps what it split by: text, field, text, field…
      const content = line.split(PIECE).flatMap((part, index): JSONContent[] => (index % 2 === 1 ? [{ type: NODE, attrs: { field: part } }] : part ? [{ type: "text", text: part }] : []))
      return content.length > 0 ? { type: "paragraph", content } : { type: "paragraph" }
    }),
  }
}

export const fromDoc = (doc: JSONContent): string =>
  (doc.content ?? []).map((block) => (block.content ?? []).map((node) => (node.type === NODE ? `{{${String(node.attrs?.field)}}}` : node.text ?? "")).join("")).join("\n")

export function LetterEditor({ text, values, label, readOnly, onChange, onEditor }: { text: string; values: LetterValues; label: string; readOnly?: boolean; onChange: (text: string) => void; onEditor: (editor: Editor | null) => void }) {
  const shown = useRef(values)
  const change = useRef(onChange)
  useEffect(() => { change.current = onChange })
  const editor = useEditor({
    immediatelyRender: false,
    editable: !readOnly,
    extensions: [
      // Plain text only: what a letter of an invoice needs is words.
      StarterKit.configure({
        blockquote: false, bold: false, bulletList: false, code: false, codeBlock: false, dropcursor: false, hardBreak: false, heading: false, horizontalRule: false,
        italic: false, listItem: false, listKeymap: false, link: false, orderedList: false, strike: false, underline: false, trailingNode: false,
      }),
      // eslint-disable-next-line react-hooks/refs
      chipNode((field) => shown.current[field]),
    ],
    content: toDoc(text),
    editorProps: { attributes: { class: "min-h-24 outline-none [&_p]:min-h-[1.6em]", role: "textbox", "aria-multiline": "true", "aria-label": label, "data-testid": "letter-text" } },
    onUpdate: ({ editor: now }) => change.current(fromDoc(now.getJSON())),
  })
  useEffect(() => { onEditor(editor); return () => onEditor(null) }, [editor, onEditor])
  useEffect(() => {
    if (editor && fromDoc(editor.getJSON()) !== text) editor.commands.setContent(toDoc(text), { emitUpdate: false })
  }, [editor, text])
  // Another language, another company's name: the chips are drawn again.
  const key = LETTER_FIELDS.map((field) => values[field]).join("|")
  useEffect(() => {
    shown.current = values
    if (!editor) return
    const { tr, doc } = editor.state
    doc.descendants((node, at) => { if (node.type.name === NODE && node.attrs.drawn !== key) tr.setNodeMarkup(at, undefined, { ...node.attrs, drawn: key }) })
    if (tr.docChanged) editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta("preventUpdate", true))
  })
  return <EditorContent editor={editor} />
}

export const insertField = (editor: Editor | null, field: LetterField) => {
  // A press outside the text puts the chip at its end; a cursor in the text — where it stands.
  editor?.chain().focus(editor.isFocused || editor.state.selection.from > 1 ? undefined : "end").insertContent([{ type: NODE, attrs: { field } }, { type: "text", text: " " }]).run()
}
