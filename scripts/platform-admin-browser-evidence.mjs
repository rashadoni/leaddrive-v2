/**
 * The platform administration's own sign-in, in a real browser, as its one administrator will go through
 * it (owner, 2026-12-14: «Да, делай»; src/lib/platform-admin). Only in GitHub Actions, on a disposable
 * Postgres (.github/workflows/platform-admin-e2e.yml): every person and password is made up.
 *
 *   node scripts/platform-admin-browser-evidence.mjs prepare   restricted app role + tenant RLS
 *   node scripts/platform-admin-browser-evidence.mjs           seed and walk the path
 *
 * The finger is Chrome's own virtual authenticator, so the browser's rules about which address may ask
 * for which passkey are the real ones. The path: the old administration → «Настроить вход отпечатком» →
 * the code from the letter → the finger → paper codes → the phone → a sign-in with each → the old
 * password switched off → the CRM session of the same person no longer opens the administration → into a
 * client's CRM with a reason and back → the Mac is lost and the phone cuts it off → everything is lost and paper lets a new Mac in.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { chromium } from 'playwright'
import { makeRlsTestPrisma } from './_rls.mjs'

const NAME = 'platform_admin_e2e'
const OUT = process.env.PLATFORM_E2E_OUTPUT || 'artifacts/platform-admin-e2e'
const CRM = process.env.PLATFORM_E2E_BASE_URL
const ADMIN = process.env.PLATFORM_ADMIN_ORIGIN
const WAIT = { timeout: 180000 }

function guard() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'GitHub Actions only')
  assert.equal(process.env.PLATFORM_E2E, '1')
  assert.notEqual(process.env.NODE_ENV, 'production')
  const [admin, app] = [process.env.ADMIN_DATABASE_URL, process.env.DATABASE_URL].map((value) => new URL(value))
  for (const url of [admin, app]) {
    assert.ok(['localhost', '127.0.0.1'].includes(url.hostname), 'loopback database only')
    assert.equal(url.pathname, `/${NAME}`)
  }
  assert.equal(app.username, NAME)
  return admin.href
}

function prepare() {
  const adminURL = guard()
  const password = process.env.PLATFORM_E2E_DATABASE_PASSWORD
  assert.match(password ?? '', /^[a-f0-9]{48}$/)
  execFileSync('psql', [adminURL, '-X', '-q', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'pipe', 'pipe'], input: `
    CREATE ROLE ${NAME} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    DROP TABLE platform_visits, platform_sign_in_steps, platform_recovery_codes, platform_sessions, platform_passkeys, platform_admins, platform_events CASCADE;
    ALTER TABLE users DROP COLUMN "platformSupport";
    ${['20270214090000_platform_admin_sign_in', '20270214100000_platform_visits'].map((name) => readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8')).join('\n')}
    GRANT USAGE ON SCHEMA public TO ${NAME}; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${NAME};
    GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ${NAME};
    DO $$ DECLARE t record; BEGIN FOR t IN SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attname='organizationId' AND NOT a.attisdropped AND NOT c.relrowsecurity LOOP
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.relname);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t.relname);
      EXECUTE format('CREATE POLICY e2e_tenant ON public.%I USING ("organizationId"=current_setting(''app.org_id'',true) OR current_setting(''app.rls_bypass'',true)=''on'') WITH CHECK ("organizationId"=current_setting(''app.org_id'',true) OR current_setting(''app.rls_bypass'',true)=''on'')',t.relname);
    END LOOP; END $$;` })
}

const codeFromMail = () => {
  const letters = readFileSync(process.env.MAIL_TO_FILE, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const code = letters.map((letter) => /letter-spacing:\s*4px[^>]*>(\d{6})</.exec(letter.html)?.[1]).filter(Boolean).at(-1)
  assert.ok(code, 'no letter carried a code')
  return code
}

/** A browser on a device whose owner always gives the finger. `keys` — what the device already holds. */
async function device(browser, { transport = 'internal', keys = [], viewport = { width: 1440, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, locale: 'ru-RU' })
  await context.addCookies([CRM, ADMIN].map((url) => ({ name: 'NEXT_LOCALE', value: 'ru', url })))
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') console.log(`browser: ${message.text().slice(0, 300)}`) })
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const add = async (kind) => (await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: kind, hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
  } })).authenticatorId
  const own = await add(transport)
  for (const credential of keys) await cdp.send('WebAuthn.addCredential', { authenticatorId: own, credential })
  const held = async (id = own) => (await cdp.send('WebAuthn.getCredentials', { authenticatorId: id })).credentials
  const drop = (id) => cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: id })
  return { context, page, errors, add, drop, held }
}

async function main() {
  const db = makeRlsTestPrisma(guard())
  mkdirSync(OUT, { recursive: true })
  await db.$executeRaw`SELECT set_config('app.rls_bypass', 'on', false)`
  const password = `Fixture!${randomUUID()}`
  const org = await db.organization.create({ data: { name: 'LeadDrive Test', slug: 'platform-e2e', plan: 'enterprise', settings: { language: 'ru' } } })
  const client = await db.organization.create({ data: { name: 'Nümunə müştəri', slug: 'platform-e2e-client', plan: 'enterprise', features: ['crm', 'sales'], modules: { crm: true, sales: true } } })
  const owner = await db.user.create({ data: { organizationId: org.id, email: 'owner@example.test', name: 'Администратор', role: 'superadmin', passwordHash: await bcrypt.hash(password, 4) } })

  const browser = await chromium.launch()
  let shots = 0
  const shot = async (page, name) => {
    await page.waitForTimeout(400)
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(wide <= 0, `${name}: the page is ${wide}px wider than the screen`)
    await page.screenshot({ path: `${OUT}/${String(++shots).padStart(2, '0')}-${name}.png`, fullPage: true })
  }
  const press = (page, name) => page.getByRole('button', { name, exact: true }).click(WAIT)
  const heading = (page, name) => page.getByRole('heading', { name }).waitFor(WAIT)
  const typeMailCode = async (page) => {
    await page.getByLabel('Код из письма').waitFor(WAIT)
    await page.getByLabel('Код из письма').fill(codeFromMail())
    await press(page, 'Продолжить')
  }
  // Letters keep half a minute between them; the test does not wait it out.
  const minutePasses = () => db.platformSignInStep.updateMany({ data: { mailSentAt: new Date(Date.now() - 2 * 3600_000) } })
  const crmLogin = async (context) => {
    const { csrfToken } = await (await context.request.get(`${CRM}/api/auth/csrf`, WAIT)).json()
    await context.request.post(`${CRM}/api/auth/callback/credentials`, { ...WAIT, form: { csrfToken, email: owner.email, password, organizationSlug: org.slug, json: 'true', callbackUrl: CRM } })
  }

  try {
    // Nobody has a device yet: the address itself asks for the administrator's password, and for no company.
    const newcomer = await device(browser)
    await newcomer.page.goto(`${ADMIN}/`, WAIT)
    await heading(newcomer.page, 'Первый вход в управление')
    await shot(newcomer.page, 'first-sign-in')
    await newcomer.page.getByLabel('Почта').fill(owner.email)
    await newcomer.page.getByLabel('Пароль').fill(password)
    await press(newcomer.page, 'Продолжить')
    await typeMailCode(newcomer.page)
    await heading(newcomer.page, 'Теперь палец')
    assert.deepEqual(newcomer.errors, [])
    await newcomer.context.close()
    await minutePasses()

    // The old administration offers the new way; its link leads to the other address.
    const mac = await device(browser)
    await crmLogin(mac.context)
    await mac.page.goto(`${CRM}/admin`, WAIT)
    await shot(mac.page, 'old-administration')
    await press(mac.page, 'Настроить вход отпечатком')
    await mac.page.waitForURL(`${ADMIN}/setup`, WAIT)
    await press(mac.page, 'Отправить код на почту')
    await typeMailCode(mac.page)
    await heading(mac.page, 'Теперь палец')
    await shot(mac.page, 'first-finger')
    await press(mac.page, 'Приложить палец')
    await mac.page.waitForURL(`${ADMIN}/admin/devices`, WAIT)
    await heading(mac.page, 'Устройства')
    await shot(mac.page, 'devices-first')

    // Paper.
    await press(mac.page, 'Сделать коды')
    await heading(mac.page, 'Запишите эти коды на бумагу')
    const paper = await mac.page.locator('ol li').allTextContents()
    assert.equal(paper.length, 8)
    await press(mac.page, 'Я записал коды')

    // The phone, by the square code: a roaming authenticator next to the Mac's own.
    const phoneKey = await mac.add('hybrid')
    await minutePasses()
    await press(mac.page, 'Добавить телефон')
    await typeMailCode(mac.page)
    await press(mac.page, 'Показать код для телефона')
    await mac.page.getByText('Телефон', { exact: true }).waitFor(WAIT)
    await shot(mac.page, 'devices-two')
    // The phone goes back into the pocket: from here the Mac has only its own key.
    const inThePhone = await mac.held(phoneKey)
    await mac.drop(phoneKey)
    assert.ok(await mac.page.getByRole('button', { name: 'Выключить прежний вход' }).isDisabled(), 'the password must not close before both devices signed in')

    // Each signs in on its own.
    await press(mac.page, 'Выйти')
    await mac.page.waitForURL(`${ADMIN}/sign-in`, WAIT)
    await shot(mac.page, 'sign-in')
    await press(mac.page, 'Войти отпечатком')
    await mac.page.waitForURL(`${ADMIN}/admin`, WAIT)
    const phone = await device(browser, { keys: inThePhone, viewport: { width: 390, height: 844 } })
    await phone.page.goto(`${ADMIN}/`, WAIT)
    await phone.page.waitForURL(`${ADMIN}/sign-in`, WAIT)
    await shot(phone.page, 'phone-sign-in')
    await press(phone.page, 'Войти отпечатком')
    await phone.page.waitForURL(`${ADMIN}/admin`, WAIT)
    await phone.page.goto(`${ADMIN}/admin/devices`, WAIT)
    await heading(phone.page, 'Устройства')
    await shot(phone.page, 'phone-devices')

    // The old password closes; the same person's CRM is an ordinary administrator's from then on.
    await phone.page.getByRole('button', { name: 'Выключить прежний вход' }).click(WAIT)
    await phone.page.getByText('Прежний вход по паролю: выключен').waitFor(WAIT)
    const thief = await device(browser)
    await crmLogin(thief.context)
    assert.equal((await thief.context.request.get(`${CRM}/api/v1/admin/tenants`, WAIT)).status(), 403)
    await thief.page.goto(`${CRM}/admin`, WAIT)
    assert.ok(!new URL(thief.page.url()).pathname.startsWith('/admin'), 'the password still opens the administration')
    assert.equal((await thief.context.request.get(`${ADMIN}/api/v1/admin/tenants`, WAIT)).status(), 401, 'a CRM session means nothing on the new address')

    // The administration works from the new address, and the CRM is not there.
    await mac.page.goto(`${ADMIN}/admin/tenants`, WAIT)
    await mac.page.getByText('Nümunə müştəri').first().waitFor(WAIT)
    await shot(mac.page, 'tenants')
    assert.equal((await mac.page.goto(`${ADMIN}/contacts`, WAIT)).status(), 404)

    // Into the client's CRM with a reason, under the strip, and back.
    await mac.page.goto(`${ADMIN}/admin/tenants/${client.id}`, WAIT)
    await press(mac.page, 'Открыть CRM')
    await mac.page.getByRole('button', { name: 'Клиент попросил помочь' }).waitFor(WAIT)
    await shot(mac.page, 'why')
    await press(mac.page, 'Клиент попросил помочь')
    const strip = mac.page.getByTestId('platform-visit-strip')
    await strip.waitFor(WAIT)
    assert.equal(new URL(mac.page.url()).origin, CRM)
    assert.match(await strip.innerText(), /«Nümunə müştəri» · ещё (30|29|28|27) мин/)
    await mac.page.goto(`${CRM}/settings/users`, WAIT)
    await strip.waitFor(WAIT)
    await shot(mac.page, 'client-crm')
    const inside = async () => (await (await mac.context.request.get(`${CRM}/api/auth/session`, WAIT)).json())?.user
    assert.equal((await inside()).organizationId, client.id)
    assert.equal((await inside()).role, 'admin')
    assert.equal((await mac.context.request.get(`${CRM}/api/v1/admin/tenants`, WAIT)).status(), 403, 'inside a client there is no administration')
    await strip.getByRole('button', { name: 'Выйти от клиента' }).click(WAIT)
    await mac.page.waitForURL(`${ADMIN}/**`, WAIT)
    assert.equal(await inside(), undefined)
    // localhost and admin.localhost are two sites to the browser, so the strict cookie stayed behind on that
    // jump; the two real addresses are one site. He is still in: the page opens without a finger.
    await mac.page.goto(`${ADMIN}/admin/tenants/${client.id}`, WAIT)
    assert.equal(new URL(mac.page.url()).pathname, `/admin/tenants/${client.id}`)
    await mac.page.goto(`${ADMIN}/admin/devices`, WAIT)
    await heading(mac.page, 'Устройства')

    // The Mac is lost: the phone cuts it off, and what it had open stops answering.
    await phone.page.reload(WAIT)
    await phone.page.getByRole('button', { name: 'Отключить', exact: true }).first().click(WAIT)
    await press(phone.page, 'Да, отключить')
    await phone.page.getByText(/^(Mac|Linux|Windows) ·/).first().waitFor({ state: 'detached', ...WAIT })
    await mac.page.goto(`${ADMIN}/admin/tenants`, WAIT)
    await mac.page.waitForURL(/\/sign-in/, WAIT)
    await press(mac.page, 'Войти отпечатком')
    await mac.page.getByText(/отключено, войти с него нельзя|нет в списке/).waitFor(WAIT)
    await shot(mac.page, 'lost-mac-refused')

    // Everything is lost: the letter, then paper, then a finger on a new Mac.
    const fresh = await device(browser)
    await minutePasses()
    await fresh.page.goto(`${ADMIN}/sign-in`, WAIT)
    await press(fresh.page, 'Это новое устройство')
    await typeMailCode(fresh.page)
    await press(fresh.page, 'Ввести запасной код')
    await fresh.page.getByLabel('Запасной код').fill(paper[0])
    await shot(fresh.page, 'paper')
    await press(fresh.page, 'Войти по коду')
    await press(fresh.page, 'Приложить палец')
    await fresh.page.waitForURL(`${ADMIN}/admin/devices`, WAIT)
    await fresh.page.getByText('Осталось 7 из 8', { exact: false }).waitFor(WAIT)
    await phone.page.goto(`${ADMIN}/admin`, WAIT)
    await phone.page.waitForURL(/\/sign-in/, WAIT)
    await fresh.page.goto(`${ADMIN}/admin/journal`, WAIT)
    await fresh.page.getByText('Вход по запасному коду, осталось 7').waitFor(WAIT)
    await fresh.page.getByText('Открыта CRM «Nümunə müştəri»: Клиент попросил помочь').waitFor(WAIT)
    await shot(fresh.page, 'journal')

    for (const one of [mac, phone, fresh]) assert.deepEqual(one.errors, [])
    console.log(`platform sign-in: the whole path passed, ${shots} screens`)
  } catch (error) {
    for (const [index, context] of browser.contexts().entries()) {
      for (const page of context.pages()) await page.screenshot({ path: `${OUT}/failed-${index}.png`, fullPage: true }).catch(() => {})
    }
    throw error
  } finally {
    await browser.close()
    await db.$disconnect()
  }
}

if (process.argv[2] === 'prepare') prepare()
else {
  assert.ok(existsSync('package.json'))
  await main()
}
