/*
 * LeadDrive e-Qaimə — on LeadDrive's own pages.
 *
 * Marks the page so Finance → «E-qaimə» knows the extension is here, tells the
 * background which LeadDrive address this person works at, and passes on what the
 * page asks: «Refresh from e-Taxes», «Portala yüklə» and the search of a tax code.
 */
"use strict"

document.documentElement.setAttribute("data-leaddrive-eqaime", chrome.runtime.getManifest().version)
chrome.runtime.sendMessage({ type: "leaddrive-origin" }).catch(() => {})

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return
  const data = event.data
  if (!data || data.source !== "leaddrive-crm") return
  if (data.type === "eqaime-open-portal") chrome.runtime.sendMessage({ type: "open-portal" }).catch(() => {})
  if (data.type === "eqaime-send") chrome.runtime.sendMessage({ type: "open-portal-send" }).catch(() => {})
  if (data.type === "eqaime-find-code") {
    const answer = (found) => window.postMessage({ source: "leaddrive-extension", type: "eqaime-codes", id: data.id, answer: found }, window.location.origin)
    chrome.runtime.sendMessage({ type: "find-code", text: data.text }).then(answer, () => answer({ ok: false, reason: "closed" }))
  }
})
