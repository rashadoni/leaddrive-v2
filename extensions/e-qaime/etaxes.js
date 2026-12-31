/*
 * LeadDrive e-Qaimə — on the tax portal's pages.
 *
 * Reads the signed-in company's electronic invoices the way the portal's own
 * screens do, with the pass the portal keeps in this tab, and hands them to the
 * background, which brings them to LeadDrive. The pass never leaves this tab.
 *
 * What is written: drafts of outgoing invoices a person asked for in LeadDrive. A
 * draft goes nowhere until it is signed; the request for the signature leaves only
 * at the press of «Sign», and the PIN is typed in the person's own phone.
 *
 * What is read: incoming and outgoing invoices of the chosen period, each
 * invoice's card (lines, VAT bases) and its PDF. LeadDrive is asked first which
 * invoices it already has, so a second reading opens only the new ones and the
 * ones whose status changed.
 *
 * «Reads by itself»: where the company switched it on in LeadDrive, this tab asks
 * LeadDrive every few minutes whether it is time, and until the end of its hours
 * renews the pass the way the portal's own page does. Nothing is approved, refused
 * or signed by it. «Not today» stops it in this browser.
 */
(function () {
  "use strict"
  if (window.__leaddriveEqaime) return
  window.__leaddriveEqaime = true

  const C = window.LeadDriveEqaimeCore
  const RENEW_BEFORE_MS = 2 * 60 * 1000
  const PAUSE_MS = 150
  const IMPORT_BATCH = 25
  const KNOWN_BATCH = 200

  // ─── Words ────────────────────────────────────────────────────────────────
  const RU = {
    button: "LeadDrive · e-qaimə",
    title: "LeadDrive · e-qaimə",
    portalCompany: "e-Taxes: «{name}», VÖEN {voen}",
    signInPortal: "Войдите в e-Taxes как компания — тогда можно загрузить накладные.",
    leaddrive: "LeadDrive: {org} · {user}",
    signInLeadDrive: "Войдите в LeadDrive в этом Chrome — накладные попадут туда.",
    openLeadDrive: "Открыть LeadDrive",
    noRights: "В LeadDrive у вас нет права добавлять данные в «Финансы». Попросите администратора.",
    period: "Период",
    from: "с",
    to: "по",
    inbox: "Входящие",
    outbox: "Исходящие",
    start: "Загрузить в LeadDrive",
    stop: "Остановить",
    keepOpen: "Не закрывайте эту вкладку, пока идёт загрузка.",
    listing: "{dir}: ищу накладные за {month}…",
    reading: "{dir}: открываю накладные {done} из {total}",
    pdfs: "{dir}: PDF {done} из {total}",
    done: "Готово: найдено {found}, новых или изменённых {opened}, PDF {pdfs}.",
    doneErrors: "С ошибками: {count}. Нажмите «Загрузить» ещё раз — уже загруженное повторно не откроется.",
    stopped: "Остановлено. Уже загруженное сохранено в LeadDrive.",
    openInLeadDrive: "Открыть в LeadDrive",
    expired: "Сессия e-Taxes закончилась. Войдите заново и нажмите «Загрузить».",
    portalError: "e-Taxes не ответил ({detail}). Попробуйте ещё раз позже.",
    leaddriveError: "LeadDrive не принял данные ({detail}).",
    badPeriod: "Проверьте даты: с 01.01.2020 и не позже сегодняшнего дня.",
    sendTitle: "К отправке: {count}",
    sendWho: "Эти накладные — от «{name}», VÖEN {voen}. Сейчас открыт кабинет другой компании, ничего не загружено. Смените компанию и нажмите ещё раз.",
    sendLoad: "Загрузить черновики",
    sendLoading: "Пишу черновик {done} из {total}…",
    sendLoaded: "Черновики на портале: {count}. Осталась ваша подпись.",
    sendRefused: "Портал не принял: {count}. Причина показана в LeadDrive.",
    sendSign: "Подписать ({count})",
    sendCode: "Код проверки: {code}. Если такой же в телефоне, введите там PIN2.",
    sendSigned: "Подписано и отправлено: {count}.",
    sendSignedPart: "Подписано {done} из {total}. Остальные портал ещё не показал: нажмите «Подписать» ещё раз.",
    sendNoSign: "Подпись не дождались. Черновики на портале, нажмите «Подписать» ещё раз.",
    sendOther: "Вы вошли не через ASAN İmza. Откройте на портале черновики («Qaralamalar») и подпишите там, потом нажмите «Загрузить в LeadDrive».",
    sendStuck: "Остановилось: {detail}. Нажмите ещё раз, повтор ничего не удвоит.",
    close: "Закрыть",
    autoOn: "Накладные читаются сами до {until}:00. Не закрывайте эту вкладку, работать можно в другой.",
    autoLast: "Последний раз в {time}, новых: {fresh}.",
    autoStop: "Сегодня не читать",
    autoPaused: "Сегодня само не читает.",
    autoAgain: "Читать снова",
    pillAuto: "LeadDrive читает сам",
  }
  const AZ = {
    button: "LeadDrive · e-qaimə",
    title: "LeadDrive · e-qaimə",
    portalCompany: "e-Taxes: «{name}», VÖEN {voen}",
    signInPortal: "e-Taxes-ə şirkət kimi daxil olun — sonra qaimələri yükləmək olar.",
    leaddrive: "LeadDrive: {org} · {user}",
    signInLeadDrive: "Bu Chrome-da LeadDrive-a daxil olun — qaimələr ora düşəcək.",
    openLeadDrive: "LeadDrive-ı aç",
    noRights: "LeadDrive-da «Maliyyə»yə məlumat əlavə etmək hüququnuz yoxdur. Administratora müraciət edin.",
    period: "Dövr",
    from: "başlanğıc",
    to: "son",
    inbox: "Gələnlər",
    outbox: "Göndərilənlər",
    start: "LeadDrive-a yüklə",
    stop: "Dayandır",
    keepOpen: "Yükləmə gedərkən bu səhifəni bağlamayın.",
    listing: "{dir}: {month} üzrə qaimələr axtarılır…",
    reading: "{dir}: qaimələr açılır, {done} / {total}",
    pdfs: "{dir}: PDF {done} / {total}",
    done: "Hazırdır: tapıldı {found}, yeni və ya dəyişmiş {opened}, PDF {pdfs}.",
    doneErrors: "Xəta ilə: {count}. «Yüklə»ni yenidən basın — artıq yüklənənlər təkrar açılmayacaq.",
    stopped: "Dayandırıldı. Yüklənənlər LeadDrive-da saxlanıb.",
    openInLeadDrive: "LeadDrive-da aç",
    expired: "e-Taxes sessiyası bitib. Yenidən daxil olun və «Yüklə»ni basın.",
    portalError: "e-Taxes cavab vermədi ({detail}). Bir az sonra yenidən cəhd edin.",
    leaddriveError: "LeadDrive məlumatı qəbul etmədi ({detail}).",
    badPeriod: "Tarixləri yoxlayın: 01.01.2020-dən və bu gündən gec olmayaraq.",
    sendTitle: "Göndəriləcək: {count}",
    sendWho: "Bu qaimələr «{name}» şirkətinindir, VÖEN {voen}. İndi başqa şirkətin kabineti açıqdır, heç nə yüklənmədi. Şirkəti dəyişib yenidən basın.",
    sendLoad: "Qaralamaları yüklə",
    sendLoading: "Qaralama yazılır: {done} / {total}…",
    sendLoaded: "Portalda {count} qaralama var. İmzanız qalıb.",
    sendRefused: "Portal qəbul etmədi: {count}. Səbəbi LeadDrive-da yazılıb.",
    sendSign: "İmzala ({count})",
    sendCode: "Yoxlama kodu: {code}. Telefonda da eynidirsə, PIN2-ni orada yazın.",
    sendSigned: "İmzalandı və göndərildi: {count}.",
    sendSignedPart: "{total} qaimədən {done} imzalanıb. Qalanını portal hələ göstərmir: «İmzala»nı yenidən basın.",
    sendNoSign: "İmza gəlmədi. Qaralamalar portaldadır, «İmzala»nı yenidən basın.",
    sendOther: "ASAN İmza ilə daxil olmamısınız. Portalda «Qaralamalar»ı açıb orada imzalayın, sonra «LeadDrive-a yüklə»ni basın.",
    sendStuck: "Dayandı: {detail}. Yenidən basın, təkrar heç nəyi ikiqat etmir.",
    close: "Bağla",
    autoOn: "Qaimələr özü oxunur, saat {until}:00-dək. Bu tabı bağlamayın, başqa tabda işləyə bilərsiniz.",
    autoLast: "Axırıncı dəfə {time}, yeni qaimə: {fresh}.",
    autoStop: "Bu gün oxuma",
    autoPaused: "Bu gün özü oxumur.",
    autoAgain: "Yenə oxusun",
    pillAuto: "LeadDrive özü oxuyur",
  }
  const W = /^ru\b/i.test(navigator.language || "") ? RU : AZ
  const say = (key, vars) => String(W[key] || key).replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] != null ? String(vars[k]) : ""))

  // ─── The portal ───────────────────────────────────────────────────────────
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  function readToken() {
    try { return localStorage.getItem(C.TOKEN_KEY) || "" } catch { return "" }
  }
  function claims() {
    const token = readToken()
    if (!token) return null
    try { return C.tokenClaims(token) } catch { return null }
  }
  const bearer = (token) => (/^Bearer\s/i.test(token) ? token : "Bearer " + token)

  class SessionExpired extends Error {}

  let renewing = null
  /** The pass lives about ten minutes; a long reading renews it the way the portal does. */
  const alone = (work) => (navigator.locks ? navigator.locks.request("leaddrive-eqaime-renew", work) : work())
  function renew() {
    const before = readToken()
    renewing = renewing || alone(async () => {
      const old = readToken()
      if (!old) throw new SessionExpired()
      // Another tab of the portal may have renewed it while this one waited.
      if (old !== before) return
      const response = await fetch(C.RENEW_URL, { method: "POST", headers: { "x-authorization": bearer(old) }, credentials: "include" })
      const fresh = response.ok && response.headers.get("x-authorization")
      if (!fresh) throw new SessionExpired()
      const value = fresh.replace(/^Bearer\s+/i, "")
      localStorage.setItem(C.TOKEN_KEY, /^Bearer\s/i.test(old) ? "Bearer " + value : value)
    }).finally(() => { renewing = null })
    return renewing
  }

  async function portal(url, init) {
    const c = claims()
    if (!c) throw new SessionExpired()
    if (c.exp && c.exp * 1000 - Date.now() < RENEW_BEFORE_MS) await renew()
    const send = () => {
      const headers = new Headers((init && init.headers) || {})
      headers.set("x-authorization", bearer(readToken()))
      if (init && init.body) headers.set("content-type", "application/json")
      return fetch(url, Object.assign({}, init, { headers, credentials: "include" }))
    }
    let response = await send()
    if (response.status === 401) {
      await renew()
      response = await send()
    }
    if (response.status === 401) throw new SessionExpired()
    return response
  }

  async function portalJson(url, init) {
    const response = await portal(url, init)
    if (!response.ok) throw new Error(say("portalError", { detail: "HTTP " + response.status }))
    return response.json()
  }

  /** Every invoice listed for one direction and one chunk; a chunk over the limit is read by days. */
  async function listChunk(direction, chunk, seen, onProgress) {
    const url = C.API + "/invoice/" + (direction === "outbox" ? "find.outbox" : "find.inbox")
    const out = []
    for (let offset = 0; ; ) {
      if (stopRequested) return out
      const answer = await portalJson(url, { method: "POST", body: JSON.stringify(C.searchBody(direction, chunk, offset)) })
      const page = C.listOf(answer)
      const total = C.totalOf(answer)
      if (offset === 0 && total !== null && total > C.OFFSET_LIMIT && chunk.from !== chunk.to) {
        const all = []
        for (const day of C.dayChunks(chunk.from, chunk.to)) all.push(...await listChunk(direction, day, seen, onProgress))
        return out.concat(all)
      }
      let fresh = 0
      for (const item of page) {
        if (item && item.id != null && !seen.has(String(item.id))) {
          seen.add(String(item.id))
          out.push(item)
          fresh++
        }
      }
      onProgress()
      offset += page.length
      // Stop at the end, and when the portal answers the same page again.
      if (!page.length || fresh === 0 || page.length < C.PAGE_SIZE) break
      if ((total !== null && offset >= total) || answer.hasMore === false || offset >= C.OFFSET_LIMIT) break
      await sleep(PAUSE_MS)
    }
    return out
  }

  async function pdfBase64(item) {
    const url = C.API + "/invoiceV2/" + encodeURIComponent(item.id) + "/pdf?sourceSystem=" + encodeURIComponent(item.sourceSystem || "avis")
    const response = await portal(url, { method: "GET" })
    if (!response.ok) throw new Error("PDF HTTP " + response.status)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length < 5) throw new Error("PDF empty")
    return C.bytesToBase64(bytes)
  }

  // ─── LeadDrive, through the background ────────────────────────────────────
  async function ld(message) {
    const answer = await chrome.runtime.sendMessage(message)
    if (!answer || !answer.ok) {
      const error = new Error(say("leaddriveError", { detail: answer && answer.status ? "HTTP " + answer.status : (answer && answer.error) || "?" }))
      error.status = answer && answer.status
      throw error
    }
    return answer.json
  }

  // ─── The reading ──────────────────────────────────────────────────────────
  let running = false
  let stopRequested = false

  async function run(period, directions) {
    const own = C.ownCompany(claims())
    if (!own) throw new SessionExpired()
    let found = 0
    let opened = 0
    let pdfs = 0
    let errors = 0

    for (const direction of directions) {
      const dirName = say(direction)
      const seen = new Set()
      const listed = []
      for (const chunk of C.monthChunks(period.from, period.to)) {
        if (stopRequested) break
        status(say("listing", { dir: dirName, month: chunk.from.slice(0, 7) }))
        listed.push(...await listChunk(direction, chunk, seen, () => {}))
      }
      found += listed.length

      for (let i = 0; i < listed.length && !stopRequested; i += KNOWN_BATCH) {
        const slice = listed.slice(i, i + KNOWN_BATCH)
        const known = (await ld({
          type: "ld-known",
          body: { ownVoen: own.voen, keys: slice.map((item) => ({ portalId: String(item.id), priorSystem: false, direction })) },
        })).data
        const todo = C.plan(slice, known)
        const pdfQueue = todo.pdfOnly.slice()

        // Open the new and the changed, and bring them in a batch at a time.
        for (let j = 0; j < todo.open.length && !stopRequested; j += IMPORT_BATCH) {
          const batch = []
          for (const item of todo.open.slice(j, j + IMPORT_BATCH)) {
            if (stopRequested) break
            status(say("reading", { dir: dirName, done: i + j + batch.length + 1, total: listed.length }))
            try {
              const detail = await portalJson(C.API + "/invoice/" + encodeURIComponent(item.id) + "?sourceSystem=" + encodeURIComponent(item.sourceSystem || "avis"))
              batch.push({ item, invoice: C.importInvoice(item, detail, direction) })
            } catch (error) {
              if (error instanceof SessionExpired) throw error
              errors++
            }
            await sleep(PAUSE_MS)
          }
          const valid = batch.filter((b) => b.invoice.issuedAt && b.invoice.serialNumber)
          errors += batch.length - valid.length
          if (!valid.length) continue
          const saved = (await ld({ type: "ld-import", body: { own, invoices: valid.map((b) => b.invoice) } })).data
          opened += saved.length
          for (const row of saved) {
            if (row.hasPdf) continue
            const match = valid.find((b) => String(b.item.id) === row.portalId)
            if (match) pdfQueue.push({ item: match.item, id: row.id })
          }
        }

        for (let k = 0; k < pdfQueue.length && !stopRequested; k++) {
          status(say("pdfs", { dir: dirName, done: k + 1, total: pdfQueue.length }))
          try {
            await ld({ type: "ld-pdf", id: pdfQueue[k].id, base64: await pdfBase64(pdfQueue[k].item) })
            pdfs++
          } catch (error) {
            if (error instanceof SessionExpired) throw error
            errors++
          }
          await sleep(PAUSE_MS)
        }
      }
    }
    return { found, opened, pdfs, errors }
  }

  // ─── A reading LeadDrive knows of, and the ones made by itself ───────────────
  const auto = (body) => ld({ type: "ld-auto", body: body }).then((json) => json.data)
  /** null — it is another tab's turn. An older LeadDrive does not know the word: a person's own press reads all the same. */
  async function reading(period, directions, byItself) {
    const own = C.ownCompany(claims())
    if (!own) throw new SessionExpired()
    let begun = null
    try {
      begun = await auto({ step: "begin", ownVoen: own.voen, byItself: byItself })
      if (!begun && byItself) return null
    } catch (error) {
      if (byItself) throw error
    }
    const end = (outcome) => (begun ? auto({ step: "end", id: begun.id, outcome: outcome }).catch(() => null) : null)
    try {
      const result = await run(byItself && begun.from ? { from: begun.from, to: period.to } : period, directions)
      const ended = await end(stopRequested ? "failed" : "done")
      return Object.assign(result, { fresh: ended ? ended.fresh : 0 })
    } catch (error) {
      await end(error instanceof SessionExpired ? "signed_out" : "failed")
      throw error
    }
  }

  const PAUSE_KEY = "leaddrive-eqaime-paused"
  const pausedToday = () => { try { return localStorage.getItem(PAUSE_KEY) === C.ymd(new Date()) } catch { return false } }
  let turn = null
  let lastByItself = null
  let askAt = 0
  let asking = false
  let awake = false

  /** Every half a minute: is it time, and does the pass live long enough until the next look. */
  async function byItself() {
    if (asking || running || sending || pausedToday()) return
    const own = C.ownCompany(claims())
    if (!own) { turn = null; askAt = 0; return }
    asking = true
    let atPortal = false
    try {
      if (Date.now() >= askAt) {
        askAt = Date.now() + 60 * 1000
        turn = await auto({ step: "ask", ownVoen: own.voen })
        askAt = Date.now() + turn.askIn * 1000
        drawAuto()
      }
      if (!turn || !turn.keep) return
      atPortal = true
      if (!awake) { awake = true; chrome.runtime.sendMessage({ type: "keep-tab" }).catch(() => {}) }
      const c = claims()
      if (c && c.exp && c.exp * 1000 - Date.now() < RENEW_BEFORE_MS) await renew()
      if (!turn.due) return
      running = true
      stopRequested = false
      const result = await reading(C.defaultPeriod(), ["inbox", "outbox"], true)
      if (result) lastByItself = { at: new Date(), fresh: result.fresh }
      status("")
      askAt = 0
    } catch (error) {
      // Signed out of LeadDrive, no network, the portal closed the door: the next look decides, and LeadDrive tells a person.
      if (error instanceof SessionExpired) turn = null
      // A question LeadDrive did not answer says nothing over what the person is doing here.
      if (atPortal) status(error instanceof SessionExpired ? say("expired") : String(error && error.message || error), "warn")
    } finally {
      if (running) { running = false; stopRequested = false; refreshHeader() }
      asking = false
      drawAuto()
    }
  }

  function drawAuto() {
    const paused = pausedToday()
    const on = Boolean(turn && turn.on && turn.keep)
    $(".auto").classList.toggle("hidden", !on && !paused)
    $(".pill-text").textContent = on && !paused ? say("pillAuto") : say("button")
    const time = (at) => String(at.getHours()).padStart(2, "0") + ":" + String(at.getMinutes()).padStart(2, "0")
    $(".auto-text").textContent = paused ? say("autoPaused")
      : on ? say("autoOn", { until: turn.until }) + (lastByItself ? " " + say("autoLast", { time: time(lastByItself.at), fresh: lastByItself.fresh }) : "") : ""
    $(".auto-stop").textContent = say(paused ? "autoAgain" : "autoStop")
  }

  // ─── Sending: the drafts and the signature ────────────────────────────────
  const SIGN_WAIT_MS = 3 * 60 * 1000
  const SIGN_ASK_MS = 4000
  let queue = null
  let sending = false

  async function readQueue() {
    const answer = await chrome.runtime.sendMessage({ type: "ld-queue" }).catch(() => null)
    // A company this is not switched on for, or a person who only reads: there is nothing to send, and nothing is said.
    queue = answer && answer.ok && answer.json && answer.json.data ? answer.json.data : null
    drawQueue()
  }
  const told = (id, body) => ld({ type: "ld-said", id: id, body: body }).then((json) => json.data)
  const language = W === RU ? "ru" : "az"

  /** A break between the number and the answer: the draft may be there already. */
  async function draftWritten(serial) {
    try {
      const found = C.withNumber(await portalJson(C.DRAFTS_URL, { method: "POST", body: JSON.stringify(C.searchByNumber("outbox", serial)) }), serial)
      return C.draftIdOf(found)
    } catch (error) {
      if (error instanceof SessionExpired) throw error
      return null
    }
  }

  async function writeDraft(job) {
    let serial = job.serial
    let id = serial ? await draftWritten(serial) : null
    if (!serial) {
      const fresh = C.numberOf(await portalJson(C.NUMBER_URL))
      if (!fresh) throw new Error(say("portalError", { detail: "№" }))
      serial = (await told(job.id, { step: "number", serial: fresh })).serial || fresh
    }
    if (!id) {
      const response = await portal(C.DRAFT_URL, { method: "POST", body: JSON.stringify(C.draftBody(job.draft, serial)) })
      const answer = await response.json().catch(() => null)
      // The portal itself is down: nothing is decided, the person presses again.
      if (response.status >= 500) throw new Error(say("portalError", { detail: "HTTP " + response.status }))
      if (!response.ok) {
        await told(job.id, { step: "refused", reason: C.refusalOf(response.status, answer, language) })
        return false
      }
      id = C.draftIdOf(answer) || await draftWritten(serial)
      if (!id) throw new Error(say("portalError", { detail: serial }))
    }
    await told(job.id, { step: "loaded", portalId: id })
    return true
  }

  async function sendDrafts() {
    if (sending || running) return
    sending = true
    drawQueue()
    try {
      await readQueue()
      const own = C.ownCompany(claims())
      if (!own) throw new SessionExpired()
      if (!queue || !queue.jobs.length) return
      if (own.voen !== queue.own.voen) return status(say("sendWho", queue.own), "warn")
      const todo = queue.jobs.filter((job) => job.state !== "loaded")
      let refused = 0
      for (let i = 0; i < todo.length; i++) {
        status(say("sendLoading", { done: i + 1, total: todo.length }))
        if (!await writeDraft(todo[i])) refused++
        await sleep(PAUSE_MS)
      }
      await readQueue()
      const loaded = queue ? queue.jobs.filter((job) => job.state === "loaded").length : 0
      status([refused ? say("sendRefused", { count: refused }) : "", loaded ? say("sendLoaded", { count: loaded }) : ""].filter(Boolean).join(" "), refused ? "warn" : "ok")
    } catch (error) {
      status(error instanceof SessionExpired ? say("expired") : say("sendStuck", { detail: String(error && error.message || error) }), "warn")
    } finally {
      sending = false
      drawQueue()
      refreshHeader()
    }
  }

  /** Signed is what the portal shows among the sent ones: that card goes to LeadDrive, and the invoice there gets its number. */
  async function bringSigned(job, own) {
    const item = C.withNumber(await portalJson(C.API + "/invoice/find.outbox", { method: "POST", body: JSON.stringify(C.searchByNumber("outbox", job.serial)) }), job.serial)
    if (!item) return false
    const detail = await portalJson(C.API + "/invoice/" + encodeURIComponent(item.id) + "?sourceSystem=" + encodeURIComponent(item.sourceSystem || "avis"))
    await ld({ type: "ld-import", body: { own, invoices: [C.importInvoice(item, detail, "outbox")] } })
    return true
  }

  async function sign() {
    if (sending || running || !queue) return
    const own = C.ownCompany(claims())
    const jobs = queue.jobs.filter((job) => job.state === "loaded" && job.portalId && job.serial)
    if (!own || !jobs.length) return
    if (own.voen !== queue.own.voen) return status(say("sendWho", queue.own), "warn")
    if ((claims() || {}).authtype !== "asanImza") return status(say("sendOther"), "warn")
    sending = true
    drawQueue()
    try {
      const response = await portal(C.SIGN_URL, { method: "POST", body: JSON.stringify(C.signBody(jobs.map((job) => job.portalId))) })
      const answer = await response.json().catch(() => null)
      const code = response.ok ? C.signCodeOf(answer) : null
      if (!code) throw new Error(C.refusalOf(response.status, answer, language))
      status(say("sendCode", { code: code }))
      let left = jobs
      const until = Date.now() + SIGN_WAIT_MS
      while (left.length && Date.now() < until) {
        await sleep(SIGN_ASK_MS)
        const still = []
        for (const job of left) if (!await bringSigned(job, own)) still.push(job)
        left = still
      }
      const done = jobs.length - left.length
      if (!left.length) status(say("sendSigned", { count: done }), "ok")
      else status(done ? say("sendSignedPart", { done: done, total: jobs.length }) : say("sendNoSign"), "warn")
      if (done) $(".result").classList.remove("hidden")
      sentSome = done > 0
    } catch (error) {
      status(error instanceof SessionExpired ? say("expired") : say("sendStuck", { detail: String(error && error.message || error) }), "warn")
    } finally {
      sending = false
      await readQueue()
      refreshHeader()
    }
  }
  let sentSome = false

  function drawQueue() {
    const jobs = queue ? queue.jobs : []
    $(".send").classList.toggle("hidden", !jobs.length)
    if (!jobs.length) return
    $(".send-title").textContent = say("sendTitle", { count: jobs.length })
    $(".send-list").replaceChildren(...jobs.slice(0, 6).map((job) => {
      const line = document.createElement("div")
      line.className = "line"
      line.textContent = job.customer + " · " + Number(job.total).toFixed(2) + " ₼"
      return line
    }))
    const loaded = jobs.filter((job) => job.state === "loaded").length
    const todo = jobs.length - loaded
    $(".send-load").textContent = say("sendLoad")
    $(".send-load").classList.toggle("hidden", !todo)
    $(".send-load").disabled = sending
    $(".send-sign").textContent = say("sendSign", { count: loaded })
    $(".send-sign").classList.toggle("hidden", !loaded || todo > 0)
    $(".send-sign").disabled = sending
  }

  // ─── The panel ────────────────────────────────────────────────────────────
  const host = document.createElement("div")
  host.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483646;"
  const shadow = host.attachShadow({ mode: "closed" })
  shadow.innerHTML = `
    <style>
      :host, * { box-sizing: border-box; font-family: "Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif; }
      .pill { display:flex; align-items:center; gap:8px; border:0; border-radius:999px; padding:10px 16px; background:#EA580C; color:#fff; font-size:14px; font-weight:700; cursor:pointer; box-shadow:0 8px 24px rgba(0,0,0,.18); }
      .pill svg { flex:none; }
      .card { width:380px; background:#fff; color:#1b2433; border-radius:14px; box-shadow:0 18px 50px rgba(0,0,0,.25); padding:16px; font-size:13px; line-height:1.45; }
      .head { display:flex; align-items:center; justify-content:space-between; margin-bottom:10px; }
      .head b { font-size:15px; }
      .x { border:1px solid #e5e7eb; background:#fff; border-radius:8px; padding:4px 10px; font-size:12px; cursor:pointer; }
      .line { margin:4px 0; }
      .muted { color:#5f6b7a; }
      .warn { background:#fff7ed; color:#9a3412; border-radius:8px; padding:8px 10px; margin:8px 0; }
      .ok { background:#f0fdf4; color:#166534; border-radius:8px; padding:8px 10px; margin:8px 0; }
      .row { display:flex; gap:8px; align-items:center; margin:8px 0; flex-wrap:wrap; }
      .dates { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:10px; margin:4px 0 10px; }
      .dates label { display:grid; gap:3px; }
      .dates input { min-width:0; width:100%; }
      input[type=date] { border:1px solid #d1d5db; border-radius:8px; padding:5px 8px; font-size:13px; }
      label.check { display:flex; align-items:center; gap:6px; }
      .go { width:100%; border:0; border-radius:10px; padding:10px; background:#EA580C; color:#fff; font-size:14px; font-weight:700; cursor:pointer; margin-top:6px; }
      .go[disabled] { opacity:.5; cursor:default; }
      .ghost { border:1px solid #d1d5db; background:#fff; border-radius:10px; padding:8px 12px; font-size:13px; font-weight:600; cursor:pointer; }
      .status { margin-top:10px; min-height:18px; }
      .hidden { display:none !important; }
    </style>
    <button class="pill" part="pill"><svg aria-hidden="true" width="24" height="17" viewBox="-306 150 1090 724"><path fill="#FFD9BF" d="M-206 418.5H160l81-81H-125zM-256 552.5H26l81-81H-175zM-305 686.5h197l81-81h-197z"/><path fill="#fff" fill-rule="evenodd" d="M370 160h50a352 352 0 0 1 0 704H220V440zM420 292a220 220 0 0 1 0 440z"/></svg><span class="pill-text"></span></button>
    <div class="card hidden">
      <div class="head"><b class="title"></b><button class="x close"></button></div>
      <div class="line portal muted"></div>
      <div class="line ld muted"></div>
      <div class="warn notice hidden"></div>
      <div class="ok auto hidden"><div class="auto-text"></div><button class="ghost auto-stop" style="margin-top:8px"></button></div>
      <div class="send hidden">
        <div class="line"><b class="send-title"></b></div>
        <div class="send-list muted"></div>
        <button class="go send-load"></button>
        <button class="go send-sign"></button>
      </div>
      <div class="form">
        <div class="line"><b class="period-label"></b></div>
        <div class="dates">
          <label><span class="muted from-label"></span><input type="date" class="from"></label>
          <label><span class="muted to-label"></span><input type="date" class="to"></label></div>
        <div class="row">
          <label class="check"><input type="checkbox" class="dir-inbox" checked><span class="inbox-label"></span></label>
          <label class="check"><input type="checkbox" class="dir-outbox" checked><span class="outbox-label"></span></label>
        </div>
        <button class="go start"></button>
      </div>
      <div class="status muted"></div>
      <div class="row result hidden"><button class="ghost open-ld"></button></div>
    </div>`

  const $ = (selector) => shadow.querySelector(selector)
  const pill = $(".pill")
  const card = $(".card")
  $(".pill-text").textContent = say("button")
  $(".title").textContent = say("title")
  $(".close").textContent = say("close")
  $(".period-label").textContent = say("period")
  $(".from-label").textContent = say("from")
  $(".to-label").textContent = say("to")
  $(".inbox-label").textContent = say("inbox")
  $(".outbox-label").textContent = say("outbox")
  $(".open-ld").textContent = say("openInLeadDrive")
  $(".auto-stop").addEventListener("click", () => {
    try { if (pausedToday()) localStorage.removeItem(PAUSE_KEY); else localStorage.setItem(PAUSE_KEY, C.ymd(new Date())) } catch { /* the browser keeps nothing: it goes on */ }
    if (pausedToday() && running) stopRequested = true
    askAt = 0
    drawAuto()
    byItself()
  })
  $(".send-load").addEventListener("click", sendDrafts)
  $(".send-sign").addEventListener("click", sign)
  const startButton = $(".start")
  startButton.textContent = say("start")
  const period = C.defaultPeriod()
  $(".from").value = period.from
  $(".to").value = period.to
  $(".from").min = C.FIRST_DAY
  $(".to").min = C.FIRST_DAY

  function status(text, kind) {
    const node = $(".status")
    node.textContent = text || ""
    node.className = "status " + (kind === "ok" ? "ok" : kind === "warn" ? "warn" : "muted")
  }
  function notice(text) {
    const node = $(".notice")
    node.textContent = text || ""
    node.classList.toggle("hidden", !text)
  }

  let leaddriveReady = false
  async function refreshHeader() {
    const c = claims()
    const own = C.ownCompany(c)
    $(".portal").textContent = own ? say("portalCompany", { name: own.name, voen: own.voen }) : say("signInPortal")
    leaddriveReady = false
    const session = await chrome.runtime.sendMessage({ type: "ld-session" }).catch(() => null)
    if (session && session.ok && session.json && session.json.data) {
      const d = session.json.data
      $(".ld").textContent = say("leaddrive", { org: d.organization, user: d.user })
      if (!d.canImport) notice(say("noRights"))
      else notice("")
      leaddriveReady = Boolean(d.canImport)
    } else {
      $(".ld").textContent = say("signInLeadDrive")
      notice("")
    }
    startButton.disabled = running || sending || !own || !leaddriveReady
    startButton.textContent = running ? say("stop") : say("start")
    if (running) startButton.disabled = false
  }

  function openPanel() {
    card.classList.remove("hidden")
    pill.classList.add("hidden")
    refreshHeader()
    if (!sending) readQueue()
  }
  pill.addEventListener("click", openPanel)
  $(".close").addEventListener("click", () => {
    card.classList.add("hidden")
    pill.classList.remove("hidden")
  })
  $(".open-ld").addEventListener("click", () => chrome.runtime.sendMessage({ type: "ld-open-tab", sent: sentSome }).catch(() => {}))

  async function start() {
    if (sending) return
    if (running) {
      stopRequested = true
      return
    }
    const from = $(".from").value
    const to = $(".to").value
    const today = C.ymd(new Date())
    if (!C.parseDay(from) || !C.parseDay(to) || from > to || from < C.FIRST_DAY || to > today) {
      status(say("badPeriod"), "warn")
      return
    }
    const directions = [$(".dir-inbox").checked ? "inbox" : null, $(".dir-outbox").checked ? "outbox" : null].filter(Boolean)
    if (!directions.length) return
    running = true
    stopRequested = false
    $(".result").classList.add("hidden")
    startButton.textContent = say("stop")
    startButton.disabled = false
    status(say("keepOpen"))
    try {
      const result = await reading({ from, to }, directions, false)
      if (stopRequested) status(say("stopped"), "warn")
      else {
        status(say("done", { found: result.found, opened: result.opened, pdfs: result.pdfs }) +
          (result.errors ? " " + say("doneErrors", { count: result.errors }) : ""), result.errors ? "warn" : "ok")
      }
      $(".result").classList.remove("hidden")
    } catch (error) {
      status(error instanceof SessionExpired ? say("expired") : String(error && error.message || error), "warn")
    } finally {
      running = false
      stopRequested = false
      refreshHeader()
    }
  }
  startButton.addEventListener("click", start)

  // Shown only to a signed-in company: the portal keeps its pass from the sign-in on.
  let autoChecked = false
  async function watchSignIn() {
    const signedIn = Boolean(C.ownCompany(claims()))
    if (signedIn && !host.isConnected) document.documentElement.appendChild(host)
    if (!signedIn && host.isConnected && !running) host.remove()
    if (signedIn && !autoChecked) {
      autoChecked = true
      const answer = await chrome.runtime.sendMessage({ type: "take-auto-sync" }).catch(() => null)
      if (answer && answer.json && answer.json.autoSend) {
        openPanel()
        await refreshHeader()
        if (leaddriveReady) sendDrafts()
      } else if (answer && answer.json && answer.json.autoSync) {
        openPanel()
        await refreshHeader()
        // It may have begun by itself in the same second: a second «start» would stop it.
        if (leaddriveReady && !running) start()
      }
    }
  }
  setInterval(watchSignIn, 1000)
  watchSignIn()
  setInterval(byItself, 30 * 1000)
  setTimeout(byItself, 5 * 1000)

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (!message) return
    if (message.type === "find-code") {
      if (!C.ownCompany(claims())) { reply({ ok: false, reason: "signedOut" }); return }
      portalJson(C.CODES_URL + "?" + new URLSearchParams({ queryText: message.text, scope: "ALL" })).then(
        (answer) => reply({ ok: true, codes: C.codesOf(answer) }),
        (error) => reply({ ok: false, reason: error instanceof SessionExpired ? "signedOut" : "failed" }))
      return true
    }
    if (message.type === "toggle-panel") {
      if (!host.isConnected) document.documentElement.appendChild(host)
      if (card.classList.contains("hidden")) openPanel()
      else $(".close").click()
    }
    if (message.type === "auto-sync" || message.type === "auto-send") {
      autoChecked = false
      watchSignIn()
    }
  })
})()
