/**
 * An employee's phone inside a «Kadr uçotu» film: LeadDrive Time (built by build.mjs from the application's own code) runs
 * in a frame over the CRM page and talks to the same stand, so what HR presses at the computer really arrives on it.
 *
 *   const phone = await phoneOf(page, h, lang, "rauf")
 *   await phone.push()                 // the notification the server has just sent this person, in its own words
 *   await phone.tapPush()              // opens the screen the notification names
 *   await phone.press("explanations…") // a test id of the application, or any selector
 *   await phone.away()
 *
 * FILM_PHONE=field — the phone of a field agent instead: Route Field, in the films of «Marşrut & Sahə» (field-phone/).
 *
 * The words of a notification and of a WhatsApp message are not written here: the stand keeps what it would have sent
 * (events-surveys-film-net.cjs) and the phone shows that. A scene that waits for one in vain says so in the log.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

const DIR = process.env.TIME_PHONE_DIR, SENT = process.env.FILM_DIR
const PASSWORD = process.env.HELP_VIDEO_PASSWORD
const FIELD = process.env.FILM_PHONE === "field"
/** Which of the two applications this film holds: its company on the stand, and how it says who it is. */
const APP = FIELD
  ? { name: "LeadDrive Route Field", grant: "ROUTE_FIELD", company: "numune-techizat", version: "3.17.0+2200", token: "field-phone-of-the-film" }
  : { name: "LeadDrive Time", grant: "TIME", company: "demo", version: "1.0.0+1072", token: "time-phone-of-the-film" }
/** The people of personnel-film-seed.mjs, by their numbers there; Elvin is of merch-film-seed.mjs. */
const PEOPLE = {
  kamran: ["Kamran Hüseynov", 0], aynur: ["Aynur Məmmədova", 1], nigar: ["Nigar Səfərova", 2], orxan: ["Orxan Quliyev", 3], rauf: ["Rauf Əliyev", 4], gunel: ["Günel Həsənova", 5], tural: ["Tural İsmayılov", 6],
  sevda: ["Sevda Cəfərova", 7], elchin: ["Elçin Babayev", 8], vusal: ["Vüsal Kərimov", 9], zaur: ["Zaur Nəbiyev", 10], ferid: ["Fərid Abbasov", 11], lale: ["Lalə Rzayeva", 12], sebine: ["Səbinə Məlikova", 99], elvin: ["Elvin Quliyev", 101],
}
const NAMES = { ru: { kamran: "Камран Гусейнов", aynur: "Айнур Мамедова", nigar: "Нигяр Сафарова", orxan: "Орхан Гулиев", rauf: "Рауф Алиев", gunel: "Гюнель Гасанова", tural: "Турал Исмаилов", sevda: "Севда Джафарова", elchin: "Эльчин Бабаев", vusal: "Вюсал Керимов", zaur: "Заур Набиев", ferid: "Фарид Аббасов", lale: "Лала Рзаева", sebine: "Сабина Меликова", elvin: "Эльвин Гулиев" } }
const WHOSE = { az: "telefonu", ru: "телефон", en: "phone" }
const NOW = { az: "indi", ru: "сейчас", en: "now" }
const SITE = () => (process.env.HELP_VIDEO_BASE_URL || process.env.SITE || "http://localhost:4551").replace(/\/$/, "")
export const phoneNumber = (person) => `+994500000${200 + PEOPLE[person][1]}`

// ── What the browser of the film is given ───────────────────────────────────────────────────────────────────
/** Serves the application at /__time/ of the site, and lets the pages a person opens from a message stand in the frame. */
export async function servePhone(context) {
  if (!DIR) return
  const type = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", ttf: "font/ttf" }
  await context.route("**/__time/*", (route) => {
    const file = join(DIR, new URL(route.request().url()).pathname.split("/").at(-1))
    return existsSync(file) ? route.fulfill({ body: readFileSync(file), contentType: type[file.split(".").at(-1)] }) : route.fulfill({ status: 404, body: "" })
  })
  await context.route(/\/sign\/[\w.~-]{20,}/, async (route) => {
    if (route.request().resourceType() !== "document" || route.request().frame().parentFrame() === null) return route.fallback()
    const answer = await route.fetch(), headers = answer.headers()
    for (const name of ["x-frame-options", "content-security-policy"]) delete headers[name]
    return route.fulfill({ response: answer, headers })
  })
}

const lines = (name) => { try { return readFileSync(join(SENT, name), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) } catch { return [] } }
const pushes = (person) => lines("push.jsonl").map((one) => one.message).filter((one) => one?.token === `${APP.token}-${person}`)
const messages = (person) => lines("whatsapp.jsonl").filter((one) => String(one.to).replace(/\D/g, "") === phoneNumber(person).slice(1))
/** The link to sign and the code of the last WhatsApp message, as they stood in it. */
export const lastLink = (person) => messages(person).map((one) => JSON.stringify(one.template ?? {})).map((text) => (text.includes("contract_sign_request") ? text.match(/"text":"([\w.~-]{40,})"/)?.[1] : null)).filter(Boolean).at(-1)
export const lastCode = (person) => messages(person).map((one) => JSON.stringify(one.template ?? {}).match(/"text":"(\d{6})"/)?.[1]).filter(Boolean).at(-1)

/** Signed in before the film begins, as everybody who has used Time for months; `null` — a phone taken out of its box. */
const signedIn = new Map()
export async function signIn(page, person, lang) {
  if (signedIn.has(person)) return signedIn.get(person)
  const device = `rf-film-${person.padEnd(12, "0")}-000000000`
  const ask = async (path, token, body) => {
    const answer = await fetch(SITE() + path, { method: "POST", headers: { "content-type": "application/json", "x-field-device-id": device, "x-field-apk-version": APP.version, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    const data = await answer.json().catch(() => ({}))
    if (!answer.ok) throw new Error(`${person}'s phone: ${path} → ${answer.status} ${JSON.stringify(data).slice(0, 200)}`)
    return data.data ?? data
  }
  const { token, agent } = await ask("/api/v1/mtm/mobile/auth", null, { application: APP.grant, phone: phoneNumber(person), password: PASSWORD, organizationSlug: APP.company })
  await ask("/api/v2/mtm/mobile/route-field/device-tokens", token, { token: `${APP.token}-${person}`, platform: "android", deviceId: device, appVersion: APP.version })
  const kept = { "@mtm_server": `${APP.company}.leaddrivecrm.org`, "@mtm_token": token, "@mtm_agent": JSON.stringify(agent), "@mtm_attendance_login_v1": `${Date.now()}-film` }
  signedIn.set(person, kept)
  return kept
}
export const forgetPhones = () => signedIn.clear()

// ── The frame ───────────────────────────────────────────────────────────────────────────────────────────────
const TIME_ICON = `<svg viewBox="0 0 108 108"><rect width="108" height="108" rx="24" fill="#103E36"/><circle cx="54" cy="54" r="32" fill="#E7F2E9"/><path d="M54 34v21l15 9" stroke="#103E36" stroke-width="6" stroke-linecap="round" fill="none"/><circle cx="79" cy="29" r="9" fill="#D7A94B"/></svg>`
const FIELD_ICON = `<svg viewBox="0 0 108 108"><rect width="108" height="108" rx="24" fill="#045343"/><path d="M83 25 24 50l24 9 9 24Z" fill="#fff"/><path d="M83 25 48 59l9 24Z" fill="#F9C878"/></svg>`
const APP_ICON = FIELD ? FIELD_ICON : TIME_ICON
const CHAT_ICON = `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="11" fill="#25D366"/><path d="M24 11a13 13 0 0 0-11.2 19.6L11 37l6.6-1.7A13 13 0 1 0 24 11Z" fill="none" stroke="#fff" stroke-width="3"/><path d="M19.5 18.5c-1.6 1.6-.6 4.6 2 7.3s5.9 3.9 7.5 2.3l-2.3-3-2 .9c-1.3-.6-2.5-1.8-3.1-3.1l.9-2Z" fill="#fff"/></svg>`
const CSS = `
#ld-phone-veil{position:fixed;inset:0;z-index:2147482000;background:linear-gradient(90deg,rgba(9,14,24,.16),rgba(9,14,24,.5) 72%);opacity:0;transition:opacity .45s;pointer-events:none}
#ld-phone,#ld-phone *{box-sizing:border-box}#ld-phone{pointer-events:auto;position:fixed;z-index:2147482001;right:56px;top:50%;width:380px;height:768px;margin-top:-384px;padding:10px;border-radius:46px;background:#0d1117;box-shadow:0 0 0 2px #3a4250,0 40px 90px rgba(5,9,18,.55);transform:translateX(480px);transition:transform .55s cubic-bezier(.2,.8,.25,1);font-family:Inter,Roboto,system-ui,sans-serif}
#ld-phone[data-place=middle]{right:calc(50% - 190px);transform:translateX(calc(50vw + 260px))}
#ld-phone.here,#ld-phone[data-place=middle].here{transform:none}#ld-phone-veil.here{opacity:1}
#ld-phone .screen{position:relative;width:360px;height:748px;border-radius:37px;overflow:hidden;background:#F0F4F1}
#ld-phone .bar{position:absolute;inset:0 0 auto;height:30px;display:flex;align-items:center;justify-content:space-between;padding:0 22px;font-size:13px;font-weight:600;color:#162E28;z-index:4;pointer-events:none}
#ld-phone .bar i{display:inline-block;width:22px;height:11px;border:1.5px solid currentColor;border-radius:3px;margin-left:6px;vertical-align:-1px;background:linear-gradient(90deg,currentColor 72%,transparent 72%) content-box;padding:1.5px}
#ld-phone iframe{position:absolute;left:0;top:30px;width:360px;height:718px;border:0;background:#F0F4F1}
#ld-phone .home{position:absolute;inset:0;z-index:3;background:radial-gradient(120% 80% at 20% 0,#3f7f6d,#123c39 55%,#0c2530);color:#fff;display:flex;flex-direction:column;align-items:center;transition:opacity .35s}
#ld-phone .home[hidden]{display:flex;opacity:0;pointer-events:none}
#ld-phone .home b{margin-top:150px;font-size:76px;font-weight:300;letter-spacing:-2px;line-height:1}#ld-phone .home small{font-size:16px;opacity:.9;margin-top:8px}
#ld-phone .apps{margin-top:auto;margin-bottom:44px;display:flex;gap:34px}#ld-phone .apps div{width:62px;text-align:center;font-size:11.5px}#ld-phone .apps svg{width:56px;height:56px;display:block;margin:0 auto 6px;border-radius:15px}
#ld-phone .note{position:absolute;left:10px;right:10px;top:38px;z-index:5;padding:13px 15px;border-radius:22px;background:#fff;color:#1b2430;box-shadow:0 14px 34px rgba(6,12,22,.32);transform:translateY(-190px);transition:transform .45s cubic-bezier(.2,.9,.3,1.1);display:grid;grid-template-columns:36px 1fr;gap:3px 11px;cursor:pointer}
#ld-phone .note.here{transform:none}#ld-phone .note svg{width:36px;height:36px;grid-row:1/4}#ld-phone .note em{font-style:normal;font-size:11.5px;color:#64707e}#ld-phone .note strong{font-size:14.5px;line-height:1.3}#ld-phone .note span{font-size:13.5px;line-height:1.38;color:#3b4654;white-space:pre-line}
#ld-phone-whose{position:fixed;z-index:2147482001;right:452px;top:50%;margin-top:-352px;padding:11px 18px;border-radius:16px;background:#0d1117;color:#fff;font:600 16px/1.25 Inter,Roboto,system-ui,sans-serif;opacity:0;transition:opacity .4s .2s;box-shadow:0 14px 34px rgba(6,12,22,.35)}
#ld-phone-whose small{display:block;font-weight:500;font-size:12.5px;opacity:.72}#ld-phone-whose.here{opacity:1}
#ld-phone-whose[data-place=middle]{right:calc(50% + 214px)}
#ld-pilot-cursor.finger{transition:transform .34s cubic-bezier(.3,.7,.3,1);width:38px;height:38px;border-radius:50%;background:rgba(23,103,79,.34);border:3px solid rgba(255,255,255,.95);margin:-19px 0 0 -19px;filter:drop-shadow(0 4px 9px rgba(0,0,0,.4))}#ld-pilot-cursor.finger:before,#ld-pilot-cursor.finger:after{display:none}
`

/**
 * `place`: "right" — beside the CRM page, which stays in sight; "middle" — the phone alone is what the scene is about.
 * `fresh`: a phone nobody has signed in on yet.
 */
export async function phoneOf(page, h, lang, person, { place = "right", fresh = false, home = false } = {}) {
  const [name] = PEOPLE[person], shown = NAMES[lang]?.[person] ?? name
  const kept = fresh ? {} : await signIn(page, person, lang), seen = { push: pushes(person).length }
  await page.evaluate(({ css, person, lang, kept, shown, whose, place, home, timeIcon, chatIcon, fresh, appName, company }) => {
    for (const id of ["ld-phone", "ld-phone-veil", "ld-phone-whose", "ld-phone-css"]) document.getElementById(id)?.remove()
    const prefix = `time-phone:${person}:`
    if (fresh) for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key)
    if (!localStorage.getItem(`${prefix}@mtm_token`)) for (const [key, value] of Object.entries(kept)) localStorage.setItem(prefix + key, value)
    const add = (tag, id, html = "") => { const el = document.createElement(tag); el.id = id; el.innerHTML = html; document.body.appendChild(el); return el }
    add("style", "ld-phone-css").textContent = css
    add("div", "ld-phone-veil")
    const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date()), day = lang === "az" ? `${new Date().getDate()} ${"yanvar fevral mart aprel may iyun iyul avqust sentyabr oktyabr noyabr dekabr".split(" ")[new Date().getMonth()]}, ${["bazar", "bazar ertəsi", "çərşənbə axşamı", "çərşənbə", "cümə axşamı", "cümə", "şənbə"][new Date().getDay()]}` : new Intl.DateTimeFormat(lang === "ru" ? "ru-RU" : "en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date())
    const tag = add("div", "ld-phone-whose", `${shown}<small>${whose}</small>`), el = add("div", "ld-phone", `<div class="screen"><div class="bar"><span>${clock}</span><span>4G<i></i></span></div><iframe name="ld-phone" src="/__time/phone.html?person=${person}&lang=${lang}&company=${company}"></iframe><div class="home" ${home ? "" : "hidden"}><b>${clock}</b><small>${day}</small><div class="apps"><div data-app="time">${timeIcon}${appName}</div><div data-app="chat">${chatIcon}WhatsApp</div></div></div><div class="note"></div></div>`)
    tag.dataset.place = place; el.dataset.place = place
    if (home) el.querySelector(".bar").style.color = "#fff"
  }, { css: CSS, person, lang, kept, shown, whose: WHOSE[lang], place, home, timeIcon: APP_ICON, chatIcon: CHAT_ICON, fresh, appName: APP.name, company: APP.company })
  const frame = page.frameLocator("#ld-phone iframe"), inside = (what) => frame.locator(/^[\w-]+$/.test(what) ? `[data-testid="${what}"]` : what).first()
  await frame.locator("[data-testid]").first().waitFor({ state: "visible", timeout: 15000 }).catch(() => console.log(`    ! ${person}'s phone stayed empty`))
  const everywhere = (on) => page.evaluate((on) => { for (const id of ["ld-phone", "ld-phone-veil", "ld-phone-whose"]) document.getElementById(id)?.classList.toggle("here", on); document.getElementById("ld-pilot-cursor")?.classList.toggle("finger", on) }, on)
  const homeScreen = (on) => page.evaluate((on) => { document.querySelector("#ld-phone .home").hidden = !on; document.querySelector("#ld-phone .bar").style.color = on ? "#fff" : "" }, on)
  const touch = async (at) => {
    const box = await at.boundingBox({ timeout: 2000 }).catch(() => null)
    if (!box) return false
    const x = box.x + box.width / 2, y = box.y + Math.min(box.height / 2, 40)
    // The page never hears of a mouse inside the frame, and the finger stood at the phone's edge: it is told where.
    await page.evaluate(([clientX, clientY]) => window.dispatchEvent(new MouseEvent("mousemove", { clientX, clientY })), [x, y])
    await page.mouse.move(x, y, { steps: 14 })
    await page.waitForTimeout(220)
    return true
  }
  // A browser scrolls sideways what a phone never does: a clipped card slid out of its frame after a press on its field.
  const upright = (at) => at.evaluate((el) => { for (let box = el.parentElement; box; box = box.parentElement) if (box.scrollLeft && getComputedStyle(box).overflowX === "hidden") box.scrollLeft = 0 }, null, { timeout: 2000 }).catch(() => {})
  const missing = (what) => { console.log(`    ! not on ${person}'s phone: ${what}`); return false }
  const phone = {
    inside, frame,
    async come() { await everywhere(true); await page.waitForTimeout(650); return phone },
    async away() { await everywhere(false); await page.waitForTimeout(500) },
    waitFor: (what, timeout = 9000) => inside(what).waitFor({ state: "visible", timeout }).then(() => true).catch(() => { console.log(`    ! waited for in vain on ${person}'s phone: ${what}`); return false }),
    gone: (what, timeout = 12000) => inside(what).waitFor({ state: "hidden", timeout }).catch(() => console.log(`    ! still on ${person}'s phone: ${what}`)),
    // A thing that is not there costs the scene three seconds, not the browser's thirty.
    async see(what) { const at = inside(what); await at.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }), null, { timeout: 3000 }).catch(() => {}); await page.waitForTimeout(450); return (await touch(at)) || missing(what) },
    async press(what, { timeout = 9000 } = {}) {
      const at = inside(what)
      if (!(await at.waitFor({ state: "visible", timeout }).then(() => true).catch(() => false))) return missing(what)
      await at.evaluate((el) => el.scrollIntoView({ block: "nearest", inline: "nearest" }), null, { timeout: 2000 }).catch(() => {}); await upright(at)
      await touch(at); await at.click({ timeout: 5000 }).catch((e) => console.log(`    ! ${person}'s phone did not take a press on ${what}: ${e.message.split("\n").slice(0, process.env.PHONE_WHY ? 14 : 1).join(" / ")}`))
      await page.waitForTimeout(420); return true
    },
    async type(what, text, delay = 42) {
      const at = inside(what)
      if (!(await at.waitFor({ state: "visible", timeout: 9000 }).then(() => true).catch(() => false))) return missing(what)
      await touch(at); await at.click({ timeout: 3000 }).catch(() => {}); await upright(at); await at.fill("", { timeout: 3000 }).catch(() => {}); await at.pressSequentially(text, { delay }).catch(() => {}); return true
    },
    /** A notification over whatever is on the phone. */
    async note({ app = "time", title, body }) {
      await page.evaluate(({ icon, from, now, title, body }) => { const el = document.querySelector("#ld-phone .note"); el.innerHTML = `${icon}<em></em><strong></strong><span></span>`; el.children[1].textContent = `${from} · ${now}`; el.children[2].textContent = title; el.children[3].textContent = body; el.classList.add("here") }, { icon: app === "time" ? APP_ICON : CHAT_ICON, from: app === "time" ? APP.name : "WhatsApp", now: NOW[lang], title, body })
      await page.waitForTimeout(650)
    },
    async noteAway() { await page.evaluate(() => document.querySelector("#ld-phone .note")?.classList.remove("here")); await page.waitForTimeout(300) },
    /** The next notification the server sent this person since the phone was taken up (or since the last one shown). */
    async push({ timeout = 9000 } = {}) {
      const until = Date.now() + timeout
      while (Date.now() < until) {
        const fresh = pushes(person)
        if (fresh.length > seen.push) { const one = fresh[seen.push]; seen.push += 1; phone.pushed = one; await phone.note({ title: one.notification?.title ?? one.data?.title ?? "", body: one.notification?.body ?? one.data?.body ?? "" }); return true }
        await page.waitForTimeout(250)
      }
      console.log(`    ! no notification came to ${person}'s phone`); return false
    },
    async tapPush() {
      const note = page.locator("#ld-phone .note"); await touch(note); await page.waitForTimeout(200)
      const data = phone.pushed?.data ?? {}, target = data.target ? `${data.target}${data.section ? `/${data.section}` : ""}` : null
      await phone.noteAway(); await homeScreen(false)
      // A tap brings the application to the front, and it reads what has changed.
      if (target) await page.frame("ld-phone").evaluate((to) => { window.film.tap(to); document.dispatchEvent(new Event("visibilitychange")) }, target)
      await page.waitForTimeout(700)
    },
    async home(on = true) { await homeScreen(on); await page.waitForTimeout(400) },
    async open() { await touch(page.locator("#ld-phone [data-app=time]")); await page.waitForTimeout(250); await homeScreen(false); await page.waitForTimeout(500) },
    /** A page a message leads to — the paper to sign — stands where the application was. */
    async browse(path) { await page.evaluate((path) => { document.querySelector("#ld-phone iframe").src = path }, path); await phone.noteAway(); await homeScreen(false); await page.waitForTimeout(900) },
    /** What the next photo will be of: a drawn picture beside the native.jsx of this phone. */
    photo: (name) => page.frame("ld-phone").evaluate((picture) => { window.film.photo = picture }, `data:image/jpeg;base64,${readFileSync(new URL(`${FIELD ? "../field-phone" : "."}/${name}.jpg`, import.meta.url)).toString("base64")}`),
    /** What the camera is held to: a picture with the code in it. */
    camera: (picture) => page.frame("ld-phone").evaluate((picture) => { window.film.qr = picture }, picture),
    // The day screen reads its queue again once a minute, or when the application comes to the front: a film has no minute to wait.
    async network(on) { await page.frame("ld-phone").evaluate((on) => { clearInterval(window.film.again); window.film.connect(on); let n = 0; if (on) window.film.again = setInterval(() => { window.film.connect(true); document.dispatchEvent(new Event("visibilitychange")); if (++n > 5) clearInterval(window.film.again) }, 1500) }, on); await page.evaluate((on) => { const at = document.querySelector("#ld-phone .bar span:last-child"); at.firstChild.textContent = on ? "4G" : "✕" }, on); await page.waitForTimeout(300) },
  }
  return phone
}
