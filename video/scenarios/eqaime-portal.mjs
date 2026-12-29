/**
 * The tax portal in the film about sending an e-qaimə: a plain page drawn for the lesson, not a copy of the state's. The
 * window of LeadDrive on it is the real extension (extensions/e-qaime): it writes the drafts asked for on the stand and asks
 * for the signature; only the portal's own answers and the phone with the PIN are made up here. Nothing outside is asked.
 */
import { readFileSync } from "node:fs";

const EXT = new URL("../../extensions/e-qaime/", import.meta.url);
const read = (name) => readFileSync(new URL(name, EXT), "utf8");
const { version, description } = JSON.parse(read("manifest.json"));
const ICON = `data:image/png;base64,${readFileSync(new URL("icons/icon32.png", EXT)).toString("base64")}`;
/** The real extension, for the pages drawn in the lesson about installing it (eqaime-install.mjs). */
export const EXTENSION = { version, description, icon: ICON, picture: `data:image/png;base64,${readFileSync(new URL("icons/icon128.png", EXT)).toString("base64")}`, code: [read("core.js"), read("etaxes.js")] };
const WORDS = {
  az: { page: "Vergi portalı", drawn: "Dərs üçün çəkilmiş nümunə səhifə", drafts: "Qaralamalar", sent: "Göndərilənlər", none: "Hələ yoxdur", phone: "Telefonunuz", ask: "Sənədi imzalayırsınız?", code: "Yoxlama kodu", pin: "PIN2 yaz", ok: "İmzalandı" },
  ru: { page: "Налоговый портал", drawn: "Страница-пример, нарисована для урока", drafts: "Черновики", sent: "Отправленные", none: "Пока нет", phone: "Ваш телефон", ask: "Подписываете документ?", code: "Код проверки", pin: "Ввести PIN2", ok: "Подписано" },
  en: { page: "Tax portal", drawn: "A sample page drawn for this lesson", drafts: "Drafts", sent: "Sent", none: "None yet", phone: "Your phone", ask: "Sign the document?", code: "Verification code", pin: "Enter PIN2", ok: "Signed" },
};

/** Runs in the page before the extension: its Chrome, and the portal behind it. */
function portal(words, language, own, icon) {
  Object.defineProperty(navigator, "language", { get: () => (language === "ru" ? "ru-RU" : "az-AZ") });
  const base64 = (value) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  localStorage.setItem("aztax-jwt", `x.${base64({ exp: Date.now() / 1000 + 36000, authtype: "asanImza", organizationName: own.name, voen: own.voen })}.y`);
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function () { return attach.call(this, { mode: "open" }); };

  const drafts = [], sent = [];
  let last = 261200461376, asked = false;
  const party = (one) => ({ tin: one.tin, name: one.name });
  const two = (n) => String(n).padStart(2, "0");
  const card = (one) => { const at = new Date(); return { id: one.id, serialNumber: one.serialNumber, sourceSystem: "avis", kind: "defaultInvoice", type: "current", status: "onApproval", createdAt: `${two(at.getDate())}-${two(at.getMonth() + 1)}-${at.getFullYear()} ${two(at.getHours())}:${two(at.getMinutes())}:00`, sender: { tin: own.voen, name: own.name }, receiver: party(one.receiver), items: one.items.map((item) => ({ ...item, productGroup: { code: item.productGroupCode } })) }; };
  const draw = () => {
    for (const [id, rows] of [["drafts", drafts], ["sent", sent]]) document.getElementById(id).replaceChildren(...(rows.length ? rows : [null]).map((one) => {
      const line = document.createElement("p");
      if (!one) { line.className = "none"; line.textContent = words.none; return line; }
      line.dataset.testid = `portal-${id}`;
      const [name, number] = [document.createElement("b"), document.createElement("span")];
      name.textContent = one.receiver.name; number.textContent = one.serialNumber;
      line.append(name, number); return line;
    }));
  };
  document.addEventListener("DOMContentLoaded", () => {
    draw();
    document.getElementById("pin").addEventListener("click", () => { if (!asked) return; asked = false; document.getElementById("phone").dataset.state = "done"; sent.push(...drafts.splice(0)); draw(); });
  });
  const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const site = window.fetch.bind(window);
  window.fetch = async (url, init = {}) => {
    const at = String(url).split("?")[0];
    if (!at.includes("/api/po/")) return site(url, init);
    const body = init.body ? JSON.parse(init.body) : {};
    const numbered = (rows) => rows.filter((one) => [body.serialNumber].flat().some((serial) => String(serial).includes(one.serialNumber)));
    await new Promise((done) => setTimeout(done, 700));
    if (at.includes("/generateSerialNumber/")) return reply({ serialNumber: `MT${(last += 1)}` });
    if (at.endsWith("/v2/invoice")) { drafts.push({ ...body, id: `draft-${last}` }); draw(); return reply({ id: `draft-${last}` }); }
    if (at.endsWith("/find.draft")) return reply({ invoices: numbered(drafts) });
    if (at.endsWith("/sign/withAsanImza")) { asked = true; document.getElementById("phone").dataset.state = "asks"; return reply({ verificationCode: "4821" }); }
    if (at.endsWith("/find.outbox")) return reply({ invoices: numbered(sent).map(card) });
    const one = sent.find((row) => at.endsWith(row.id));
    return one ? reply(card(one)) : new Response("{}", { status: 404 });
  };
  const leaddrive = async (path, body) => { const response = await site(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}); return { ok: response.ok, status: response.status, json: await response.json().catch(() => null) }; };
  window.chrome = { runtime: {
    getURL: () => icon, getManifest: () => ({}), onMessage: { addListener: () => {} },
    sendMessage: async (message) => {
      if (message.type === "ld-session") return leaddrive("/api/finance/e-qaime/session");
      if (message.type === "ld-queue") return leaddrive("/api/finance/e-qaime/send/queue");
      if (message.type === "ld-said") return leaddrive(`/api/finance/e-qaime/send/queue/${message.id}`, message.body);
      if (message.type === "ld-import") return leaddrive("/api/finance/e-qaime/import", message.body);
      if (message.type === "take-auto-sync") return { ok: true, json: { autoSend: true } };
      return null;
    },
  } };
}

const page = (language, own) => {
  const w = WORDS[language];
  const script = (code) => `<script>${code.replaceAll("</script", "<\\/script")}</script>`;
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><title>${w.page}</title>${script(`(${portal})(${JSON.stringify(w)},${JSON.stringify(language)},${JSON.stringify(own)},${JSON.stringify(ICON)})`)}<style>
*{box-sizing:border-box}body{margin:0;background:#f4f3f1;color:#26221f;font:17px/1.45 Inter,system-ui,sans-serif}
header{display:flex;align-items:baseline;gap:16px;padding:22px 40px;background:#fff;border-bottom:1px solid #e4e0dc}header b{font-size:22px}header span{color:#6d655e;font-size:15px}
main{display:grid;grid-template-columns:430px 240px;gap:28px;padding:32px 40px}section{background:#fff;border-radius:18px;padding:20px 22px;margin-bottom:20px}h2{margin:0 0 10px;font-size:18px}
section p{display:flex;justify-content:space-between;gap:12px;margin:0;padding:11px 0;border-top:1px solid #eeebe8;font-size:15px}section span{color:#6d655e}.none{color:#8a827b}
#phone{align-self:start;border:9px solid #26221f;border-radius:34px;background:#fff;height:430px;padding:26px 18px;text-align:center}#phone small{color:#6d655e;font-size:14px}#phone h3{margin:44px 0 18px;font-size:19px}#code{font-size:38px;font-weight:700;letter-spacing:5px;margin:2px 0 26px}
#pin{width:100%;height:50px;border:0;border-radius:14px;background:#26221f;color:#fff;font:600 17px Inter,system-ui,sans-serif}#done{margin-top:120px;font-size:22px;font-weight:700;color:#08704a}
#phone:not([data-state=asks]) .asks,#phone:not([data-state=done]) #done{display:none}</style></head><body>
<header><b>${w.page}</b><span>${w.drawn}</span></header>
<main><div><section><h2>${w.drafts}</h2><div id="drafts"></div></section><section><h2>${w.sent}</h2><div id="sent"></div></section></div>
<div id="phone" data-testid="portal-phone"><small>${w.phone}</small><div class="asks"><h3>${w.ask}</h3><small>${w.code}</small><div id="code" data-testid="portal-code">4821</div><button id="pin" data-testid="portal-pin">${w.pin}</button></div><div id="done">${w.ok}</div></div></main>
${script(read("core.js"))}${script(read("etaxes.js"))}</body></html>`;
};

/** LeadDrive's own pages see the extension installed — of this version — the one that is open and those opened after it. */
export async function withExtension(p, installed = version) {
  const mark = (mine) => { const put = () => document.documentElement?.setAttribute("data-leaddrive-eqaime", mine); put(); document.addEventListener("DOMContentLoaded", put); };
  await p.addInitScript(mark, installed);
  await p.evaluate(mark, installed);
}

export async function openPortal(p, language, own) {
  await p.unroute("**/film-portal").catch(() => {});
  await p.route("**/film-portal", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: page(language, own) }));
  return "/film-portal";
}
