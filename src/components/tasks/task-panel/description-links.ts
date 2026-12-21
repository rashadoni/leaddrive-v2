/**
 * The addresses in a task's description shown as links while the text stays editable (client of
 * Zeytun via the owner, 2026-12-15: «при открытии не бывают гиперссылкой»).
 *
 * They are decorations, not marks: the stored description keeps exactly the tags the server
 * allows (rich-description.ts has no `<a>`), so nothing about saving changes, and a description
 * written before this day shows its links too. A click on one opens it in a new tab — the
 * panel's click handler does that (TaskDescriptionEditor), because a link inside an editable
 * field is not followed by the browser.
 */
import { Extension } from "@tiptap/core"
import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { findTextLinks, TEXT_LINK_CLASSES } from "@/lib/text-links"

/** The attribute a decorated link carries, so a click on it can be told from a click on the text. */
export const DESCRIPTION_LINK_ATTRIBUTE = "data-task-link"

const KEY = new PluginKey<DecorationSet>("taskDescriptionLinks")

function decorate(doc: ProseMirrorNode): DecorationSet {
  const found: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    // One character per position inside a text block: a line break is one position and one «\n».
    const text = node.textBetween(0, node.content.size, "\n", "\n")
    for (const link of findTextLinks(text)) {
      found.push(Decoration.inline(pos + 1 + link.start, pos + 1 + link.end, {
        nodeName: "a",
        href: link.href,
        class: TEXT_LINK_CLASSES,
        [DESCRIPTION_LINK_ATTRIBUTE]: "",
        "data-testid": "text-link",
      }))
    }
    return false
  })
  return DecorationSet.create(doc, found)
}

export const DescriptionLinks = Extension.create({
  name: "taskDescriptionLinks",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: KEY,
        state: {
          init: (_, state) => decorate(state.doc),
          apply: (tr, set) => (tr.docChanged ? decorate(tr.doc) : set),
        },
        props: { decorations: (state) => KEY.getState(state) },
      }),
    ]
  },
})

/** The address a click landed on, if it landed on a link of the description. */
export function clickedDescriptionLink(target: EventTarget | null): string | null {
  const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null
  const link = element?.closest(`a[${DESCRIPTION_LINK_ATTRIBUTE}]`)
  return link?.getAttribute("href") ?? null
}
