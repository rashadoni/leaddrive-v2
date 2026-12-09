/**
 * The contract's whole path in a real browser, with a UI audit of every
 * screen on the way (owner, 2026-11-26: «сделай UI, UX? E2E? аудиты на сайте»).
 *
 * Runs ONLY in GitHub Actions on an empty disposable Postgres
 * (.github/workflows/contracts-e2e.yml): never against production, never with
 * a real person's account. Every company, person and password is made up.
 *
 *   node scripts/contracts-browser-evidence.mjs prepare   restricted app role + tenant RLS
 *   node scripts/contracts-browser-evidence.mjs           seed, walk the path, audit the screens
 *
 * The path: the wizard (template → parties → terms → check → draft), approval,
 * e-sign by link (our signer on the public page, the counterparty from the
 * client portal's «İmzala»), the signature sheet and the signed PDF, a price
 * protocol and an acceptance act signed the same way, an invoice, and the
 * counterparty's «Sənədlər» with the whole chain.
 *
 * Then the rest of the module (owner 2026-12-05, after the deep audit: «не только кодом, но и E2E»): the signing
 * link read again by the person who signed and after everyone signed, the template library (a ready-made template
 * becomes «my text», is hidden, shown, and the ready text comes back), counterparties, deadlines, «our requisites»,
 * the pages a simple-view menu does not list, a draft with its documents (nothing is signed before the contract,
 * the draft invoice goes with a deleted draft), cancellation and a scheduled termination — and the same screens as
 * a manager reads them in Russian and a salesperson in English, with what each of them may not do asked of the server.
 *
 * Every screen is shot at 1440 px and at 390 px (a phone) and measured: does
 * the page scroll sideways and which element sticks out, raw translation keys
 * on screen, console errors, 5xx answers. A broken step fails the run; what the
 * audit finds is reported (audit.md, the job summary) for a person to judge.
 * A step done through its screen falls back to the API when the screen fails,
 * so one broken button does not hide the rest of the path — the failure stays
 * recorded.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { chromium } from 'playwright'
import { makeRlsTestPrisma } from './_rls.mjs'

const DATABASE = 'contracts_e2e'
const ROLE = 'contracts_e2e'
const OUT = process.env.CONTRACTS_E2E_OUTPUT || 'artifacts/contracts-e2e'
const DESKTOP = { width: 1440, height: 1000 }
const PHONE = { width: 390, height: 844 }

function guard() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'GitHub Actions only')
  assert.equal(process.env.CI, 'true')
  assert.equal(process.env.CONTRACTS_E2E, '1')
  assert.notEqual(process.env.NODE_ENV, 'production')
  const [admin, app] = [process.env.ADMIN_DATABASE_URL, process.env.DATABASE_URL].map((value) => new URL(value))
  for (const url of [admin, app]) {
    assert.ok(['localhost', '127.0.0.1'].includes(url.hostname), 'loopback database only')
    assert.equal(url.pathname, `/${DATABASE}`)
  }
  assert.equal(admin.username, 'postgres')
  assert.equal(app.username, ROLE)
  assert.equal(process.env.EVENT_PLATFORM_TEST_DATABASE_URL, admin.href)
  return { adminURL: admin.href }
}

function prepare() {
  const { adminURL } = guard()
  const sql = (value) => execFileSync('psql', [adminURL, '-X', '-q', '-v', 'ON_ERROR_STOP=1'], { input: value, stdio: ['pipe', 'pipe', 'pipe'] })
  sql(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM organizations) THEN RAISE EXCEPTION 'contracts fixture must be empty'; END IF; END $$;`)
  const password = process.env.CONTRACTS_E2E_DATABASE_PASSWORD
  assert.match(password ?? '', /^[a-f0-9]{48}$/)
  // The app connects as a plain role, so every tenant table answers only for
  // the organization the request set — as in production.
  sql(`CREATE ROLE ${ROLE} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
    GRANT CONNECT ON DATABASE ${DATABASE} TO ${ROLE}; GRANT USAGE ON SCHEMA public TO ${ROLE};
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${ROLE};
    GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ROLE};
    DO $$ DECLARE t record; BEGIN FOR t IN SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attname='organizationId' AND NOT a.attisdropped AND NOT c.relrowsecurity LOOP
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.relname);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t.relname);
      EXECUTE format('CREATE POLICY contracts_e2e_tenant ON public.%I USING ("organizationId"=current_setting(''app.org_id'',true) OR current_setting(''app.rls_bypass'',true)=''on'') WITH CHECK ("organizationId"=current_setting(''app.org_id'',true) OR current_setting(''app.rls_bypass'',true)=''on'')',t.relname);
    END LOOP; END $$;`)
}

async function seed() {
  const { adminURL } = guard()
  const db = makeRlsTestPrisma(adminURL)
  await db.$executeRaw`SELECT set_config('app.rls_bypass', 'on', false)`
  const password = `Fixture!${randomUUID()}`
  const passwordHash = await bcrypt.hash(password, 4)
  const slug = `contracts-e2e-${randomUUID().slice(0, 8)}`
  const org = await db.organization.create({ data: {
    name: 'Nümunə Texnologiya MMC', slug, plan: 'enterprise',
    modules: { crm: true, contracts: true, finance: true, sales: true },
    settings: { fixtureOnly: true, invoice: {
      companyName: 'Nümunə Texnologiya MMC', companyVoen: '1700000001', companyAddress: 'Bakı, Nizami küç. 10', directorName: 'Rəşad Nümunəli',
      bankName: 'Nümunə Bank ASC', bankCode: '200001', bankSwift: 'NUMUAZ22', bankAccount: 'AZ00NUMU00000000000000000001', bankVoen: '1700000002', bankCorrAccount: 'AZ00NABZ01350100000000001944',
    } } } })
  const admin = await db.user.create({ data: { organizationId: org.id, name: 'Rəşad Nümunəli', email: `admin-${slug}@example.invalid`, passwordHash, role: 'admin', preferredLanguage: 'az' } })
  // The same screens as other roles read them, each in their language: a manager edits contracts and does not delete,
  // a salesperson only reads (src/lib/permissions.ts).
  const manager = await db.user.create({ data: { organizationId: org.id, name: 'Leyla Nümunəli', email: `manager-${slug}@example.invalid`, passwordHash, role: 'manager', preferredLanguage: 'ru' } })
  const sales = await db.user.create({ data: { organizationId: org.id, name: 'Orxan Nümunəli', email: `sales-${slug}@example.invalid`, passwordHash, role: 'sales', preferredLanguage: 'en' } })
  const company = await db.company.create({ data: { organizationId: org.id, name: 'Kaspi Ticarət MMC', voen: '1400000003', address: 'Bakı, Neftçilər pr. 5' } })
  const contact = await db.contact.create({ data: {
    organizationId: org.id, companyId: company.id, fullName: 'Fərid Kaspiyev', email: `farid-${slug}@example.invalid`, isActive: true,
    portalAccessEnabled: true, portalPasswordHash: passwordHash, portalDocumentsEnabled: true,
  } })
  // A template the way a lawyer writes one: the parties come from the cards, the subject is typed in step 3.
  const template = await db.contractTemplate.create({ data: {
    organizationId: org.id, slug: 'alqi-satqi', name: 'Avadanlıq alğı-satqısı', isActive: true, defaultDurationMonths: 12,
    clauses: [
      { id: 'parties', title: '1. Tərəflər', body: '{{our_name}} (VÖEN {{our_voen}}) və {{counterparty_name}} (VÖEN {{counterparty_voen}}) {{contract_date}} tarixində bu müqaviləni bağladılar.' },
      { id: 'subject', title: '2. Müqavilənin predmeti', body: 'Satıcı alıcıya {{subject}} təhvil verir, alıcı isə qəbul edib haqqını ödəyir.' },
    ],
    variables: [
      { name: 'our_name', type: 'string', required: true },
      { name: 'our_voen', type: 'string', required: true },
      { name: 'counterparty_name', type: 'string', required: true },
      { name: 'counterparty_voen', type: 'string', required: true },
      { name: 'contract_date', type: 'string', required: true },
      { name: 'subject', type: 'string', required: true },
    ],
  } })
  await db.$disconnect()
  return { org, slug, password, admin, manager, sales, company, contact, template }
}

// ── the audit ──────────────────────────────────────────────────────────────
const results = []
const screens = []
const consoleErrors = []
const serverErrors = []
let failed = 0
let current = 'setup'

async function step(name, fn) {
  current = name
  const started = Date.now()
  try {
    const detail = await fn()
    results.push({ name, ok: true, ms: Date.now() - started, ...(detail ? { detail } : {}) })
    console.log(`ok   ${name}`)
  } catch (error) {
    failed += 1
    results.push({ name, ok: false, ms: Date.now() - started, error: String(error?.message ?? error).slice(0, 700) })
    console.log(`FAIL ${name}\n     ${String(error?.message ?? error).slice(0, 700)}`)
  }
}

/** A screen-level failure that the API then works around: recorded, never hidden. */
function uiFallback(name, error) {
  failed += 1
  results.push({ name: `${name} (screen)`, ok: false, error: String(error?.message ?? error).slice(0, 700), fellBackToApi: true })
  console.log(`FAIL ${name} (screen) — continuing through the API\n     ${String(error?.message ?? error).slice(0, 400)}`)
}

function watch(page) {
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    // A font the sign page imports from Google cannot load in CI; it is not the page's error.
    if (/fonts\.googleapis|fonts\.gstatic|ERR_NAME_NOT_RESOLVED|Failed to load resource: net::/.test(text)) return
    // `next dev` asks for eval() under the app's CSP; production builds do not. Refused requests are listed with their address below.
    if (/eval\(\) is not supported|Failed to load resource: the server responded with a status of/.test(text)) return
    consoleErrors.push({ step: current, url: page.url().replace(/\/sign\/[^/?#]+/, '/sign/<token>'), text: text.slice(0, 300) })
  })
  page.on('response', (response) => {
    if (response.status() === 403 || response.status() >= 500) serverErrors.push({ step: current, status: response.status(), url: new URL(response.url()).pathname.replace(/\/sign\/[^/?#]+/, '/sign/<token>') })
  })
  return page
}

/** Shoot the screen at desktop and phone width and measure what a person would trip over. */
async function shoot(page, name) {
  const entry = { name, path: new URL(page.url()).pathname.replace(/\/sign\/[^/?#]+/, '/sign/<token>') }
  for (const [label, size] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    await page.setViewportSize(size)
    await page.waitForTimeout(600)
    entry[label] = await page.evaluate(() => {
      const width = document.documentElement.clientWidth
      const sideways = Math.max(0, document.documentElement.scrollWidth - width)
      const sticking = []
      for (const el of document.querySelectorAll('body *')) {
        const box = el.getBoundingClientRect()
        // Only what a person sees cut by the screen's right edge: partly on screen, partly past it.
        // A drawer parked off-screen is wholly outside and not counted.
        if (!box.width || !box.height || box.left >= width - 1 || box.right <= width + 1) continue
        if (el.closest('[aria-hidden="true"],[hidden],[inert],nextjs-portal') || getComputedStyle(el).visibility === 'hidden') continue
        // Inside a container that scrolls sideways the rest is one swipe away — not lost.
        let scroller = el.parentElement
        let scrolls = false
        while (scroller && scroller !== document.body) {
          if (/(auto|scroll)/.test(getComputedStyle(scroller).overflowX)) { scrolls = true; break }
          scroller = scroller.parentElement
        }
        if (scrolls) continue
        if (el.children.length && [...el.children].some((child) => child.getBoundingClientRect().right > width + 1)) continue
        const id = el.getAttribute('data-testid') ? `[data-testid=${el.getAttribute('data-testid')}]` : el.id ? `#${el.id}` : ''
        sticking.push(`${el.tagName.toLowerCase()}${id} +${Math.round(box.right - width)}px «${(el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50)}»`)
        if (sticking.length >= 6) break
      }
      // A message next-intl could not read is printed as its key — in the text and in placeholders and hints too.
      const attributes = [...document.querySelectorAll('[placeholder],[title],[aria-label]')]
        .flatMap((el) => ['placeholder', 'title', 'aria-label'].map((name) => el.getAttribute(name) || ''))
      const text = [document.body.innerText, ...attributes].join('\n')
      const rawKeys = [...new Set(text.match(/\b[a-z][a-zA-Z]+\.[a-z][a-zA-Z0-9]+[A-Z_][a-zA-Z0-9_]*\b/g) || [])].slice(0, 10)
      const truncated = [...document.querySelectorAll('button, a, th, label')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible' && el.getBoundingClientRect().width > 0)
        .map((el) => (el.textContent || '').trim().slice(0, 40)).slice(0, 6)
      return { sideways, sticking, rawKeys, truncated, height: document.documentElement.scrollHeight }
    })
    await page.screenshot({ path: `${OUT}/${name}-${label}.png`, fullPage: true })
  }
  await page.setViewportSize(DESKTOP)
  screens.push(entry)
  return entry
}


/** A page with a live channel (SSE) never goes network-idle: wait until its text stops changing. */
async function settle(page) {
  await page.waitForLoadState('load', { timeout: 180000 })
  let last = ''
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(1000)
    const text = await page.evaluate(() => document.body.innerText.length + ':' + document.querySelectorAll('.animate-spin').length)
    if (text === last && text.endsWith(':0')) return // same text twice, no spinner left
    last = text
  }
}

const az = JSON.parse(readFileSync('messages/az.json', 'utf8'))
const say = (key) => key.split('.').reduce((node, part) => node?.[part], az) ?? (() => { throw new Error(`no az text for ${key}`) })()

async function main() {
  mkdirSync(OUT, { recursive: true })
  const origin = new URL(process.env.CONTRACTS_E2E_BASE_URL)
  const f = await seed()
  const browser = await chromium.launch()
  const tourIds = [...readFileSync('src/lib/tour-definitions.ts', 'utf8').matchAll(/^  ([a-zA-Z0-9]+): \{$/gm)].map((m) => m[1])
  const newContext = async (lang = 'az') => {
    const context = await browser.newContext({ baseURL: origin.origin, viewport: DESKTOP, locale: { az: 'az-AZ', ru: 'ru-RU', en: 'en-US' }[lang], timezoneId: 'Asia/Baku' })
    await context.addCookies([{ name: 'NEXT_LOCALE', value: lang, url: origin.origin }])
    // A page's first-visit tour stands over its buttons (tour-provider.tsx keeps «seen» in the browser, per person):
    // the people of this run have seen them all, as someone on their second day has.
    await context.addInitScript(({ people, tours }) => {
      try { for (const id of people) window.localStorage.setItem(`leaddrive_tours_${id}`, JSON.stringify(tours)) } catch { /* no storage on this page */ }
    }, { people: [f.admin.id, f.manager.id, f.sales.id], tours: tourIds })
    return context
  }
  /** A person of the fixture organization logs in to a context of their own; the «watch the video?» window is already offered. */
  const helpSlugs = [...readFileSync('src/content/help/video-assets.ts', 'utf8').matchAll(/slug: "([a-z0-9-]+)"/g)].map((m) => m[1]).filter((slug) => /contract|invoice|portal|deal|compan/.test(slug)).slice(0, 50)
  const loginAs = async (context, user) => {
    const { csrfToken } = await (await context.request.get('/api/auth/csrf', { timeout: 180000 })).json()
    const response = await context.request.post('/api/auth/callback/credentials', { timeout: 180000,
      headers: { 'X-Auth-Return-Redirect': '1' },
      form: { csrfToken, email: user.email, password: f.password, organizationSlug: f.slug, callbackUrl: `${origin.origin}/contracts` } })
    assert.equal(response.status(), 200)
    const session = await (await context.request.get('/api/auth/session')).json()
    assert.equal(session.user.id, user.id)
    const seen = await context.request.fetch('/api/v1/users/me/preferences', { method: 'PUT', timeout: 180000, data: { helpVideoSeen: helpSlugs } })
    assert.equal(seen.status(), 200, 'the help-video preference was not saved')
  }
  /** The same request helper as `api`, for another person's context. */
  const apiOf = (context) => async (path, { method = 'GET', body, multipart } = {}) => {
    const response = await context.request.fetch(path, { method, timeout: 180000, ...(body !== undefined ? { data: body } : {}), ...(multipart ? { multipart } : {}) })
    let json = null
    try { json = await response.json() } catch { /* not JSON */ }
    return { status: response.status(), json, response }
  }

  const crm = await newContext()
  const api = async (path, { method = 'GET', body } = {}) => {
    const response = await crm.request.fetch(path, { method, timeout: 180000, ...(body !== undefined ? { data: body } : {}) })
    let json = null
    try { json = await response.json() } catch { /* not JSON */ }
    return { status: response.status(), json, response }
  }
  const signOnPage = async (link, name) => {
    const context = await newContext()
    const page = watch(await context.newPage())
    await page.goto(new URL(link, origin).pathname, { timeout: 180000 })
    await page.getByRole('button', { name: say('signPortal.signButton') }).waitFor({ timeout: 180000 })
    if (name) await shoot(page, name)
    await page.getByRole('button', { name: say('signPortal.signButton') }).click()
    await page.getByText(say('signPortal.successTitle')).waitFor({ timeout: 120000 })
    if (name) await shoot(page, `${name}-done`)
    // «Download my copy»: the person who signed is not left with a thank-you alone. The link
    // opens the text they signed with the signature sheet as it stands, and it is a PDF.
    const copy = await page.getByTestId('sign-download-copy').getAttribute('href')
    assert.ok(copy && copy.startsWith('/api/v1/sign/copy/'), `no copy link on the signed page: ${copy}`)
    const pdf = await context.request.get(copy, { timeout: 180000 })
    assert.equal(pdf.status(), 200, `the signer's copy answered ${pdf.status()}`)
    assert.equal((await pdf.body()).subarray(0, 4).toString(), '%PDF')
    await context.close()
  }
  const state = {}

  await step('the administrator logs in', async () => {
    const { csrfToken } = await (await crm.request.get('/api/auth/csrf', { timeout: 180000 })).json()
    const response = await crm.request.post('/api/auth/callback/credentials', { timeout: 180000,
      headers: { 'X-Auth-Return-Redirect': '1' },
      form: { csrfToken, email: f.admin.email, password: f.password, organizationSlug: f.slug, callbackUrl: `${origin.origin}/contracts` } })
    assert.equal(response.status(), 200)
    const session = await (await crm.request.get('/api/auth/session')).json()
    assert.equal(session.user.id, f.admin.id)
    // Every page's «watch the video?» window already offered, as the prompt itself records it — so it does not stand over the clicks.
    const slugs = [...readFileSync('src/content/help/video-assets.ts', 'utf8').matchAll(/slug: "([a-z0-9-]+)"/g)].map((m) => m[1]).filter((slug) => /contract|invoice|portal|deal|compan/.test(slug)).slice(0, 50)
    const seen = await api('/api/v1/users/me/preferences', { method: 'PUT', body: { helpVideoSeen: slugs } })
    assert.equal(seen.status, 200, JSON.stringify(seen.json))
  })
  const page = watch(await crm.newPage())

  await step('the contracts list opens', async () => {
    await page.goto('/contracts', { timeout: 180000 })
    // The simple view is what a new organization gets: four figures, and a menu without the corporate pages.
    // «Сроки и обязательства» is not one of them since 2026-12-02 (owner, mock «Договор после подписи»).
    await page.getByTestId('contracts-simple-stats').waitFor({ timeout: 180000 })
    await settle(page)
    assert.equal(await page.locator('a[href="/contracts/lifecycle"], a[href="/settings/approval-rules"]').count(), 0, 'the simple menu still lists corporate pages')
    assert.ok(await page.locator('a[href="/contracts/milestones"]').count() > 0, 'the simple menu has no «Deadlines & obligations»')
    // No contract yet: the list says what to do and leads to the wizard, not «No data» (prod walk 2026-12-04).
    assert.equal(await page.locator('[data-testid="contracts-first"]:visible a[href="/contracts/new"]').count(), 1, 'an empty list does not lead to the first contract')
    await shoot(page, '01-contracts-list')
  })

  await step('the templates page opens', async () => {
    await page.goto('/contracts/templates', { timeout: 180000 })
    await page.getByText(f.template.name).first().waitFor({ timeout: 180000 })
    await settle(page)
    await shoot(page, '01-contract-templates')
  })

  await step('the wizard makes a draft from the template', async () => {
    await page.goto('/contracts/new', { timeout: 180000 })
    await page.getByTestId(`wizard-template-${f.template.id}`).waitFor({ timeout: 180000 })
    await shoot(page, '02-wizard-template')
    await page.getByTestId(`wizard-template-${f.template.id}`).click()
    await page.getByRole('button', { name: say('contractWizard.next') }).last().click()
    await page.locator('#wizard-voen').fill(f.company.voen)
    await page.locator('#wizard-name').fill(f.company.name)
    await page.locator('#wizard-address').fill('Bakı, Neftçilər pr. 5')
    await page.locator('#wizard-director').fill('Fərid Kaspiyev')
    await shoot(page, '03-wizard-parties')
    await page.getByRole('button', { name: say('contractWizard.next') }).last().click()
    await page.locator('#wizard-var-subject').fill('ofis avadanlığı')
    // The contract's own terms are asked on this step (2026-11-30): the number is offered
    // in order, the date is today, and the amount is the person's to type.
    assert.match(await page.locator('#wizard-number').inputValue(), /^\d{4}-\d{3,}$/, 'the wizard offers a number a person would write')
    assert.match(await page.locator('#wizard-date').inputValue(), /^\d{4}-\d{2}-\d{2}$/)
    await page.locator('#wizard-amount').fill('1200')
    await shoot(page, '04-wizard-terms')
    await page.getByRole('button', { name: say('contractWizard.check') }).last().click()
    await page.getByTestId('wizard-document').waitFor({ timeout: 120000 })
    const text = await page.getByTestId('wizard-document').innerText()
    assert.match(text, /Kaspi Ticarət MMC/)
    assert.match(text, /1400000003/)
    assert.match(text, /ofis avadanlığı/)
    await shoot(page, '05-wizard-check')
    await page.getByTestId('wizard-save-draft').click()
    await page.waitForURL((url) => /^\/contracts\/[^/]+$/.test(url.pathname) && url.pathname !== '/contracts/new', { timeout: 180000 })
    state.contractId = new URL(page.url()).pathname.split('/').pop()
    await settle(page)
    await shoot(page, '06-contract-draft')
    return { contractId: state.contractId }
  })
  assert.ok(state.contractId, 'no contract: the rest of the path has nothing to work on')
  const C = `/api/v1/contracts/${state.contractId}`
  const contract = async () => (await api(C)).json?.data ?? (await api(C)).json
  {
    // What the wizard asked is what the contract has: no «—» for the amount, no made-up number.
    const made = await contract()
    assert.equal(Number(made.valueAmount), 1200, `the amount typed in the wizard is the contract's: ${made.valueAmount}`)
    assert.match(String(made.contractNumber), /^\d{4}-\d{3,}$/, `the contract keeps the offered number: ${made.contractNumber}`)
    assert.ok(made.startDate && made.endDate, 'the contract has its term')
  }

  // «Простой вид договоров» (2026-11-30) is what an organization has unless its administrator
  // turned it off: the card says what to do now, and a director's own draft needs no window of
  // stages — one click files the approval as theirs and opens the signing window.
  await step('approval: the director sends the draft for signing in one click, approved as theirs', async () => {
    try {
      await page.getByTestId('contract-next-step').waitFor({ timeout: 120000 })
      await page.getByTestId('contract-track').waitFor({ timeout: 60000 })
      await page.getByTestId('contract-simple-tiles').waitFor({ timeout: 60000 })
      assert.match(await page.getByTestId('tile-amount').innerText(), /1 200,00/, 'the amount typed in the wizard is on the card')
      await shoot(page, '07-next-step-draft')
      await page.getByTestId('next-send_for_signature').click()
      // `next dev` compiles each route on its first call: give the two requests time to land before judging them.
      for (let i = 0; i < 120 && (await contract()).status !== 'approved'; i++) await page.waitForTimeout(1000)
      await page.getByRole('dialog').waitFor({ timeout: 120000 })
    } catch (error) {
      uiFallback('approval', error)
      await page.keyboard.press('Escape').catch(() => {})
      if ((await contract()).status === 'draft') {
        const submit = await api(`${C}/submit-for-approval`, { method: 'POST', body: { stages: [{ label: 'Direktor', approvers: [{ assigneeRole: 'admin' }], mode: 'all' }] } })
        assert.ok(submit.status < 300, `submit ${submit.status} ${JSON.stringify(submit.json)}`)
      }
    }
    let c = await contract()
    if (c.status === 'pending_approval') {
      if (!results.some((r) => r.name === 'approval (screen)')) uiFallback('approval', new Error('the one click did not approve the contract'))
      const approved = await api(`${C}/approvals/1`, { method: 'POST', body: { decision: 'approve' } })
      assert.ok(approved.status < 300, `approve ${approved.status} ${JSON.stringify(approved.json)}`)
      c = await contract()
    }
    assert.equal(c.status, 'approved')
    // the approval is on record as the director's own: one stage, theirs, approved
    const stages = Array.isArray(c.approvalStages) ? c.approvalStages : []
    assert.equal(stages.length, 1, `one approval stage, not ${stages.length}`)
    assert.equal(stages[0].status, 'approved')
    await page.reload({ timeout: 180000 })
    // The card, not its loading placeholder: a placeholder has no spinner, so settle() alone shot it.
    await page.getByTestId('contract-next-step').waitFor({ timeout: 180000 })
    await settle(page)
    await shoot(page, '08-contract-approved')
  })

  await step('the contract goes out for signing to us and to the counterparty', async () => {
    const signers = [
      { fullName: f.admin.name, email: f.admin.email },
      { fullName: f.contact.fullName, email: f.contact.email },
    ]
    const sent = page.waitForResponse((r) => /\/esign\/[^/]+\/send$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST', { timeout: 120000 }).catch(() => null)
    try {
      // An approved contract's one thing to do is «send for signature»: the block opens the same window.
      await page.getByTestId('next-send_for_signature').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: say('contracts.esignAddSigner') }).click()
      const names = dialog.getByPlaceholder(say('contracts.esignSignerFullName'))
      const phones = dialog.getByPlaceholder(say('contracts.esignSignerPhonePlaceholder'))
      const emails = dialog.getByPlaceholder(say('contracts.esignSignerEmail'))
      for (let i = 0; i < signers.length; i++) {
        await names.nth(i).fill(signers[i].fullName)
        // The window opens with the counterparty's contact filled in. This run has no WhatsApp
        // to send from, so both sign by the e-mail link: no number, no code.
        await phones.nth(i).fill('')
        await emails.nth(i).fill(signers[i].email)
      }
      await shoot(page, '09-esign-dialog')
      await dialog.getByRole('button', { name: say('contracts.esignSendForSignature') }).click()
      const response = await sent
      assert.ok(response, 'no send request left the page')
      state.contractLinks = (await response.json()).data.signingLinks
      // Not a window of long links any more: who was sent what, the link behind «copy» only.
      const sentWindow = page.getByTestId('esign-sent')
      await sentWindow.waitFor({ timeout: 60000 })
      await shoot(page, '10-esign-links')
      const sentText = await sentWindow.innerText()
      for (const signer of signers) assert.ok(sentText.includes(signer.fullName), `the «sent» window does not name ${signer.fullName}`)
      assert.ok(!sentText.includes('/sign/'), 'the «sent» window prints a signing link')
      await page.getByTestId('esign-sent-done').click()
    } catch (error) {
      uiFallback('send for signing', error)
      await page.keyboard.press('Escape').catch(() => {})
      const created = await api(`${C}/esign`, { method: 'POST', body: { subject: 'Zəhmət olmasa imzalayın', signers: signers.map((s, i) => ({ ...s, role: 'signer', order: i + 1 })) } })
      assert.ok(created.status < 300, `esign ${created.status} ${JSON.stringify(created.json)}`)
      const envelopeId = created.json?.data?.envelope?.id
      const send = await api(`${C}/esign/${envelopeId}/send`, { method: 'POST', body: {} })
      assert.ok(send.status < 300, `send ${send.status} ${JSON.stringify(send.json)}`)
      state.contractLinks = send.json.data.signingLinks
    }
    assert.equal(state.contractLinks.length, 2)
  })

  await step('our signer signs on the public page', async () => {
    await signOnPage(state.contractLinks[0].signingLink, '11-sign-page')
  })

  /** The signing link opened again in a fresh browser: what the page says, and the copy it offers. */
  const reopenLink = async (link, testId, name) => {
    const context = await newContext()
    try {
      const again = watch(await context.newPage())
      await again.goto(new URL(link, origin).pathname, { timeout: 180000 })
      await again.getByTestId(testId).waitFor({ timeout: 180000 })
      assert.equal(await again.getByRole('button', { name: say('signPortal.signButton') }).count(), 0, 'the signing form is offered again')
      const copy = await again.getByTestId('sign-download-copy').getAttribute('href')
      assert.ok(copy && copy.startsWith('/api/v1/sign/copy/'), `no copy on the page: ${copy}`)
      const pdf = await context.request.get(copy, { timeout: 180000 })
      assert.equal(pdf.status(), 200, `the copy answered ${pdf.status()}`)
      assert.equal((await pdf.body()).subarray(0, 4).toString(), '%PDF')
      await shoot(again, name)
    } finally {
      await context.close()
    }
  }
  // Until 2026-12-05 the person who had just signed got «invalid link» from their own link, and the form again
  // while the others had not signed.
  await step('the signer opens the link again: «you have signed», with the copy — not the form', async () => {
    await reopenLink(state.contractLinks[0].signingLink, 'sign-already-signed', '11b-sign-page-again')
  })

  const portal = await newContext()
  const portalPage = watch(await portal.newPage())
  await step('the counterparty logs in to the portal and sees what waits for them', async () => {
    await portalPage.goto('/portal/login', { timeout: 180000 })
    await portalPage.locator('input[type=email]').fill(f.contact.email)
    await portalPage.locator('input[type=password]').fill(f.password)
    await shoot(portalPage, '12-portal-login')
    await portalPage.getByRole('button', { name: say('portal.signIn') }).click()
    await portalPage.waitForURL(/\/portal\/(?!login)/, { timeout: 120000 })
    await portalPage.goto('/portal/documents', { timeout: 180000 })
    await portalPage.getByTestId('portal-documents').waitFor({ timeout: 120000 })
    await portalPage.getByTestId('portal-documents-waiting').waitFor({ timeout: 60000 })
    await shoot(portalPage, '13-portal-documents')
  })

  await step('«İmzala» in the portal opens the signing page, and the contract is signed', async () => {
    const signerId = state.contractLinks[1].signerId
    await portalPage.getByTestId(`portal-sign-${signerId}`).click()
    await portalPage.waitForURL(/\/sign\//, { timeout: 120000 })
    await portalPage.getByRole('button', { name: say('signPortal.signButton') }).waitFor({ timeout: 180000 })
    await portalPage.getByRole('button', { name: say('signPortal.signButton') }).click()
    await portalPage.getByText(say('signPortal.successTitle')).waitFor({ timeout: 120000 })
    await shoot(portalPage, '14-portal-signed')
    const c = await contract()
    assert.equal(c.status, 'active')
    assert.ok(c.signedAt)
  })

  await step('after everyone signed the link says so and still gives the copy; a link that is not ours says «invalid»', async () => {
    await reopenLink(state.contractLinks[0].signingLink, 'sign-completed', '14b-sign-page-completed')
    const context = await newContext()
    try {
      const stranger = watch(await context.newPage())
      await stranger.goto('/sign/not-a-link.at-all', { timeout: 180000 })
      await stranger.getByTestId('sign-closed-invalid').waitFor({ timeout: 180000 })
      await shoot(stranger, '14c-sign-page-invalid')
    } finally {
      await context.close()
    }
  })

  await step('the card shows the signature sheet; the signed PDF is a PDF', async () => {
    await page.goto(`/contracts/${state.contractId}`, { timeout: 180000 })
    // A signed contract is in force: the track stands on its last step, and the signature
    // block is a section of the simple card that opens on a click.
    await page.getByTestId('contract-track').waitFor({ timeout: 120000 })
    assert.equal(await page.locator('[data-testid="contract-track"] [data-state="now"]').getAttribute('data-step'), 'active')
    await page.getByTestId('simple-sign').locator('summary').click()
    await page.getByTestId('esign-signature-sheet').waitFor({ timeout: 120000 })
    await shoot(page, '15-contract-signed')
    const pdf = await crm.request.get(`${C}/pdf?lang=az&signed=1&tz=Asia%2FBaku`, { timeout: 180000 })
    assert.equal(pdf.status(), 200)
    assert.match(pdf.headers()['content-type'] ?? '', /application\/pdf/)
    assert.equal((await pdf.body()).subarray(0, 4).toString(), '%PDF')
  })

  async function makeDocument(kind, testId, label) {
    await page.goto(`/contracts/${state.contractId}`, { timeout: 180000 })
    await page.getByTestId('contract-documents-chain').waitFor({ timeout: 120000 })
    await page.getByTestId(testId).click()
    await page.waitForURL(/\/documents\/[^/]+$/, { timeout: 120000 })
    const docId = new URL(page.url()).pathname.split('/').pop()
    await page.getByTestId('document-status').waitFor({ timeout: 120000 })
    // The editor fills itself from the server after it appears; a line added before that is wiped.
    await settle(page)
    if (kind === 'price_protocol') {
      await page.getByTestId('add-line').click()
      await page.getByLabel(say('contractDocuments.colName')).first().waitFor({ timeout: 30000 })
      await page.getByLabel(say('contractDocuments.colName')).last().fill('Ofis kreslosu')
      await page.getByLabel(say('contractDocuments.colUnit')).last().fill('ədəd')
      await page.getByLabel(say('contractDocuments.colPrice')).last().fill('250')
    }
    await shoot(page, `${label}-editor`)
    const save = page.getByTestId('document-save')
    if (await save.isEnabled()) {
      const saved = page.waitForResponse((r) => r.url().includes(`/documents/${docId}`) && r.request().method() === 'PUT', { timeout: 120000 })
      await save.click()
      assert.ok((await saved).ok(), 'save refused')
    }
    await page.getByTestId('document-send-open').click()
    await page.getByTestId('document-send-form').waitFor({ timeout: 60000 })
    assert.equal(await page.locator('#signer-email-1').inputValue(), f.contact.email, 'the contract signers are offered first')
    const sent = page.waitForResponse((r) => r.url().includes(`/documents/${docId}/esign`) && r.request().method() === 'POST', { timeout: 120000 })
    await page.getByTestId('document-send').click()
    const links = (await (await sent).json()).data.signingLinks
    await page.getByTestId('document-signing-links').waitFor({ timeout: 60000 })
    await shoot(page, `${label}-links`)
    return { docId, links }
  }

  await step('a price protocol is made, sent and signed by both sides', async () => {
    const { docId, links } = await makeDocument('price_protocol', 'chain-make-protocol', '16-protocol')
    state.protocolId = docId
    await signOnPage(links[0].signingLink)
    await signOnPage(links[1].signingLink)
    await page.reload({ timeout: 180000 })
    await page.getByTestId('esign-signature-sheet').waitFor({ timeout: 120000 })
    await shoot(page, '17-protocol-signed')
  })

  await step('an invoice is made from the contract at the protocol price, and issued', async () => {
    await page.goto(`/contracts/${state.contractId}`, { timeout: 180000 })
    await page.getByTestId('contract-documents-chain').waitFor({ timeout: 120000 })
    const made = page.waitForResponse((r) => r.url().endsWith('/create-invoice') && r.request().method() === 'POST', { timeout: 120000 })
    await page.getByTestId('chain-make-invoice').click()
    const json = await (await made).json()
    state.invoiceId = json.data?.id
    assert.ok(state.invoiceId, JSON.stringify(json).slice(0, 300))
    const issued = await api(`/api/v1/invoices/${state.invoiceId}`, { method: 'PUT', body: { status: 'sent' } })
    assert.ok(issued.status < 300, `issue ${issued.status} ${JSON.stringify(issued.json).slice(0, 300)}`)
    await page.goto(`/invoices/${state.invoiceId}`, { timeout: 180000 })
    await settle(page)
    await shoot(page, '18-invoice')
    const invoice = (await api(`/api/v1/invoices/${state.invoiceId}`)).json
    const total = Number(invoice?.data?.totalAmount ?? invoice?.totalAmount)
    assert.ok(total > 0, `invoice total ${total}`)
  })

  await step('an acceptance act for the invoice is made, sent and signed by both sides', async () => {
    const { links } = await makeDocument('acceptance_act', `chain-make-act-${state.invoiceId}`, '19-act')
    await signOnPage(links[0].signingLink)
    await signOnPage(links[1].signingLink)
    await page.reload({ timeout: 180000 })
    await page.getByTestId('esign-signature-sheet').waitFor({ timeout: 120000 })
    await shoot(page, '20-act-signed')
    await page.goto(`/contracts/${state.contractId}`, { timeout: 180000 })
    await page.getByTestId('contract-documents-chain').waitFor({ timeout: 120000 })
    await shoot(page, '21-contract-chain')
  })

  await step('the counterparty sees the whole chain in «Sənədlər», and its PDFs open', async () => {
    await portalPage.goto(`/portal/documents/${state.contractId}`, { timeout: 180000 })
    await portalPage.getByTestId('portal-contract').waitFor({ timeout: 120000 })
    await shoot(portalPage, '22-portal-contract')
    for (const part of ['protocols', 'invoices', 'acts']) {
      const text = await portalPage.getByTestId(`portal-chain-${part}`).innerText()
      assert.doesNotMatch(text, new RegExp(say('portal.documents.none')), `${part} is empty in the portal`)
    }
    const hrefs = await portalPage.$$eval('[data-testid=portal-contract] a[href*="/pdf"]', (as) => as.map((a) => a.getAttribute('href')))
    assert.ok(hrefs.length >= 3, `PDF links: ${hrefs.length}`)
    for (const href of hrefs) {
      const pdf = await portal.request.get(href, { timeout: 180000 })
      assert.equal(pdf.status(), 200, href)
      assert.equal((await pdf.body()).subarray(0, 4).toString(), '%PDF', href)
    }
    const invoiceHref = await portalPage.getByTestId('portal-chain-invoices').locator('a').first().getAttribute('href')
    await portalPage.goto(invoiceHref, { timeout: 180000 })
    await settle(portalPage)
    await shoot(portalPage, '23-portal-invoice')
    return { pdfs: hrefs.length }
  })

  // «Автопродление» (2026-12-01): «renews by itself unless a party objects» is the contract's own
  // clause, written on its card. Last, so the chain above is read off a plain contract.
  await step('auto-renewal on the card: turned on, the term says so, «do not renew» and back on; the list marks it', async () => {
    const until = async (want, what) => {
      for (let i = 0; i < 120; i++) {
        const c = await contract()
        if (want(c)) return c
        await page.waitForTimeout(1000)
      }
      throw new Error(`the contract never became: ${what}`)
    }
    await page.goto(`/contracts/${state.contractId}`, { timeout: 180000 })
    await page.getByTestId('contract-track').waitFor({ timeout: 120000 })
    await page.getByTestId('simple-details').locator('summary').click()
    const block = page.getByTestId('contract-auto-renewal')
    await block.waitFor({ timeout: 120000 })
    assert.ok((await block.innerText()).includes(say('contracts.autoRenew.off')), 'a contract made without the tick does not renew by itself')

    // «Aktiv et»: for how long and until when a party may object — the contract's own term is offered.
    await page.getByTestId('auto-renew-enable').click()
    await page.getByTestId('auto-renew-edit-window').waitFor({ timeout: 60000 })
    await shoot(page, '24-auto-renewal-window')
    await page.getByTestId('auto-renew-edit-confirm').click()
    let c = await until((x) => x.autoRenew === true, 'renewing by itself')
    assert.equal(c.autoRenewNoticeDays, 30)
    assert.ok(Number.isInteger(c.autoRenewMonths) && c.autoRenewMonths >= 1, `months: ${c.autoRenewMonths}`)
    await page.getByTestId('auto-renew-stop').waitFor({ timeout: 120000 })
    assert.ok((await block.innerText()).includes(say('contracts.autoRenew.on')), 'the card does not say the renewal is on')
    // The term tile no longer counts down to an end: it says what happens on that day.
    assert.match(await page.getByTestId('tile-term').innerText(), /özü/, 'the term tile does not say the contract renews by itself')
    await shoot(page, '25-auto-renewal-on')

    // «Uzadılmasın»: the window says the CRM tells the counterparty nothing.
    await page.getByTestId('auto-renew-stop').click()
    await page.getByTestId('auto-renew-stop-window').waitFor({ timeout: 60000 })
    assert.ok((await page.getByTestId('auto-renew-stop-window').innerText()).includes('CRM'), 'the stop window does not say who tells the counterparty')
    await shoot(page, '26-auto-renewal-stop')
    await page.getByTestId('auto-renew-stop-confirm').click()
    c = await until((x) => x.autoRenew === false, 'told not to renew')
    assert.ok(c.autoRenewStoppedAt, 'who said «do not renew» is not on record')
    assert.equal(c.autoRenewStoppedByName, f.admin.name)
    await page.getByTestId('auto-renew-resume').waitFor({ timeout: 120000 })
    assert.ok((await block.innerText()).includes(f.admin.name), 'the card does not name who turned the renewal off')
    await shoot(page, '27-auto-renewal-stopped')

    // …and back on, as it was.
    await page.getByTestId('auto-renew-resume').click()
    c = await until((x) => x.autoRenew === true, 'renewing by itself again')
    assert.equal(c.autoRenewStoppedAt, null)

    await page.goto('/contracts', { timeout: 180000 })
    await page.getByTestId('contract-renewal-mark-auto').first().waitFor({ timeout: 180000 })
    await settle(page)
    await shoot(page, '28-contracts-list-auto-renewal')
    return { months: c.autoRenewMonths, noticeDays: c.autoRenewNoticeDays }
  })

  // «Договоры на телефоне» (2026-12-01): at 390 px the list is cards with the first contract on the
  // first screen, the card opens with «what to do now», a figure is one line, protocol lines are cards.
  await step('on a phone: contracts as cards, «what to do now» first, figures in one line, protocol lines as cards', async () => {
    await page.setViewportSize(PHONE)
    try {
      // Every visible figure in these tiles is one line: a value broken in two is what the mock removed.
      const oneLine = (selector) => page.evaluate((sel) => {
        const broken = []
        for (const tile of document.querySelectorAll(sel)) {
          for (const value of tile.querySelectorAll('div.tabular-nums')) {
            if (getComputedStyle(value).display === 'none' || !value.getBoundingClientRect().height) continue
            const line = parseFloat(getComputedStyle(value).lineHeight) || 20
            if (value.getBoundingClientRect().height > line * 1.45) broken.push(`${tile.getAttribute('data-testid')}: «${value.textContent}»`)
          }
        }
        return broken
      }, selector)

      await page.goto('/contracts', { timeout: 180000 })
      const card = page.getByTestId('contract-phone-card').first()
      await card.waitFor({ timeout: 180000 })
      await settle(page)
      const box = await card.boundingBox()
      assert.ok(box && box.y + box.height <= PHONE.height, `the first contract is not on the first screen: ${JSON.stringify(box)}`)
      assert.ok(await page.getByTestId('contracts-phone-toolbar').isVisible(), 'no search and status line on a phone')
      assert.equal(await page.locator('table').first().isVisible(), false, 'the table is still drawn on a phone')
      assert.ok((await card.innerText()).includes(say('contracts.autoRenew.listAuto')), 'the card does not say the contract renews by itself')
      await page.screenshot({ path: `${OUT}/29-phone-list-first-screen.png` })

      await card.click()
      await page.waitForURL((url) => url.pathname === `/contracts/${state.contractId}`, { timeout: 180000 })
      await page.getByTestId('contract-next-step').waitFor({ timeout: 180000 })
      await settle(page)
      const next = await page.getByTestId('contract-next-step').boundingBox()
      const tiles = await page.getByTestId('contract-simple-tiles').boundingBox()
      assert.ok(next && tiles && next.y < tiles.y, '«what to do now» is not above the figures on a phone')
      assert.ok(next.y < PHONE.height, '«what to do now» is not on the first screen')
      assert.ok(await page.getByTestId('contract-track-phone').isVisible(), 'no phone track')
      // The debt is the document chain's to report: wait for it rather than shoot a «…».
      await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid=tile-debt]')?.textContent ?? ''), null, { timeout: 120000 })
      assert.deepEqual(await oneLine('[data-testid=contract-simple-tiles] [data-testid^=tile-]'), [], 'a figure of the card breaks in two')
      await page.screenshot({ path: `${OUT}/30-phone-card-first-screen.png` })

      // The money of the contract: its section is open on a contract in force.
      await page.getByTestId('contract-money').scrollIntoViewIfNeeded()
      assert.deepEqual(await oneLine('[data-testid=contract-money] [data-testid^=money-]'), [], 'a money figure breaks in two')
      await page.getByTestId('contract-documents-chain').screenshot({ path: `${OUT}/31-phone-money-and-chain.png` })

      await page.goto(`/contracts/${state.contractId}/documents/${state.protocolId}`, { timeout: 180000 })
      await page.getByTestId('document-lines').waitFor({ timeout: 180000 })
      await settle(page)
      const lines = await page.evaluate(() => {
        const row = document.querySelector('[data-testid=document-lines] tbody tr')
        const name = row?.querySelector('input')
        return {
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          table: document.querySelector('[data-testid=document-lines]').scrollWidth - document.querySelector('[data-testid=document-lines]').clientWidth,
          rowDisplay: row ? getComputedStyle(row).display : null,
          nameWidth: name ? Math.round(name.getBoundingClientRect().width) : 0,
        }
      })
      assert.equal(lines.rowDisplay, 'grid', `a protocol line is not a card on a phone: ${JSON.stringify(lines)}`)
      assert.ok(lines.sideways <= 0 && lines.table <= 1, `the protocol lines are wider than the phone: ${JSON.stringify(lines)}`)
      assert.ok(lines.nameWidth >= 200, `the line's name field is narrow: ${lines.nameWidth}px`)
      await page.getByTestId('document-lines').screenshot({ path: `${OUT}/32-phone-protocol-lines.png` })
      return lines
    } finally {
      await page.setViewportSize(DESKTOP)
    }
  })

  // ── The rest of the module (owner 2026-12-05) ─────────────────────────────────────────────────────────────
  // The screens the path above does not pass, each as a person meets it, and the rules the audit of that day
  // fixed — asked of the real server under the real tenant policy, by the person the rule is about.
  const open = async (target, path, testId, name) => {
    await target.goto(path, { timeout: 180000 })
    if (testId) await target.getByTestId(testId).first().waitFor({ timeout: 180000 })
    await settle(target)
    if (name) await shoot(target, name)
  }
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
  const rowOf = async (path) => { const answer = await api(path); return answer.json?.data ?? answer.json }

  await step('templates: a ready-made one becomes «my text», is hidden from «New contract», shown again, and the ready text comes back', async () => {
    await open(page, '/contracts/templates', 'template-library', '40-template-library')
    const rowId = await page.locator('[data-testid^="template-row-starter:"]').first().getAttribute('data-testid')
    const key = rowId.replace('template-row-starter:', '')
    await page.getByTestId(`template-edit-starter:${key}`).click()
    await page.waitForURL((url) => url.pathname === '/contracts/templates/new' && url.searchParams.get('starter') === key, { timeout: 180000 })
    await page.getByTestId('template-banner').waitFor({ timeout: 180000 })
    await settle(page)
    await shoot(page, '41-template-ready-made')
    await page.getByTestId('template-save').click()
    await page.waitForURL((url) => /^\/contracts\/templates\/[^/]+$/.test(url.pathname) && url.pathname !== '/contracts/templates/new', { timeout: 180000 })
    const templateId = new URL(page.url()).pathname.split('/').pop()
    await settle(page)
    await shoot(page, '42-template-my-text')

    await open(page, '/contracts/templates', 'template-library')
    const mine = page.getByTestId(`template-row-${templateId}`)
    await mine.waitFor({ timeout: 120000 })
    assert.equal(await mine.getAttribute('data-kind'), 'mine', 'the saved wording is not «my text» of the ready-made template')
    assert.equal(await page.getByTestId(`template-row-starter:${key}`).count(), 0, 'the ready-made row stands beside its own wording')

    await page.getByTestId(`template-more-${templateId}`).click()
    await page.getByTestId(`template-hide-${templateId}`).click()
    await page.getByTestId(`template-unhide-${templateId}`).waitFor({ timeout: 120000 })
    assert.equal(await page.getByTestId(`template-row-${templateId}`).count(), 0, 'a hidden template is still among the tiles «New contract» offers')
    await shoot(page, '43-template-hidden')
    await page.getByTestId(`template-unhide-${templateId}`).click()
    await page.getByTestId(`template-row-${templateId}`).waitFor({ timeout: 120000 })

    await page.getByTestId(`template-more-${templateId}`).click()
    await page.getByTestId(`template-restore-${templateId}`).click()
    await page.getByTestId(`template-confirm-yes-${templateId}`).click()
    await page.getByTestId(`template-row-starter:${key}`).waitFor({ timeout: 120000 })
    assert.equal(await page.getByTestId(`template-row-${templateId}`).count(), 0, 'the organization\'s wording stayed after «bring the ready text back»')
    return { starter: key }
  })

  await step('counterparties: the company the contract is with, and its card', async () => {
    await open(page, '/contracts/counterparties', 'counterparties-page', '44-counterparties')
    await page.getByText(f.company.name).first().waitFor({ timeout: 120000 })
    await open(page, `/contracts/counterparties/company/${f.company.id}`, 'counterparty-contracts', '45-counterparty-card')
    assert.match(await page.getByTestId('counterparty-name').innerText(), /Kaspi Ticarət/)
    assert.ok((await page.getByTestId('counterparty-contracts').innerText()).includes((await contract()).contractNumber), 'the card does not list the contract')
  })

  await step('deadlines: what the contract itself implies is listed, and a deadline is added on the page', async () => {
    await open(page, '/contracts/milestones', 'deadline-page-add', '46-deadlines')
    // What the contract itself implies — the unpaid invoice's last day, the end of a contract that does not renew —
    // is listed without anybody typing it: the page shows as many such rows as the server finds.
    const implied = (await api('/api/v1/contract-milestones/automatic')).json?.data?.rows ?? []
    assert.equal(await page.locator('[data-testid^="deadline-auto-"]').count(), implied.length, 'the page and the server disagree on the deadlines «from the contract»')
    await page.getByTestId('deadline-page-add').click()
    await page.getByTestId('deadline-page-form').waitFor({ timeout: 60000 })
    await page.locator('#dl-label').fill('Sığorta şəhadətnaməsini təqdim etmək')
    await page.locator('#dl-contract').selectOption(state.contractId)
    await page.locator('#dl-date').fill(day(20))
    await page.locator('#dl-owner').selectOption(f.admin.id)
    await shoot(page, '47-deadline-form')
    const saved = page.waitForResponse((r) => /\/milestones$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST', { timeout: 120000 })
    await page.getByTestId('deadline-page-save').click()
    const answer = await saved
    assert.ok(answer.ok(), `the deadline was refused: ${answer.status()}`)
    await page.getByText('Sığorta şəhadətnaməsini təqdim etmək').first().waitFor({ timeout: 120000 })
    await page.getByTestId('deadlines-from-added').click()
    assert.ok(await page.locator('[data-testid^="deadline-row-"]').count() > 0, 'the added deadline is not under «added»')
    await shoot(page, '48-deadlines-added')
  })

  await step('«our requisites» and the pages the simple menu does not list open and read as screens', async () => {
    await open(page, '/contracts/requisites', 'requisites-page', '49-requisites')
    for (const [path, name] of [
      ['/contracts/analytics', '50-analytics'],
      ['/contracts/lifecycle', '51-lifecycle'],
      ['/contracts/request', '52-request'],
      [`/contracts/${state.contractId}/editor`, '53-editor-signed'],
    ]) {
      const answered = await page.goto(path, { timeout: 180000 })
      assert.ok(answered && answered.status() < 400, `${path} answered ${answered?.status()}`)
      await settle(page)
      await shoot(page, name)
    }
  })

  // A second contract, a draft: its documents are made ahead, nothing of them is signed before the contract,
  // and the draft invoice that never left us goes with the deleted draft (until 2026-12-05 it stayed, without a contract).
  await step('a draft with its documents: the protocol is not signed before the contract; deleting the draft takes its draft invoice', async () => {
    const made = await api('/api/v1/contracts', { method: 'POST', body: { contractNumber: 'E2E-QARALAMA-1', title: 'Xidmət müqaviləsi (qaralama)', companyId: f.company.id, type: 'service_agreement', startDate: day(0), endDate: day(365), valueAmount: 1180, currency: 'AZN' } })
    assert.ok(made.status < 300, `draft ${made.status} ${JSON.stringify(made.json)}`)
    const id = made.json.data.id
    const pack = await api(`/api/v1/contracts/${id}/documents/pack`, { method: 'POST', body: { protocol: true, invoice: true, act: true, lines: [{ name: 'Texniki dəstək', unit: 'ay', quantity: 1, unitPrice: 1000 }] } })
    assert.equal(pack.status, 201, `pack ${pack.status} ${JSON.stringify(pack.json)}`)
    const { protocol, invoice } = pack.json.data
    assert.ok(protocol?.id && invoice?.id, 'the pack made no protocol or invoice')
    // the chain of a draft sits in a folded section of the simple card: the card itself is what is waited for
    await open(page, `/contracts/${id}`, 'contract-simple-tiles', '54-draft-with-documents')

    const early = await api(`/api/v1/contracts/${id}/documents/${protocol.id}/esign`, { method: 'POST', body: { signers: [{ fullName: f.contact.fullName, email: f.contact.email }] } })
    assert.equal(early.status, 409, `a protocol of a draft went for signature: ${early.status}`)
    assert.equal(early.json?.code, 'CONTRACT_NOT_SIGNED')

    const gone = await api(`/api/v1/contracts/${id}`, { method: 'DELETE' })
    assert.equal(gone.status, 200, `delete ${gone.status} ${JSON.stringify(gone.json)}`)
    assert.equal(gone.json?.data?.draftInvoicesDeleted, 1, 'the draft invoice was not removed with the draft')
    assert.equal((await api(`/api/v1/invoices/${invoice.id}`)).status, 404, 'the draft invoice outlived its contract')
  })

  // The manager reads Russian, edits contracts and does not delete; whoever sends a contract for approval does not approve it.
  const managerContext = await newContext('ru')
  const managerPage = watch(await managerContext.newPage())
  const asManager = apiOf(managerContext)
  await step('a manager (Russian): their own contract is not theirs to approve, a signed text is not theirs to change, nothing is theirs to delete', async () => {
    await loginAs(managerContext, f.manager)
    await open(managerPage, '/contracts', 'contracts-simple-stats', '55-list-manager-ru')
    await open(managerPage, `/contracts/${state.contractId}`, 'contract-simple-tiles', '56-card-manager-ru')

    const made = await asManager('/api/v1/contracts', { method: 'POST', body: { contractNumber: 'E2E-MENECER-1', title: 'Təchizat müqaviləsi', companyId: f.company.id, type: 'supply', startDate: day(0), endDate: day(180), valueAmount: 500, currency: 'AZN' } })
    assert.ok(made.status < 300, `draft ${made.status} ${JSON.stringify(made.json)}`)
    state.managerContractId = made.json.data.id
    const M = `/api/v1/contracts/${state.managerContractId}`

    const madeUpRole = await asManager(`${M}/submit-for-approval`, { method: 'POST', body: { stages: [{ label: 'Direktor', assigneeRole: 'director' }] } })
    assert.equal(madeUpRole.status, 400, `a stage for a role nobody has was accepted: ${madeUpRole.status}`)
    assert.equal(madeUpRole.json?.code, 'ASSIGNEE_ROLE_INVALID')

    const submitted = await asManager(`${M}/submit-for-approval`, { method: 'POST', body: { stages: [{ label: 'Rəhbər' }] } })
    assert.ok(submitted.status < 300, `submit ${submitted.status} ${JSON.stringify(submitted.json)}`)
    const own = await asManager(`${M}/approvals/1`, { method: 'POST', body: { decision: 'approve' } })
    assert.equal(own.status, 403, `the manager approved their own contract: ${own.status}`)
    assert.equal(own.json?.code, 'OWN_CONTRACT_APPROVAL')
    assert.equal((await rowOf(M)).status, 'pending_approval', 'the refused approval changed the contract')
    await open(managerPage, `/contracts/${state.managerContractId}`, 'contract-simple-tiles', '57-card-own-pending-ru')

    const amended = await asManager(`${C}/amend`, { method: 'POST', body: { renderedBody: 'Başqa mətn', changeNote: 'e2e' } })
    assert.equal(amended.status, 403, `a manager rewrote a signed contract: ${amended.status}`)
    assert.equal(amended.json?.code, 'SIGNED_EDIT_ADMIN_ONLY')
    assert.equal((await asManager(M, { method: 'DELETE' })).status, 403, 'a manager deleted a contract')

    const approved = await api(`${M}/approvals/1`, { method: 'POST', body: { decision: 'approve' } })
    assert.ok(approved.status < 300, `the administrator could not approve: ${approved.status} ${JSON.stringify(approved.json)}`)
    assert.equal((await rowOf(M)).status, 'approved')
  })

  const salesContext = await newContext('en')
  const salesPage = watch(await salesContext.newPage())
  const asSales = apiOf(salesContext)
  await step('a salesperson (English) reads: no «new contract», no export, no edits', async () => {
    await loginAs(salesContext, f.sales)
    await open(salesPage, '/contracts', 'contracts-simple-stats', '58-list-sales-en')
    assert.equal(await salesPage.locator('a[href="/contracts/new"]:visible').count(), 0, 'a reader is offered «new contract»')
    assert.equal(await salesPage.locator('a[href^="/api/v1/contracts/export"]').count(), 0, 'a role without export is offered the export')
    assert.equal((await asSales('/api/v1/contracts/export')).status, 403, 'a role without export downloaded the list')
    assert.equal((await asSales(C, { method: 'PUT', body: { title: 'x' } })).status, 403, 'a reader changed a contract')
    await open(salesPage, `/contracts/${state.contractId}`, 'contract-simple-tiles', '59-card-sales-en')
    // A button the server would refuse is not drawn: the contract renews by its clause, and a reader is not offered to stop that or to add a deadline.
    assert.equal(await salesPage.locator('[data-testid="auto-renew-stop"], [data-testid="deadline-add"], [data-testid="chain-make-protocol"]').count(), 0, 'a reader is offered a write action on the card')
  })

  await step('closing: an approved contract is cancelled with a reason; a contract in force is set to end on a day, and that is withdrawn', async () => {
    const M = `/api/v1/contracts/${state.managerContractId}`
    const cancelled = await api(`${M}/cancel`, { method: 'POST', body: { reason: 'Tərəflər razılığa gəlmədi' } })
    assert.ok(cancelled.status < 300, `cancel ${cancelled.status} ${JSON.stringify(cancelled.json)}`)
    assert.equal((await rowOf(M)).status, 'cancelled')
    await open(page, `/contracts/${state.managerContractId}`, 'closing-banner', '60-card-cancelled')

    const scheduled = await apiOf(crm)(`${C}/terminate`, { method: 'POST', multipart: { terminationDate: day(30), reason: 'mutual_agreement', note: 'e2e' } })
    assert.ok(scheduled.status < 300, `terminate ${scheduled.status} ${JSON.stringify(scheduled.json)}`)
    const ending = await contract()
    assert.equal(ending.status, 'active', 'a termination set for a later day closed the contract at once')
    assert.ok(ending.terminationDate, 'the day the contract ends was not kept')
    await open(page, `/contracts/${state.contractId}`, 'closing-withdraw', '61-card-ending')
    await page.getByTestId('closing-withdraw').click()
    for (let i = 0; i < 60 && (await contract()).terminationDate; i++) await page.waitForTimeout(1000)
    assert.equal((await contract()).terminationDate, null, '«withdraw» left the termination in place')
  })

  await browser.close()
  report()
  process.exit(failed ? 1 : 0)
}

function report() {
  const findings = screens.flatMap((s) => ['desktop', 'phone'].flatMap((w) => {
    const m = s[w]
    const out = []
    if (m.sideways > 0) out.push(`${s.name} · ${w}: the page scrolls sideways by ${m.sideways}px`)
    if (m.sticking.length) out.push(`${s.name} · ${w}: cut by the right edge — ${m.sticking.join('; ')}`)
    if (m.rawKeys.length) out.push(`${s.name} · ${w}: raw translation keys on screen — ${m.rawKeys.join(', ')}`)
    if (m.truncated.length) out.push(`${s.name} · ${w}: text cut off in — ${m.truncated.join(' | ')}`)
    return out
  }))
  const lines = [
    '# Contracts E2E and UI audit',
    '',
    `Steps: ${results.filter((r) => r.ok).length} passed, ${results.filter((r) => !r.ok).length} failed.`,
    '',
    ...results.map((r) => `- ${r.ok ? '✅' : '❌'} ${r.name}${r.ok ? '' : ` — ${r.error}`}`),
    '',
    `## Screens (${screens.length}, each at 1440 and 390 px)`,
    '',
    ...(findings.length ? findings.map((x) => `- ${x}`) : ['- no sideways scroll, raw keys or cut-off labels found']),
    '',
    `## Console errors (${consoleErrors.length})`,
    '',
    ...[...new Map(consoleErrors.map((e) => [`${e.url} ${e.text}`, e])).values()].slice(0, 40).map((e) => `- [${e.step}] ${e.url}: ${e.text}`),
    '',
    `## Refused (403) and server errors (${serverErrors.length})`,
    '',
    ...serverErrors.slice(0, 40).map((e) => `- [${e.step}] ${e.status} ${e.url}`),
  ]
  writeFileSync(`${OUT}/audit.md`, `${lines.join('\n')}\n`)
  writeFileSync(`${OUT}/audit.json`, `${JSON.stringify({ results, screens, consoleErrors, serverErrors }, null, 2)}\n`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`)
  console.log(lines.join('\n'))
}

if (process.argv[2] === 'prepare') prepare()
else main().catch((error) => { console.error(error); try { report() } catch { /* nothing to report */ } process.exit(1) })
