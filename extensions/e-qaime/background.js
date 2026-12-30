/*
 * LeadDrive e-Qaimə — background.
 *
 * The only part that talks to LeadDrive. It carries invoices the portal page
 * handed it to LeadDrive's /api/finance/e-qaime, with the LeadDrive session the
 * person already has in this Chrome. It never sees the portal's pass: that
 * stays in the portal's tab (etaxes.js).
 */
"use strict"

const PORTAL_HOME = "https://new.e-taxes.gov.az/etaxes/"
const DEFAULT_ORIGIN = "https://app.leaddrivecrm.org"
/** «Refresh from e-Taxes» in LeadDrive asks for a reading; it waits this long for the sign-in. */
const AUTO_SYNC_TTL_MS = 15 * 60 * 1000

/**
 * A company opens LeadDrive at <company>.leaddrivecrm.org or, since 2026-12-30, at <company>.leaddrive.app. The bare
 * leaddrive.app and its www are the website, not the program: a visit there must not become the address invoices go to.
 */
function programHost(host) {
  if (host === "leaddrivecrm.org" || host.endsWith(".leaddrivecrm.org")) return true
  return host.endsWith(".leaddrive.app") && host !== "www.leaddrive.app"
}

function allowedOrigin(origin) {
  try {
    const url = new URL(origin)
    if (url.origin !== origin) return false
    return url.protocol === "https:" && programHost(url.hostname)
  } catch {
    return false
  }
}

async function leaddriveOrigin() {
  const { leaddriveOrigin } = await chrome.storage.local.get("leaddriveOrigin")
  return allowedOrigin(leaddriveOrigin) ? leaddriveOrigin : DEFAULT_ORIGIN
}

/** One request to LeadDrive's e-qaimə API, answered as { ok, status, json, origin }. */
async function leaddrive(path, init = {}) {
  const origin = await leaddriveOrigin()
  try {
    const response = await fetch(origin + "/api/finance/e-qaime" + path, { credentials: "include", cache: "no-store", ...init })
    let json = null
    try { json = await response.json() } catch { /* not JSON: a sign-in page */ }
    return { ok: response.ok && json !== null, status: response.status, json, origin }
  } catch (error) {
    return { ok: false, status: 0, json: null, origin, error: String(error && error.message || error) }
  }
}

function base64ToBytes(base64) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** `what`: "auto-sync" reads the invoices once the person has signed in, "auto-send" writes the drafts LeadDrive asked for. */
async function openPortal(what = "auto-sync") {
  await chrome.storage.local.set({ [what === "auto-send" ? "autoSendUntil" : "autoSyncUntil"]: Date.now() + AUTO_SYNC_TTL_MS })
  const tabs = await chrome.tabs.query({ url: "https://new.e-taxes.gov.az/*" })
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true })
    await chrome.windows.update(tabs[0].windowId, { focused: true })
    chrome.tabs.sendMessage(tabs[0].id, { type: what }).catch(() => {})
  } else {
    await chrome.tabs.create({ url: PORTAL_HOME })
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const fromPortal = sender.tab && sender.url && sender.url.startsWith("https://new.e-taxes.gov.az/")
  const fromLeadDrive = sender.tab && sender.origin && allowedOrigin(sender.origin)

  if (fromLeadDrive && message && message.type === "leaddrive-origin") {
    chrome.storage.local.set({ leaddriveOrigin: sender.origin })
    return false
  }
  if (fromLeadDrive && message && message.type === "open-portal") {
    chrome.storage.local.set({ leaddriveOrigin: sender.origin })
    openPortal().then(() => reply({ ok: true }), (error) => reply({ ok: false, error: String(error) }))
    return true
  }
  if (fromLeadDrive && message && message.type === "open-portal-send") {
    chrome.storage.local.set({ leaddriveOrigin: sender.origin })
    openPortal("auto-send").then(() => reply({ ok: true }), (error) => reply({ ok: false, error: String(error) }))
    return true
  }
  if (fromLeadDrive && message && message.type === "find-code") {
    // The classifier answers only a signed-in person, so an open portal tab is asked.
    chrome.tabs.query({ url: "https://new.e-taxes.gov.az/*" })
      .then((tabs) => (tabs.length ? chrome.tabs.sendMessage(tabs[0].id, { type: "find-code", text: String(message.text || "").slice(0, 60) }) : { ok: false, reason: "closed" }))
      .then((answer) => reply(answer || { ok: false, reason: "closed" }), () => reply({ ok: false, reason: "closed" }))
    return true
  }
  if (!fromPortal || !message) return false

  const json = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  let pending = null
  switch (message.type) {
    case "ld-session": pending = leaddrive("/session"); break
    case "ld-known": pending = leaddrive("/known", json(message.body)); break
    case "ld-import": pending = leaddrive("/import", json(message.body)); break
    case "ld-auto": pending = leaddrive("/auto/reading", json(message.body)); break
    case "keep-tab":
      // Chrome puts tabs nobody looks at to sleep; the one that reads by itself stays awake.
      pending = chrome.tabs.update(sender.tab.id, { autoDiscardable: false }).then(() => ({ ok: true }))
      break
    case "ld-queue": pending = leaddrive("/send/queue"); break
    case "ld-said": pending = leaddrive("/send/queue/" + encodeURIComponent(message.id), json(message.body)); break
    case "ld-pdf":
      pending = leaddrive("/" + encodeURIComponent(message.id) + "/pdf", {
        method: "PUT",
        headers: { "content-type": "application/pdf" },
        body: base64ToBytes(message.base64),
      })
      break
    case "ld-open-tab":
      pending = leaddriveOrigin().then((origin) => chrome.tabs.create({ url: origin + "/finance/e-qaime" + (message.sent ? "?side=outbox" : "") })).then(() => ({ ok: true }))
      break
    case "take-auto-sync":
      pending = chrome.storage.local.get(["autoSyncUntil", "autoSendUntil"]).then(({ autoSyncUntil, autoSendUntil }) => {
        chrome.storage.local.remove(["autoSyncUntil", "autoSendUntil"])
        return { ok: true, json: { autoSync: Number(autoSyncUntil) > Date.now(), autoSend: Number(autoSendUntil) > Date.now() } }
      })
      break
    default:
      return false
  }
  pending.then(reply, (error) => reply({ ok: false, status: 0, json: null, error: String(error) }))
  return true
})

// The toolbar icon: on the portal it opens the panel, elsewhere it opens the portal.
chrome.action.onClicked.addListener(async (tab) => {
  if (tab && tab.url && tab.url.startsWith("https://new.e-taxes.gov.az/")) {
    chrome.tabs.sendMessage(tab.id, { type: "toggle-panel" }).catch(() => {})
  } else {
    await chrome.tabs.create({ url: PORTAL_HOME })
  }
})
