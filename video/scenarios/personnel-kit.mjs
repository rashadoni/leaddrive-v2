/**
 * What the «Kadr uçotu» films share: presses that never fall on a random button, and the employee's phone
 * (scripts/help-video/time-phone) — LeadDrive Time itself, beside the CRM page, on the same company.
 */
import { lastCode, lastLink, phoneNumber, phoneOf } from "../../scripts/help-video/time-phone/phone.mjs";

export { lastCode, lastLink, phoneNumber, phoneOf };
export const tid = (id) => `[data-testid='${id}']`;
export const v = (az, ru, en) => ({ az, ru, en });
export const beat = (l, az, ru, en) => ({ az, ru, en })[l];
export const waitFor = (p, selector, ms = 12000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => console.log(`    ! waited for in vain: ${selector}`));
export const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
export const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center" }), null, { timeout: 4000 }).catch(() => {});
export const top = (p) => p.evaluate(() => { for (const el of [document.scrollingElement, document.querySelector("main")]) el?.scrollTo({ top: 0, behavior: "smooth" }); }).catch(() => {});
// h.click falls back to the middle of <main> when nothing matches: here that would press a random button.
const there = async (p, selector) => { if (await visible(p, selector)) return true; console.log(`    ! not on the screen: ${selector}`); return false; };
export const press = async (p, h, selector) => { await centre(p, selector); if (await there(p, selector)) await h.click([selector]); };
export const show = async (p, h, selector) => { await centre(p, selector); if (await there(p, selector)) await h.hover([selector]); };
export const type = async (p, h, selector, text) => { await centre(p, selector); if (await there(p, selector)) await h.fill([selector], text); };
/** A day field keeps its own writing on every computer: the value is put in, not typed. */
export const day = async (p, selector, value) => p.locator(selector).first().fill(value, { timeout: 4000 }).catch(() => console.log(`    ! the day did not go in: ${selector}`));

/** Today in the company, `n` days on. */
export const onDay = (n = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: process.env.GUIDE_TIMEZONE || "Asia/Baku" }).format(new Date(Date.now() + n * 86_400_000));

/** The first sign-in of an employee: the company's short name, the number, the code from WhatsApp, a password of their own. */
export const company = async (phone) => { await phone.type("tenant-input", "demo", 90); await phone.press("tenant-continue"); await phone.waitFor("login-code-phone"); };
export const askCode = async (phone, person) => { await phone.type("login-code-phone", phoneNumber(person).replace("+994", ""), 70); await phone.press("login-code-send"); await phone.waitFor("login-code-input"); };
export const code = async (phone, person, l) => {
  const digits = lastCode(person);
  if (!digits) return console.log(`    ! no code came to ${person}`);
  await phone.note({ app: "chat", title: "LeadDrive", body: beat(l, `${digits} təsdiq kodunuzdur.`, `${digits} — ваш код подтверждения.`, `${digits} is your verification code.`) });
};
export const password = async (phone, person) => {
  await phone.noteAway(); await phone.type("login-code-input", lastCode(person) ?? "", 90); await phone.press("login-code-confirm"); await phone.waitFor("login-code-newPassword", 6000);
  for (const field of ["newPassword", "repeatPassword"]) await phone.type(`login-code-${field}`, "Numune-2026!", 26);
};

// The stand answers on localhost; people read the address of the live CRM.
export async function kabinetAddress(p) {
  await waitFor(p, tid("attendance-kabinet-link"));
  await p.evaluate(() => { const a = document.querySelector("[data-testid='attendance-kabinet-link'] a"); if (a) a.textContent = a.textContent.replace(/^https?:\/\/[^/]+/, "https://app.leaddrivecrm.org"); }).catch(() => {});
}

/** A paper on the way: the WhatsApp message with its link, the paper itself on the phone, the name, the code, the signature. */
const INVITED = { // the words of src/lib/esign/signing-templates.ts, up to the button
  az: (paper) => `Salam! LeadDrive Demo sizə imzalamaq üçün sənəd göndərib: ${paper}. Sənədi açmaq və imzalamaq üçün düyməni basın.`,
  ru: (paper) => `Здравствуйте! LeadDrive Demo отправила вам документ на подпись: ${paper}. Чтобы открыть и подписать его, нажмите кнопку.`,
  en: (paper) => `Hello! LeadDrive Demo has sent you a document to sign: ${paper}. Tap the button to open and sign it.`,
};
export const invited = (phone, l, paper) => phone.note({ app: "chat", title: "LeadDrive", body: INVITED[l](paper) });
export const openPaper = async (phone, person) => { const link = lastLink(person); if (!link) return console.log(`    ! no link to sign came to ${person}`); await phone.browse(`/sign/${link}`); await phone.waitFor("sign-go"); };
export const signPaper = async (phone, person, l, name) => {
  await phone.press("sign-go"); await phone.type("input[type=text]", name, 45); await phone.press("sign-submit"); await phone.waitFor("#sign-code-input");
  await code(phone, person, l); await phone.type("#sign-code-input", lastCode(person) ?? "", 110); await phone.noteAway(); await phone.press("sign-submit"); await phone.waitFor("sign-completed, [data-testid='sign-final-copy-note'], [data-testid='sign-download-copy']");
};
