/**
 * The loyalty program's whole path in a real browser, with a UI audit of every
 * screen (owner, 2026-12-06: «насколько интуитивен и функционален… делай е2е
 * тесты, чтоб с балды не отвечать»).
 *
 * Runs ONLY in GitHub Actions on an empty disposable Postgres
 * (.github/workflows/loyalty-e2e.yml): never against production. Every
 * company, person and password is made up.
 *
 *   node scripts/loyalty-browser-evidence.mjs prepare   restricted app role + tenant RLS
 *   node scripts/loyalty-browser-evidence.mjs           seed, walk the path, audit the screens
 *
 * The path, as a café owner would walk it on day one: the builder empty, a
 * quick-start template, every builder tab, a reward, the member portal switch;
 * the cashier's POS (find a customer by the number on their card, a purchase,
 * points); the member's page; the customer's own card by link on a phone; the
 * customer's portal — balance and spending points on a reward; the program
 * dashboard. Alongside, what a customer can NOT do today is recorded as a fact
 * rather than assumed: join on their own, add the card to Apple/Google Wallet,
 * be found at the till by phone, spend points at the till.
 *
 * Every screen is shot at 1440 px and at 390 px (a phone) and measured the way
 * contracts-browser-evidence.mjs measures it. A broken step fails the run; the
 * screen audit and the observations are reported (audit.md, the job summary).
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { chromium } from 'playwright'
import { makeRlsTestPrisma } from './_rls.mjs'

const DATABASE = 'loyalty_e2e'
const ROLE = 'loyalty_e2e'
const OUT = process.env.LOYALTY_E2E_OUTPUT || 'artifacts/loyalty-e2e'
const DESKTOP = { width: 1440, height: 1000 }
const PHONE = { width: 390, height: 844 }

function guard() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'GitHub Actions only')
  assert.equal(process.env.CI, 'true')
  assert.equal(process.env.LOYALTY_E2E, '1')
  assert.notEqual(process.env.NODE_ENV, 'production')
  const [admin, app] = [process.env.ADMIN_DATABASE_URL, process.env.DATABASE_URL].map((value) => new URL(value))
  for (const url of [admin, app]) {
    assert.ok(['localhost', '127.0.0.1'].includes(url.hostname), 'loopback database only')
    assert.equal(url.pathname, `/${DATABASE}`)
  }
  assert.equal(admin.username, 'postgres')
  assert.equal(app.username, ROLE)
  return { adminURL: admin.href }
}

function prepare() {
  const { adminURL } = guard()
  const sql = (value) => execFileSync('psql', [adminURL, '-X', '-q', '-v', 'ON_ERROR_STOP=1'], { input: value, stdio: ['pipe', 'pipe', 'pipe'] })
  sql(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM organizations) THEN RAISE EXCEPTION 'loyalty fixture must be empty'; END IF; END $$;`)
  const password = process.env.LOYALTY_E2E_DATABASE_PASSWORD
  assert.match(password ?? '', /^[a-f0-9]{48}$/)
  sql(`CREATE ROLE ${ROLE} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
    GRANT CONNECT ON DATABASE ${DATABASE} TO ${ROLE}; GRANT USAGE ON SCHEMA public TO ${ROLE};
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${ROLE};
    GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ROLE};
    DO $$ DECLARE t record; BEGIN FOR t IN SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attname='organizationId' AND NOT a.attisdropped AND NOT c.relrowsecurity LOOP
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.relname);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t.relname);
      EXECUTE format('CREATE POLICY loyalty_e2e_tenant ON public.%I USING ("organizationId"=current_setting(''app.org_id'',true) OR current_setting(''app.rls_bypass'',true)=''on'') WITH CHECK ("organizationId"=current_setting(''app.org_id'',true) OR current_setting(''app.rls_bypass'',true)=''on'')',t.relname);
    END LOOP; END $$;`)
}

async function adminDb() {
  const { adminURL } = guard()
  const db = makeRlsTestPrisma(adminURL)
  await db.$executeRaw`SELECT set_config('app.rls_bypass', 'on', false)`
  return db
}

async function seed() {
  const db = await adminDb()
  const password = `Fixture!${randomUUID()}`
  const passwordHash = await bcrypt.hash(password, 4)
  const slug = `loyalty-e2e-${randomUUID().slice(0, 8)}`
  // A café on the base plan with the Loyalty add-on: the program is empty, as on day one.
  const org = await db.organization.create({ data: {
    name: 'Kofe Bağı MMC', slug, plan: 'enterprise',
    modules: { crm: true, loyalty: true },
    features: ['portal', 'loyalty'],
    settings: { fixtureOnly: true, language: 'az', timezone: 'Asia/Baku' },
  } })
  const admin = await db.user.create({ data: { organizationId: org.id, name: 'Rəşad Nümunəli', email: `admin-${slug}@example.invalid`, passwordHash, role: 'admin', preferredLanguage: 'az' } })
  // A regular customer the café already knows (a contact with portal access), and a second one who has never earned.
  const regular = await db.contact.create({ data: {
    organizationId: org.id, fullName: 'Aynur Məmmədova', email: `aynur-${slug}@example.invalid`, phone: '+994501234567', isActive: true,
    portalAccessEnabled: true, portalPasswordHash: passwordHash,
  } })
  const newcomer = await db.contact.create({ data: { organizationId: org.id, fullName: 'Elvin Quliyev', phone: '+994551112233', isActive: true } })
  await db.$disconnect()
  return { org, slug, password, admin, regular, newcomer }
}

// ── the audit ──────────────────────────────────────────────────────────────
const results = []
const screens = []
const observations = []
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

function uiFallback(name, error) {
  failed += 1
  results.push({ name: `${name} (screen)`, ok: false, error: String(error?.message ?? error).slice(0, 700), fellBackToApi: true })
  console.log(`FAIL ${name} (screen) — continuing through the API\n     ${String(error?.message ?? error).slice(0, 400)}`)
}

/** A fact about what the product does today — not a pass or a fail. */
function observe(topic, fact) {
  observations.push({ topic, fact })
  console.log(`obs  ${topic}: ${fact}`)
}

function watch(page) {
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (/fonts\.googleapis|fonts\.gstatic|ERR_NAME_NOT_RESOLVED|Failed to load resource: net::/.test(text)) return
    if (/eval\(\) is not supported|Failed to load resource: the server responded with a status of/.test(text)) return
    consoleErrors.push({ step: current, url: page.url().replace(/\/k\/[^/?#]+/, '/k/<token>'), text: text.slice(0, 300) })
  })
  page.on('response', (response) => {
    if (response.status() === 403 || response.status() >= 500) serverErrors.push({ step: current, status: response.status(), url: new URL(response.url()).pathname.replace(/\/k\/[^/?#]+/, '/k/<token>') })
  })
  return page
}

async function shoot(page, name) {
  const entry = { name, path: new URL(page.url()).pathname.replace(/\/k\/[^/?#]+/, '/k/<token>') }
  for (const [label, size] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    await page.setViewportSize(size)
    await page.waitForTimeout(600)
    entry[label] = await page.evaluate(() => {
      const width = document.documentElement.clientWidth
      const sideways = Math.max(0, document.documentElement.scrollWidth - width)
      const sticking = []
      for (const el of document.querySelectorAll('body *')) {
        const box = el.getBoundingClientRect()
        if (!box.width || !box.height || box.left >= width - 1 || box.right <= width + 1) continue
        if (el.closest('[aria-hidden="true"],[hidden],[inert],nextjs-portal') || getComputedStyle(el).visibility === 'hidden') continue
        let scroller = el.parentElement
        let scrolls = false
        while (scroller && scroller !== document.body) {
          if (/(auto|scroll)/.test(getComputedStyle(scroller).overflowX)) { scrolls = true; break }
          scroller = scroller.parentElement
        }
        if (scrolls) continue
        if (el.children.length && [...el.children].some((child) => child.getBoundingClientRect().right > width + 1)) continue
        sticking.push(`${el.tagName.toLowerCase()} +${Math.round(box.right - width)}px «${(el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50)}»`)
        if (sticking.length >= 6) break
      }
      const attributes = [...document.querySelectorAll('[placeholder],[title],[aria-label]')]
        .flatMap((el) => ['placeholder', 'title', 'aria-label'].map((name) => el.getAttribute(name) || ''))
      const text = [document.body.innerText, ...attributes].join('\n')
      const rawKeys = [...new Set(text.match(/\b[a-z][a-zA-Z]+\.[a-z][a-zA-Z0-9]+[A-Z_][a-zA-Z0-9_]*\b/g) || [])].slice(0, 10)
      const truncated = [...document.querySelectorAll('button, a, th, label')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible' && el.getBoundingClientRect().width > 0)
        .map((el) => (el.textContent || '').trim().slice(0, 40)).slice(0, 6)
      // English left on an Azerbaijani screen: whole words a person reads, not codes.
      const english = [...new Set((document.body.innerText.match(/\b(?:points?|per|spent|reward|welcome|birthday|referral|tier|members?|earn|redeem|redeemed|purchase|award|minute|save|cancel|loading)\b/gi) || []).map((w) => w.toLowerCase()))].slice(0, 10)
      return { sideways, sticking, rawKeys, truncated, english, height: document.documentElement.scrollHeight }
    })
    await page.screenshot({ path: `${OUT}/${name}-${label}.png`, fullPage: true })
  }
  await page.setViewportSize(DESKTOP)
  screens.push(entry)
  return entry
}

async function settle(page) {
  await page.waitForLoadState('load', { timeout: 180000 })
  let last = ''
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(1000)
    const text = await page.evaluate(() => document.body.innerText.length + ':' + document.querySelectorAll('.animate-spin').length)
    if (text === last && text.endsWith(':0')) return
    last = text
  }
}

const az = JSON.parse(readFileSync('messages/az.json', 'utf8'))
const say = (key) => key.split('.').reduce((node, part) => node?.[part], az) ?? (() => { throw new Error(`no az text for ${key}`) })()
const memberNumber = (contactId) => contactId.slice(-8).toUpperCase()

async function main() {
  mkdirSync(OUT, { recursive: true })
  const origin = new URL(process.env.LOYALTY_E2E_BASE_URL)
  const f = await seed()
  const browser = await chromium.launch()
  const newContext = async (extra = {}) => {
    const context = await browser.newContext({ baseURL: origin.origin, viewport: DESKTOP, locale: 'az-AZ', timezoneId: 'Asia/Baku', ...extra })
    await context.addCookies([{ name: 'NEXT_LOCALE', value: 'az', url: origin.origin }])
    return context
  }
  const crm = await newContext()
  const api = async (path, { method = 'GET', body } = {}) => {
    const response = await crm.request.fetch(path, { method, timeout: 180000, ...(body !== undefined ? { data: body } : {}) })
    let json = null
    try { json = await response.json() } catch { /* not JSON */ }
    return { status: response.status(), json }
  }
  const state = {}

  await step('the administrator logs in', async () => {
    const { csrfToken } = await (await crm.request.get('/api/auth/csrf', { timeout: 180000 })).json()
    const response = await crm.request.post('/api/auth/callback/credentials', { timeout: 180000,
      headers: { 'X-Auth-Return-Redirect': '1' },
      form: { csrfToken, email: f.admin.email, password: f.password, organizationSlug: f.slug, callbackUrl: `${origin.origin}/loyalty/builder` } })
    assert.equal(response.status(), 200)
    const session = await (await crm.request.get('/api/auth/session')).json()
    assert.equal(session.user.id, f.admin.id)
    const slugs = [...readFileSync('src/content/help/video-assets.ts', 'utf8').matchAll(/slug: "([a-z0-9-]+)"/g)].map((m) => m[1]).filter((slug) => /loyal|portal|contact/.test(slug)).slice(0, 50)
    await api('/api/v1/users/me/preferences', { method: 'PUT', body: { helpVideoSeen: slugs } })
  })
  const page = watch(await crm.newPage())

  await step('the menu of the loyalty module', async () => {
    await page.goto('/loyalty/builder', { timeout: 180000 })
    await page.getByText(say('slice2.loyaltyBuilder.title')).first().waitFor({ timeout: 180000 })
    await settle(page)
    const links = await page.$$eval('a[href^="/loyalty"]', (as) => [...new Set(as.map((a) => `${a.getAttribute('href')} «${(a.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)}»`))])
    observe('menu', `links into the module on the builder screen: ${links.join(' · ')}`)
    // The first visit as a new owner sees it: the guided tour stands over the screen.
    const tour = await page.getByTestId('tour-overlay').count()
    observe('first visit', tour ? 'a guided tour opens over the builder by itself on the first visit' : 'no tour on the first visit')
    await shoot(page, '01-builder-first-visit')
    // The rest of the walk clicks through the screen: the tours count as seen, as after a person closes them.
    await page.evaluate((userId) => localStorage.setItem(`leaddrive_tours_${userId}`, JSON.stringify(['loyalty', 'loyaltyBuilder'])), f.admin.id)
    await page.reload({ timeout: 180000 })
    await page.getByText(say('slice2.loyaltyBuilder.title')).first().waitFor({ timeout: 180000 })
    await settle(page)
    assert.equal(await page.getByTestId('tour-overlay').count(), 0, 'the tour is still over the screen')
    await shoot(page, '01-builder-empty')
    return { links }
  })

  await step('a quick-start template fills the program', async () => {
    const before = (await api('/api/v1/loyalty-earn-rules')).json?.rules?.length ?? 0
    try {
      await page.getByRole('button', { name: say('slice2.loyaltyBuilder.quickStart.apply') }).first().click({ timeout: 60000 })
      await page.getByText(say('slice2.loyaltyBuilder.quickStart.applied')).first().waitFor({ timeout: 120000 })
    } catch (error) {
      uiFallback('a quick-start template fills the program', error)
      const list = await api('/api/v1/loyalty-templates')
      const first = (list.json?.data ?? [])[0]
      const applied = await api('/api/v1/loyalty-templates', { method: 'POST', body: { templateId: first.id } })
      assert.ok(applied.status < 300, JSON.stringify(applied.json))
    }
    await settle(page)
    const rules = (await api('/api/v1/loyalty-earn-rules')).json?.rules ?? []
    const tiers = (await api('/api/v1/loyalty-tiers')).json?.tiers ?? []
    assert.ok(rules.length > before, 'the template added no earn rule')
    observe('quick start', `one click made ${rules.length} earn rule(s) and ${tiers.length} tier(s); rule names stored: ${rules.map((r) => `«${r.name}»`).join(', ')}; tiers: ${tiers.map((t) => t.name).join(', ')}`)
    await shoot(page, '02-builder-after-template')
    return { rules: rules.length, tiers: tiers.length }
  })

  const tabs = [
    ['tiers', 'slice2.loyaltyBuilder.manageTiers'],
    ['earning', 'slice2.loyaltyBuilder.manageEarning'],
    ['promos', 'slice2.loyaltyBuilder.managePromos'],
    ['rewards', 'slice2.loyaltyBuilder.tabRewards'],
    ['members', 'slice2.loyaltyBuilder.tabMembers'],
  ]
  for (const [key, label] of tabs) {
    await step(`the builder tab «${key}» opens`, async () => {
      await page.locator('[data-crm-tab]', { hasText: say(label) }).first().click({ timeout: 60000 })
      await settle(page)
      await shoot(page, `03-builder-tab-${key}`)
    })
  }

  await step('a reward is created from an example', async () => {
    try {
      await page.locator('[data-crm-tab]', { hasText: say('slice2.loyaltyBuilder.tabRewards') }).first().click({ timeout: 60000 })
      await page.getByRole('button', { name: say('slice2.loyaltyRewards.newReward') }).first().click({ timeout: 60000 })
      await page.getByRole('button', { name: say('slice2.loyaltyRewards.examples.freeCoffee') }).click({ timeout: 60000 })
      await shoot(page, '04-reward-form')
      await page.getByRole('button', { name: say('slice2.common.save') }).last().click()
      await page.getByText(say('slice2.loyaltyRewards.examples.freeCoffee')).first().waitFor({ timeout: 60000 })
    } catch (error) {
      uiFallback('a reward is created from an example', error)
      const made = await api('/api/v1/loyalty-rewards', { method: 'POST', body: { name: 'Pulsuz qəhvə', pointsCost: 50, isActive: true } })
      assert.ok(made.status < 300, JSON.stringify(made.json))
    }
    const rewards = (await api('/api/v1/loyalty-rewards')).json?.rewards ?? []
    assert.ok(rewards.length >= 1, 'no reward')
    state.reward = rewards[0]
    observe('reward', `«${state.reward.name}» for ${state.reward.pointsCost} points`)
    await settle(page)
    await shoot(page, '05-rewards-list')
  })

  await step('the member portal is switched on from the builder', async () => {
    const toggle = page.getByRole('switch', { name: say('slice2.loyaltyBuilder.memberPortalTitle') })
    try {
      await page.locator('[data-crm-tab]', { hasText: say('slice2.loyaltyBuilder.tabOverview') }).first().click({ timeout: 60000 })
      await toggle.waitFor({ timeout: 60000 })
      if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click()
      await page.waitForFunction(() => true, null, { timeout: 2000 })
    } catch (error) {
      uiFallback('the member portal is switched on from the builder', error)
    }
    let settings = (await api('/api/v1/loyalty-settings')).json
    if (!settings?.memberPortalEnabled) {
      const put = await api('/api/v1/loyalty-settings', { method: 'PUT', body: { memberPortalEnabled: true } })
      assert.ok(put.status < 300, JSON.stringify(put.json))
      settings = (await api('/api/v1/loyalty-settings')).json
    }
    assert.equal(settings.memberPortalEnabled, true)
    await settle(page)
    await shoot(page, '06-builder-ready')
  })

  await step("the card's protection is on by default, and the builder says what it does", async () => {
    const guardSettings = (await api('/api/v1/loyalty-accounts/till/settings')).json?.data
    assert.equal(guardSettings?.rewardCode, true, JSON.stringify(guardSettings))
    assert.equal(guardSettings?.mayChange, true)
    const card = page.locator('[data-testid=loyalty-guard-card]')
    await card.waitFor({ timeout: 60000 })
    await card.scrollIntoViewIfNeeded()
    assert.equal(await card.getByRole('switch').getAttribute('aria-checked'), 'true')
    await shoot(page, '06b-builder-card-protection')
    observe('protection', `«${say('slice2.loyaltyGuard.switchLabel')}» is on for a new company; a code can be sent from this server: ${guardSettings.codeAvailable ? 'yes' : 'no (no WhatsApp sender in this environment)'}; staff credits per card in 24 hours: ${guardSettings.awardLimit}`)
  })

  await step('the customer gets the card themselves: the administrator opens the join link, the phone shows it', async () => {
    const before = (await api('/api/v1/loyalty-accounts/join/settings')).json?.data
    assert.equal(before?.enabled, false, `the join link must be closed for a new company: ${JSON.stringify(before)}`)
    assert.match(before?.url ?? '', /\/k\/join\/[^/]+$/)
    const path = new URL(before.url).pathname
    const phone = await newContext({ viewport: PHONE, isMobile: true, hasTouch: true })
    const join = watch(await phone.newPage())
    // Closed: the printed QR opens nothing.
    await join.goto(path, { timeout: 180000 })
    await join.locator('[data-testid=loyalty-join-gone]').waitFor({ timeout: 120000 })

    const card = page.locator('[data-testid=loyalty-join-card]')
    await card.waitFor({ timeout: 60000 })
    await card.scrollIntoViewIfNeeded()
    await card.locator('[data-testid=loyalty-join-switch]').click()
    await card.locator('[data-testid=loyalty-join-url]').waitFor({ timeout: 60000 })
    assert.equal((await card.locator('[data-testid=loyalty-join-url]').innerText()).trim(), before.url)
    await shoot(page, '06c-builder-join-link')

    await join.goto(path, { timeout: 180000 })
    await join.locator('[data-testid=loyalty-join]').waitFor({ timeout: 120000 })
    await settle(join)
    await join.screenshot({ path: `${OUT}/06d-join-page-iphone.png` })
    const after = (await api('/api/v1/loyalty-accounts/join/settings')).json?.data
    if (after?.codeAvailable) {
      await join.locator('[data-testid=join-name]').fill('Səbinə')
      await join.locator('[data-testid=join-phone]').fill('050 765 43 21')
      await join.locator('[data-testid=join-send]').click()
      await join.locator('[data-testid=join-code-step], [data-testid=join-error]').first().waitFor({ timeout: 60000 })
      observe('self-join', 'a code was asked from the join page on this server')
    } else {
      // This environment has no WhatsApp sender: the page says so before anyone types, and sends nothing.
      await join.locator('[data-testid=join-unavailable]').waitFor({ timeout: 60000 })
      assert.equal(await join.locator('[data-testid=join-send]').isDisabled(), true)
      observe('self-join', 'no WhatsApp sender here: the join page says a code cannot be sent and its button is off')
    }
    await phone.close()
  })

  // ── the till ───────────────────────────────────────────────────────────
  await step('the POS finds a customer by phone number (what a cashier would try first)', async () => {
    await page.goto('/loyalty/pos', { timeout: 180000 })
    await page.locator('#till-find').waitFor({ timeout: 180000 })
    await settle(page)
    await shoot(page, '07-pos-empty')
    // The number as a person says it and as the card stores it — both find the same customer.
    for (const typed of ['0501234567', '+994501234567', '050 123 45 67', '(050) 123-45-67', '050.123.45.67']) {
      const found = await api('/api/v1/loyalty-accounts/resolve', { method: 'POST', body: { code: typed } })
      assert.equal(found.status, 200, `«${typed}» → ${found.status} ${JSON.stringify(found.json)}`)
      assert.equal(found.json.member.contactId, f.regular.id, `«${typed}» found another customer`)
    }
    // A part of a number finds nobody: the till is not a phone book.
    for (const typed of ['1234567', '050123', '994501234']) {
      const miss = await api('/api/v1/loyalty-accounts/resolve', { method: 'POST', body: { code: typed } })
      assert.notEqual(miss.status, 200, `a part of a phone «${typed}» found a customer`)
    }
    const other = await api('/api/v1/loyalty-accounts/resolve', { method: 'POST', body: { code: '055 111 22 33' } })
    assert.equal(other.json?.member?.contactId, f.newcomer.id)
    const byNumber = await api('/api/v1/loyalty-accounts/resolve', { method: 'POST', body: { code: memberNumber(f.regular.id) } })
    assert.equal(byNumber.json?.member?.contactId, f.regular.id, 'the member number no longer finds the customer')
    observe('POS lookup', 'the whole phone number finds the customer in any spelling; a part of it finds nobody')
  })

  await step('the POS records a purchase for a customer found by phone', async () => {
    const code = '050 123 45 67'
    try {
      // «Касса делает всё» (2026-12-07): the cashier types the bill only; the summary is the server's quote.
      await page.locator('#till-find').fill(code)
      await page.getByRole('button', { name: say('slice2.loyaltyTill.find'), exact: true }).click()
      await page.locator('[data-testid=till-member]').getByText(f.regular.fullName).first().waitFor({ timeout: 60000 })
      await page.locator('#till-amount').fill('120')
      await page.locator('[data-testid=till-earn]', { hasText: '+' }).waitFor({ timeout: 30000 })
      await settle(page)
      await shoot(page, '08-pos-member-found')
      observe('POS redeem', (await page.locator('[data-testid=till-tab-reward]').count()) > 0 ? 'the POS screen has a «hand over a reward» tab beside the purchase' : 'the POS screen offers no way to give a reward at the till')
      // No «points by hand» at the till: only the bill.
      await page.locator('[data-testid=till-commit]').click()
      await page.locator('[data-testid=till-done]').waitFor({ timeout: 60000 })
      await settle(page)
      await shoot(page, '09-pos-awarded')
      observe('POS purchase', `after «Провести»: ${(await page.locator('[data-testid=till-done]').innerText()).replace(/\s+/g, ' ').slice(0, 160)}`)
    } catch (error) {
      uiFallback('the POS records a purchase for a customer found by phone', error)
      // The screen may have credited it already: never credit the same purchase twice.
      const made = (await api(`/api/v1/loyalty-accounts?q=${encodeURIComponent('Aynur')}`)).json?.members ?? []
      if (!made.some((a) => a.contactId === f.regular.id && a.points > 0)) {
        const award = await api('/api/v1/loyalty-accounts/award', { method: 'POST', body: { contactId: f.regular.id, purchaseAmount: 120 } })
        assert.ok(award.status < 300, JSON.stringify(award.json))
      }
    }
    const accounts = (await api(`/api/v1/loyalty-accounts?q=${encodeURIComponent('Aynur')}`)).json
    const account = (accounts?.members ?? []).find((a) => a.contactId === f.regular.id)
    assert.ok(account, 'the award made no loyalty account')
    state.accountId = account.id
    assert.ok(account.points > 0, `no points after the award: ${JSON.stringify(account)}`)
    observe('enrolment', `the customer became a member only at the first award at the till (account created then); balance now ${account.points}`)
    // The till sent the amount, not the points: the server worked them out and kept what was paid.
    const db = await adminDb()
    try {
      const rows = await db.loyaltyTransaction.findMany({ where: { loyaltyAccountId: account.id, type: 'earn' }, select: { delta: true, reason: true, purchaseAmount: true, purchaseCurrency: true, createdBy: true } })
      assert.equal(rows.length, 1, JSON.stringify(rows))
      assert.equal(Number(rows[0].purchaseAmount), 120, JSON.stringify(rows[0]))
      assert.ok(rows[0].purchaseCurrency && rows[0].createdBy, JSON.stringify(rows[0]))
      observe('purchase', `the purchase is kept on the operation: ${Number(rows[0].purchaseAmount)} ${rows[0].purchaseCurrency} → ${rows[0].delta} points, by the cashier's account`)
      // The screen records a till purchase (the API fallback above credits by the old route and makes none).
      const purchases = await db.loyaltyTillPurchase.findMany({ where: { loyaltyAccountId: account.id }, select: { amount: true, paidAmount: true, pointsEarned: true, cancelledAt: true } })
      if (purchases.length) {
        assert.equal(purchases.length, 1, JSON.stringify(purchases))
        assert.equal(Number(purchases[0].paidAmount), 120, JSON.stringify(purchases[0]))
        assert.equal(purchases[0].pointsEarned, rows[0].delta, JSON.stringify(purchases[0]))
      }
    } finally {
      await db.$disconnect()
    }
    // Points by hand need a reason even from an administrator.
    const byHand = await api('/api/v1/loyalty-accounts/award', { method: 'POST', body: { contactId: f.regular.id, points: 500 } })
    assert.equal(byHand.status, 400, JSON.stringify(byHand.json))
    assert.equal(byHand.json?.code, 'REASON_REQUIRED')
    return { points: account.points }
  })

  await step("the member's page in the CRM", async () => {
    await page.goto(`/loyalty/accounts/${state.accountId}`, { timeout: 180000 })
    await page.getByText(f.regular.fullName).first().waitFor({ timeout: 180000 })
    await settle(page)
    await shoot(page, '10-member-page')
    const card = await api(`/api/v1/loyalty-accounts/${state.accountId}/whatsapp-card`)
    assert.equal(card.status, 200, JSON.stringify(card.json))
    state.cardLink = card.json?.link ?? card.json?.data?.link
    assert.ok(state.cardLink, `no card link: ${JSON.stringify(card.json)}`)
  })

  // ── the customer ───────────────────────────────────────────────────────
  await step('the customer opens their card by link on a phone', async () => {
    const phone = await newContext({ viewport: PHONE, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' })
    const card = watch(await phone.newPage())
    await card.goto(new URL(state.cardLink).pathname, { timeout: 180000 })
    await card.getByText(f.regular.fullName.split(' ')[0]).first().waitFor({ timeout: 180000 })
    await settle(card)
    await card.screenshot({ path: `${OUT}/11-card-by-link-iphone-first-screen.png` })
    await shoot(card, '11-card-by-link')
    const facts = await card.evaluate(() => ({
      text: document.body.innerText,
      qr: document.querySelectorAll('svg, canvas, img').length,
      wallet: [...document.querySelectorAll('a, button, img')].filter((el) => /wallet|pkpass|pay\.google|add to|cüzdan|кошел/i.test(`${el.textContent} ${el.getAttribute('href') || ''} ${el.getAttribute('alt') || ''}`)).length,
      install: !!document.querySelector('link[rel="manifest"]'),
    }))
    observe('wallet', facts.wallet ? `the card page has ${facts.wallet} wallet button(s)` : 'the card page has no «Add to Apple Wallet» / «Save to Google Wallet» button — the card lives only as a web page')
    observe('card page', `images/svg on the card: ${facts.qr}; web-app manifest linked: ${facts.install}`)
    const pkpass = await phone.request.get(`/api/v1/public/loyalty-card/${new URL(state.cardLink).pathname.split('/').pop()}/pass`, { timeout: 60000, failOnStatusCode: false })
    observe('wallet', `an Apple pass for the card (…/pass) answers HTTP ${pkpass.status()}`)
    await phone.close()
  })

  await step('a stranger cannot join the program on their own', async () => {
    const db = await adminDb()
    const before = await db.contact.count({ where: { organizationId: f.org.id } })
    const stranger = await newContext({ viewport: PHONE, isMobile: true, hasTouch: true })
    const register = await stranger.request.post('/api/v1/public/portal-auth/register', { timeout: 60000, failOnStatusCode: false,
      data: { email: `new-${f.slug}@example.invalid`, organizationSlug: f.slug } })
    const after = await db.contact.count({ where: { organizationId: f.org.id } })
    const joinPages = []
    for (const path of [`/join/${f.slug}`, `/loyalty/join/${f.slug}`, `/k/join/${f.slug}`]) {
      const r = await stranger.request.get(path, { timeout: 60000, failOnStatusCode: false, maxRedirects: 0 })
      joinPages.push(`${path.replace(f.slug, '<slug>')} → ${r.status()}`)
    }
    await stranger.close()
    await db.$disconnect()
    observe('self-join', `portal «register» for an unknown e-mail → HTTP ${register.status()}, contacts ${before} → ${after}; join pages: ${joinPages.join(', ')}`)
  })

  const portal = await newContext()
  const portalPage = watch(await portal.newPage())
  await step('the customer logs in to the portal and sees the loyalty tab', async () => {
    await portalPage.goto('/portal/login', { timeout: 180000 })
    await portalPage.locator('input[type=email]').fill(f.regular.email)
    await portalPage.locator('input[type=password]').fill(f.password)
    await portalPage.getByRole('button', { name: say('portal.signIn') }).click()
    await portalPage.waitForURL(/\/portal\/(?!login)/, { timeout: 120000 })
    await portalPage.goto('/portal/loyalty', { timeout: 180000 })
    await portalPage.getByText(say('portal.loyalty.balance')).first().waitFor({ timeout: 180000 })
    await settle(portalPage)
    await shoot(portalPage, '12-portal-loyalty')
  })

  await step('the customer spends points on the reward in the portal', async () => {
    const before = (await api(`/api/v1/loyalty-accounts/${state.accountId}`)).json
    const pointsBefore = before?.account?.points
    portalPage.once('dialog', (dialog) => dialog.accept())
    await portalPage.getByRole('button', { name: say('portal.loyalty.redeemBtn') }).first().click({ timeout: 60000 })
    await portalPage.getByText(say('portal.loyalty.redeemOk').replace('«{name}»', '').trim().replace(' 🎉', '')).first().waitFor({ timeout: 60000 })
      .catch(async () => { await portalPage.getByText('🎉').first().waitFor({ timeout: 30000 }) })
    await settle(portalPage)
    await shoot(portalPage, '13-portal-redeemed')
    const after = (await api(`/api/v1/loyalty-accounts/${state.accountId}`)).json
    const pointsAfter = after?.account?.points
    assert.equal(pointsAfter, pointsBefore - state.reward.pointsCost, `points ${pointsBefore} → ${pointsAfter}`)
    state.pointsAfterClaim = pointsAfter
    // The claim waits for the till — it is not «fulfilled» behind the cashier's back any more.
    await portalPage.locator('[data-testid=portal-loyalty-waiting]').waitFor({ timeout: 60000 })
    await shoot(portalPage, '13a-portal-reward-waits')
    const tillView = (await api(`/api/v1/loyalty-accounts/till?contactId=${f.regular.id}`)).json
    assert.equal(tillView?.waiting?.length, 1, JSON.stringify(tillView?.waiting))
    state.waitingId = tillView.waiting[0].id
    observe('redeem', `the portal took ${state.reward.pointsCost} points (${pointsBefore} → ${pointsAfter}) and the reward now WAITS for the till: the cashier sees it on the customer`)
  })

  await step('the cashier finds the customer and hands the waiting reward over', async () => {
    const guardView = (await api(`/api/v1/loyalty-accounts/till?contactId=${f.regular.id}`)).json?.guard
    // Without the customer's code nobody but an administrator hands it over — asked straight of the server.
    const noCode = await api('/api/v1/loyalty-accounts/till/issue', { method: 'POST', body: { contactId: f.regular.id, redemptionId: state.waitingId } })
    assert.equal(noCode.status, 400, JSON.stringify(noCode.json))
    assert.equal(noCode.json?.code, 'CODE_REQUIRED')
    const guessed = await api('/api/v1/loyalty-accounts/till/issue', { method: 'POST', body: { contactId: f.regular.id, redemptionId: state.waitingId, code: '000000' } })
    assert.equal(guessed.status, 422, JSON.stringify(guessed.json))
    try {
      await page.goto('/loyalty/pos', { timeout: 180000 })
      await page.locator('#till-find').fill('050 123 45 67')
      await page.getByRole('button', { name: say('slice2.loyaltyTill.find'), exact: true }).click()
      await page.locator('[data-testid=till-tab-reward]').click({ timeout: 60000 })
      const waiting = page.locator('[data-testid=till-waiting]')
      await waiting.waitFor({ timeout: 60000 })
      await settle(page)
      await shoot(page, '13b-pos-reward-waiting')
      await waiting.getByRole('button', { name: say('slice2.loyaltyPos.rewardGiveBtn'), exact: true }).click()
      if (guardView?.codeAvailable) {
        // A code went to the customer's WhatsApp; this run cannot read it, so the code step is only shown.
        await page.locator('[data-testid=till-code-step]').waitFor({ timeout: 60000 })
        await shoot(page, '13c-pos-code-step')
        await page.getByRole('button', { name: say('slice2.loyaltyPos.rewardWithoutCodeLink') }).click()
      }
      const noCodeBox = page.locator('[data-testid=till-no-code]')
      await noCodeBox.waitFor({ timeout: 60000 })
      await shoot(page, '13d-pos-no-code-administrator')
      await noCodeBox.getByRole('button', { name: say('slice2.loyaltyPos.rewardWithoutCodeBtn') }).click()
      await page.locator('[data-testid=till-reward-done]').waitFor({ timeout: 60000 })
      await settle(page)
      await shoot(page, '13e-pos-reward-handed-over')
    } catch (error) {
      uiFallback('the cashier finds the customer and hands the waiting reward over', error)
      const still = (await api(`/api/v1/loyalty-accounts/till?contactId=${f.regular.id}`)).json
      if (still?.waiting?.length) {
        const handed = await api('/api/v1/loyalty-accounts/till/issue', { method: 'POST', body: { contactId: f.regular.id, redemptionId: state.waitingId, withoutCode: true } })
        assert.ok(handed.status < 300, JSON.stringify(handed.json))
      }
    }
    const after = (await api(`/api/v1/loyalty-accounts/till?contactId=${f.regular.id}`)).json
    assert.equal(after?.waiting?.length, 0, JSON.stringify(after?.waiting))
    // The points were spent when the reward was claimed — not a second time at the till.
    assert.equal(after?.points, state.pointsAfterClaim, `points ${state.pointsAfterClaim} → ${after?.points}`)
    const db = await adminDb()
    try {
      const claim = await db.loyaltyRedemption.findUnique({ where: { id: state.waitingId }, select: { status: true, origin: true, issuedBy: true, confirmation: true } })
      assert.deepEqual({ status: claim?.status, origin: claim?.origin, confirmation: claim?.confirmation }, { status: 'fulfilled', origin: 'portal', confirmation: 'admin' })
      assert.ok(claim?.issuedBy, 'the hand-over does not say who did it')
    } finally {
      await db.$disconnect()
    }
    observe('till reward', `a reward is handed over at the till with the code sent to the customer's WhatsApp (${guardView?.phone ?? 'no number'}); in this run no code could be delivered, so the administrator handed it over without one — recorded as «admin» with their name; without a code the server refuses (HTTP 400), a guessed code too (HTTP 422)`)
  })

  await step('the redemption is visible to staff on the member page', async () => {
    await page.goto(`/loyalty/accounts/${state.accountId}`, { timeout: 180000 })
    await page.getByText(f.regular.fullName).first().waitFor({ timeout: 180000 })
    await settle(page)
    await shoot(page, '14-member-page-after-redeem')
  })

  await step('the program dashboard says in words what the till did', async () => {
    await page.goto('/loyalty/dashboard', { timeout: 180000 })
    const sentence = page.locator('[data-testid=loyalty-panel-sentence]')
    await sentence.waitFor({ timeout: 120000 })
    await settle(page)
    await shoot(page, '15-dashboard')
    const summary = (await api('/api/v1/loyalty-overview/summary?days=30')).json?.data
    assert.ok(summary, 'no dashboard summary')
    // The customer came with the card at the till earlier in this run, and the reward from the portal was handed over.
    assert.ok(summary.came.now >= 1, `nobody counted as came: ${JSON.stringify(summary.came)}`)
    assert.ok(summary.rewards.now >= 1, `no reward counted: ${JSON.stringify(summary.rewards)}`)
    assert.ok(summary.sales.now.some((figure) => figure.amount >= 120), `the purchase of 120 is not in the sales: ${JSON.stringify(summary.sales)}`)
    assert.match(await sentence.innerText(), /\d/)
    await page.locator('[data-testid=loyalty-tab-detail]').click()
    await page.locator('[data-detail-id=loyalty-kpis]').waitFor({ timeout: 60000 })
    await shoot(page, '15b-dashboard-points-detail')
  })

  await step('the standalone pages still open', async () => {
    for (const path of ['/loyalty/tiers', '/loyalty/earn-rules', '/loyalty/promo-codes']) {
      await page.goto(path, { timeout: 180000 })
      await settle(page)
      await shoot(page, `16-page${path.replace(/\//g, '-')}`)
    }
  })

  await step('no English is left on an Azerbaijani screen, and nothing is cut by a phone\'s edge', async () => {
    const english = screens.filter((s) => s.desktop?.english?.length).map((s) => `${s.name}: ${s.desktop.english.join(', ')}`)
    const cut = screens.filter((s) => s.phone?.sticking?.length).map((s) => `${s.name}: ${s.phone.sticking.join('; ')}`)
    assert.deepEqual(english, [], 'English words on Azerbaijani screens')
    assert.deepEqual(cut, [], 'cut by the right edge on a phone')
  })

  await browser.close()
  report()
  process.exit(failed ? 1 : 0)
}

function report() {
  const findings = screens.flatMap((s) => ['desktop', 'phone'].flatMap((w) => {
    const m = s[w]
    if (!m) return []
    const out = []
    if (m.sideways > 0) out.push(`${s.name} · ${w}: the page scrolls sideways by ${m.sideways}px`)
    if (m.sticking.length) out.push(`${s.name} · ${w}: cut by the right edge — ${m.sticking.join('; ')}`)
    if (m.rawKeys.length) out.push(`${s.name} · ${w}: raw translation keys on screen — ${m.rawKeys.join(', ')}`)
    if (m.truncated.length) out.push(`${s.name} · ${w}: text cut off in — ${m.truncated.join(' | ')}`)
    if (w === 'desktop' && m.english.length) out.push(`${s.name}: English words on an Azerbaijani screen — ${m.english.join(', ')}`)
    return out
  }))
  const lines = [
    '# Loyalty E2E and UI audit',
    '',
    `Steps: ${results.filter((r) => r.ok).length} passed, ${results.filter((r) => !r.ok).length} failed.`,
    '',
    ...results.map((r) => `- ${r.ok ? '✅' : '❌'} ${r.name}${r.ok ? '' : ` — ${r.error}`}`),
    '',
    `## What the product does today (${observations.length})`,
    '',
    ...observations.map((o) => `- **${o.topic}**: ${o.fact}`),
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
  writeFileSync(`${OUT}/audit.json`, `${JSON.stringify({ results, observations, screens, consoleErrors, serverErrors }, null, 2)}\n`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`)
  console.log(lines.join('\n'))
}

if (process.argv[2] === 'prepare') prepare()
else main().catch((error) => { console.error(error); try { report() } catch { /* nothing to report */ } process.exit(1) })
