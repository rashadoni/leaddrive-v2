/**
 * The computer in the film about installing the extension (owner 2026-12-29: «Да, снимай»): the folder with the file, Chrome
 * and the tax portal. Chrome's own pages and the windows of the computer cannot be recorded, so they are drawn here in the
 * lesson's own colours, with every button where it stands in Chrome and called as Chrome calls it (its own ru and en words;
 * Chrome has no Azerbaijani, so the Azerbaijani film shows the English ones, as the steps on the screen do).
 *
 * The window of LeadDrive on the portal is the real extension (extensions/e-qaime): it waits for the sign-in, reads the
 * invoices and brings them to the stand. Only the portal's answers are made up. Nothing outside is asked.
 */
import { EXTENSION } from "./eqaime-portal.mjs";

const FOLDER = "leaddrive-e-qaime";
const CHROME = {
  en: { zip: "Extract All…", open: "Open", copy: "Copy", downloads: "Downloads", documents: "Documents", desktop: "Desktop", where: "Where to extract?", extract: "Extract", tab: "New tab", page: "Extensions", search: "Search extensions", mode: "Developer mode", load: "Load unpacked", pack: "Pack extension", update: "Update", mine: "My extensions", keys: "Keyboard shortcuts", all: "All extensions", menu: "Extensions", manage: "Manage extensions", history: "History", pick: "Select the extension directory", choose: "Select Folder", cancel: "Cancel", details: "Details", remove: "Remove", missing: "Manifest file is missing or unreadable" },
  ru: { zip: "Извлечь все…", open: "Открыть", copy: "Копировать", downloads: "Загрузки", documents: "Документы", desktop: "Рабочий стол", where: "Куда извлечь?", extract: "Извлечь", tab: "Новая вкладка", page: "Расширения", search: "Поиск расширений", mode: "Режим разработчика", load: "Загрузить распакованное расширение", pack: "Упаковать расширение", update: "Обновить", mine: "Мои расширения", keys: "Быстрые клавиши", all: "Все расширения", menu: "Расширения", manage: "Управление расширениями", history: "История", pick: "Выберите каталог расширения", choose: "Выбор папки", cancel: "Отмена", details: "Сведения", remove: "Удалить", missing: "Файл манифеста отсутствует или недоступен для чтения" },
};
const WORDS = {
  az: { drawn: "Dərs üçün çəkilmiş nümunə", stays: "Bu qovluq burada qalır", contracts: "Müqavilələr", reports: "Hesabatlar", photo: "Vitrin.jpg", keep: "Həmişə yanılı qalsın", trouble: "Alınmadısa", inner: "İçəridəki qovluğu seçin", portal: "Vergi portalı", sign: "ASAN İmza ilə daxil ol", phone: "Telefonunuzda təsdiqləyin", list: "Elektron qaimə-fakturalar", inbox: "Gələnlər", outbox: "Göndərilənlər" },
  ru: { drawn: "Пример, нарисован для урока", stays: "Эта папка остаётся здесь", contracts: "Договоры", reports: "Отчёты", photo: "Витрина.jpg", keep: "Оставьте включённым", trouble: "Если не получилось", inner: "Выберите папку внутри", portal: "Налоговый портал", sign: "Войти по ASAN İmza", phone: "Подтвердите в телефоне", list: "Электронные накладные", inbox: "Входящие", outbox: "Исходящие" },
  en: { drawn: "A sample drawn for this lesson", stays: "This folder stays here", contracts: "Contracts", reports: "Reports", photo: "Window.jpg", keep: "Leave it on", trouble: "If it did not work", inner: "Pick the folder inside", portal: "Tax portal", sign: "Sign in with ASAN İmza", phone: "Confirm it in your phone", list: "Electronic invoices", inbox: "Received", outbox: "Sent" },
};
const script = (code) => `<script>${code.replaceAll("</script", "<\\/script")}</script>`;
const BASE = `*{box-sizing:border-box}body{margin:0;background:#ebe7e2;color:#26221f;font:16px/1.45 Inter,system-ui,sans-serif}button,input{font:inherit;color:inherit}button{cursor:pointer}[hidden]{display:none!important}
.drawn{position:fixed;left:0;right:0;top:0;height:44px;display:grid;place-items:center;color:#6d655e;font-size:15px}`;

// ── The folder and Chrome ────────────────────────────────────────────────────
const folder = (name, id, note = "") => `<button class="item" data-testid="${id}"><i class="dir"></i><b>${name}</b>${note ? `<small hidden>${note}</small>` : ""}</button>`;

function computer(at) {
  const one = (id) => document.querySelector(`[data-testid='${id}']`);
  const show = (id, on = true) => { one(id).hidden = !on; };
  const place = (name) => { for (const tab of document.querySelectorAll("[data-place]")) tab.setAttribute("aria-current", String(tab.dataset.place === name)); for (const part of document.querySelectorAll("[data-in]")) part.hidden = part.dataset.in !== name; };
  document.addEventListener("DOMContentLoaded", () => {
    const zip = one("zip");
    zip.addEventListener("contextmenu", (event) => { event.preventDefault(); zip.classList.add("on"); show("zip-menu"); });
    one("zip-extract").addEventListener("click", () => { show("zip-menu", false); show("where"); });
    for (const to of document.querySelectorAll("[data-to]")) to.addEventListener("click", () => { for (const other of document.querySelectorAll("[data-to]")) other.setAttribute("aria-checked", String(other === to)); });
    one("where-go").addEventListener("click", () => { show("where", false); place("documents"); one("unpacked").classList.add("on"); one("unpacked").querySelector("small").hidden = false; });

    const address = one("address");
    const extensions = () => { address.value = "chrome://extensions"; show("chrome-menu", false); show("new-tab", false); show("extensions"); document.querySelector(".tab").textContent = document.body.dataset.page; };
    address.addEventListener("keydown", (event) => { if (event.key === "Enter") extensions(); });
    one("dots").addEventListener("click", () => show("chrome-menu"));
    one("menu-manage").addEventListener("click", extensions);
    one("mode").addEventListener("click", () => { one("mode").setAttribute("aria-checked", "true"); show("tools"); });
    one("load").addEventListener("click", () => { show("keep", false); show("picker"); });
    one("pick-documents").addEventListener("click", () => { one("pick-documents").setAttribute("aria-current", "true"); one("pick-desktop").setAttribute("aria-current", "false"); show("pick-list"); });
    one("pick-folder").addEventListener("click", () => { one("pick-folder").classList.add("on"); one("pick-go").disabled = false; });
    one("pick-go").addEventListener("click", () => { show("picker", false); show("installed"); });
  });
  document.documentElement.dataset.at = at;
}

const page = (language, at) => {
  const w = WORDS[language], c = CHROME[language === "ru" ? "ru" : "en"];
  const side = (rows) => `<nav>${rows.join("")}</nav>`;
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><title>${w.drawn}</title>${script(`(${computer})(${JSON.stringify(at)})`)}<style>${BASE}
.window{position:fixed;left:70px;right:70px;top:48px;bottom:34px;background:#fff;border-radius:16px;box-shadow:0 24px 70px #26221f33;overflow:hidden;display:flex;flex-direction:column}
#files{left:190px;right:190px;top:78px;bottom:108px}html[data-at=files] #chrome,html[data-at=chrome] #files{display:none}
.bar{display:flex;align-items:center;gap:10px;height:50px;padding:0 20px;background:#f4f1ee;border-bottom:1px solid #e4dfda;font-weight:600}.lights{display:flex;gap:8px;margin-right:12px}.lights i{width:13px;height:13px;border-radius:50%;background:#d3ccc5}
.split{display:grid;grid-template-columns:230px 1fr;flex:1}nav{background:#faf8f6;border-right:1px solid #ece8e3;padding:18px 12px;display:grid;align-content:start;gap:4px}nav button{border:0;background:none;text-align:left;border-radius:10px;padding:11px 14px;font-size:17px}nav button[aria-current=true]{background:#efe6de;font-weight:650}
.items{display:flex;flex-wrap:wrap;align-content:start;gap:16px;padding:28px}.item{width:210px;border:2px solid transparent;background:none;border-radius:16px;padding:20px 12px 16px;display:grid;align-content:start;justify-items:center;gap:12px;font-size:16.5px;overflow-wrap:anywhere}.item b{font-weight:550}.item.on{border-color:#d9662b;background:#fdf3ec}.item small{background:#fbe4d5;color:#7a3209;border-radius:8px;padding:5px 10px;font-size:14.5px;font-weight:600}
.dir{width:78px;height:58px;border-radius:8px;background:#e8b77f;position:relative;margin-top:8px}.dir::before{content:"";position:absolute;left:0;top:-9px;width:36px;height:16px;border-radius:7px 7px 0 0;background:#d79f60}
.zip{width:62px;height:76px;border-radius:9px;background:#f1ece7;border:2px solid #cfc6bd;display:grid;place-items:end center;padding-bottom:8px;font:700 15px Inter,sans-serif;font-style:normal;color:#7a3209}
.pic{width:78px;height:62px;border-radius:8px;background:linear-gradient(160deg,#cfd8cc 55%,#9db095 55%)}
.menu{position:absolute;background:#fff;border:1px solid #e0dad4;border-radius:14px;box-shadow:0 16px 40px #26221f33;padding:8px;min-width:250px;display:grid;z-index:5}.menu button{border:0;background:none;text-align:left;border-radius:9px;padding:12px 16px;font-size:17px}.menu .go{font-weight:650;background:#fdf3ec}
.box{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);background:#fff;border-radius:18px;box-shadow:0 30px 90px #26221f55;border:1px solid #e0dad4;z-index:6;overflow:hidden}.box h2{margin:0;font-size:19px;padding:18px 24px;background:#f4f1ee;border-bottom:1px solid #e4dfda}.foot{display:flex;justify-content:flex-end;gap:12px;padding:16px 24px;border-top:1px solid #ece8e3}
.btn{border:1px solid #cfc6bd;background:#fff;border-radius:22px;min-height:44px;padding:0 22px;font-size:16.5px;font-weight:600}.btn.dark{background:#26221f;border-color:#26221f;color:#fff}.btn:disabled{opacity:.4}
.to{display:grid;gap:8px;padding:20px 24px;width:460px}.to button{display:flex;align-items:center;gap:14px;border:2px solid #ece8e3;background:#fff;border-radius:13px;padding:13px 16px;font-size:17px;text-align:left}.to button::before{content:"";width:20px;height:20px;border-radius:50%;border:2px solid #b9afa5}.to button[aria-checked=true]{border-color:#d9662b;background:#fdf3ec;font-weight:650}.to button[aria-checked=true]::before{border:6px solid #d9662b}
.tab{background:#fff;border-radius:12px 12px 0 0;align-self:end;height:40px;padding:10px 22px 0;font-weight:550;font-size:15px}
.url{display:flex;align-items:center;gap:14px;height:62px;padding:0 20px;border-bottom:1px solid #ece8e3}.url input{flex:1;height:42px;border-radius:21px;border:2px solid transparent;background:#f1ede9;padding:0 22px;font-size:18px;outline:none}.url input:focus{border-color:#d9662b;background:#fff}
.dots{width:44px;height:44px;border:0;background:none;border-radius:50%;font-size:25px;font-weight:700;line-height:1}
.ext header{display:flex;align-items:center;gap:26px;padding:16px 26px}.ext h1{margin:0;font-size:24px;font-weight:600;min-width:190px}.ext .find{flex:1;max-width:560px;height:42px;border-radius:21px;background:#f1ede9;color:#6d655e;padding:9px 22px}
.switch{margin-left:auto;display:flex;align-items:center;gap:14px;border:0;background:none;font-size:17px;font-weight:550;padding:6px}.switch i{width:46px;height:26px;border-radius:13px;background:#d3ccc5;position:relative;flex:none}.switch i::after{content:"";position:absolute;left:4px;top:4px;width:18px;height:18px;border-radius:50%;background:#fff}[aria-checked=true] i,.card .switch i{background:#08704a}[aria-checked=true] i::after,.card .switch i::after{left:24px}
.tools{display:flex;gap:14px;padding:0 26px 16px;border-bottom:1px solid #ece8e3}
.ext .split{border-top:1px solid #ece8e3}.ext main{padding:24px 34px}.ext main h2{margin:0 0 16px;font-size:18px;font-weight:550}
.card{width:540px;border-radius:14px;box-shadow:0 2px 12px #26221f33;padding:22px 24px 16px;display:grid;grid-template-columns:52px 1fr;gap:4px 18px}.card img{width:52px;height:52px;border-radius:12px;grid-row:span 2}.card b{font-size:18px;font-weight:600}.card b span{color:#6d655e;font-weight:450;margin-left:8px}.card p{margin:0;color:#5b534c;font-size:15.5px}.card footer{grid-column:1/-1;display:flex;gap:12px;align-items:center;margin-top:14px}
.pick{display:grid;grid-template-columns:200px 1fr;width:760px;height:330px}
.keep{position:absolute;right:24px;top:70px;background:#d9662b;color:#fff;border-radius:12px;padding:10px 18px;font-size:17px;font-weight:650;z-index:2}.keep::before{content:"";position:absolute;right:20px;top:-8px;border:9px solid transparent;border-top:0;border-bottom-color:#d9662b}
.trouble{position:absolute;right:34px;bottom:26px;width:430px;background:#fdf3ec;border:2px solid #efc7ab;border-radius:16px;padding:16px 20px;font-size:16px}.trouble b{display:block;font-size:17px}.trouble em{display:block;font-style:normal;color:#7a3209;margin:6px 0 10px}.trouble p{margin:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}.trouble code{font:600 15px Inter,sans-serif;background:#fff;border-radius:7px;padding:4px 9px}.trouble code.in{background:#d9662b;color:#fff}
</style></head><body data-page="${c.page}"><div class="drawn">${w.drawn}</div>
<div class="window" id="files" data-testid="files"><div class="bar"><span class="lights"><i></i><i></i><i></i></span></div>
<div class="split">${side([`<button data-place="downloads" aria-current="true">${c.downloads}</button>`, `<button data-place="documents" aria-current="false">${c.documents}</button>`, `<button data-place="desktop" aria-current="false">${c.desktop}</button>`])}
<div style="position:relative"><div class="items" data-in="downloads"><button class="item" data-testid="zip"><i class="zip">ZIP</i><b>${FOLDER}.zip</b></button><button class="item"><i class="pic"></i><b>${w.photo}</b></button></div>
<div class="items" data-in="documents" data-testid="documents" hidden>${folder(FOLDER, "unpacked", w.stays)}${folder(w.contracts, "other-1")}${folder(w.reports, "other-2")}</div>
<div class="menu" style="left:250px;top:84px" data-testid="zip-menu" hidden><button>${c.open}</button><button class="go" data-testid="zip-extract">${c.zip}</button><button>${c.copy}</button></div>
<div class="box" style="left:44%" data-testid="where" hidden><h2>${c.where}</h2><div class="to" role="radiogroup"><button data-to role="radio" aria-checked="true">${c.downloads}</button><button data-to role="radio" aria-checked="false" data-testid="to-documents">${c.documents}</button><button data-to role="radio" aria-checked="false">${c.desktop}</button></div><div class="foot"><button class="btn dark" data-testid="where-go">${c.extract}</button></div></div></div></div></div>

<div class="window" id="chrome" data-testid="chrome"><div class="bar" style="align-items:stretch;padding-top:10px"><span class="lights" style="align-self:center"><i></i><i></i><i></i></span><span class="tab">${c.tab}</span></div>
<div class="url"><input data-testid="address" aria-label="URL" autocomplete="off" spellcheck="false"><button class="dots" data-testid="dots" aria-label="Menu">⋮</button></div>
<div class="menu" style="right:24px;top:116px;min-width:320px" data-testid="chrome-menu" hidden><button>${c.history}</button><button>${c.menu}</button><button class="go" data-testid="menu-manage" style="margin-left:22px">${c.manage}</button></div>
<div data-testid="new-tab" style="flex:1"></div>
<div class="ext" data-testid="extensions" hidden style="flex:1;display:flex;flex-direction:column;position:relative"><header><h1>${c.page}</h1><span class="find">${c.search}</span><button class="switch" role="switch" aria-checked="false" data-testid="mode">${c.mode}<i></i></button></header>
<div class="keep" data-testid="keep" hidden>${w.keep}</div>
<div class="tools" data-testid="tools" hidden><button class="btn" data-testid="load">${c.load}</button><button class="btn">${c.pack}</button><button class="btn">${c.update}</button></div>
<div class="split">${side([`<button aria-current="true">${c.mine}</button>`, `<button>${c.keys}</button>`])}<main><h2>${c.all}</h2><div class="card" data-testid="installed" hidden><img alt="" src="${EXTENSION.picture}"><b>LeadDrive e-Qaimə<span>${EXTENSION.version}</span></b><p>${EXTENSION.description}</p><footer><button class="btn">${c.details}</button><button class="btn">${c.remove}</button><span class="switch" data-testid="installed-on"><i></i></span></footer></div></main></div>
<div class="trouble" data-testid="trouble" hidden><b>${w.trouble}</b><em>${c.missing}</em><p><code>${FOLDER}</code>›<code class="in" data-testid="inner">${FOLDER}</code><span>${w.inner}</span></p></div></div>
<div class="box" data-testid="picker" hidden><h2>${c.pick}</h2><div class="pick">${side([`<button aria-current="true" data-testid="pick-desktop">${c.desktop}</button>`, `<button aria-current="false" data-testid="pick-documents">${c.documents}</button>`])}<div class="items" data-testid="pick-list" hidden style="padding:16px">${folder(FOLDER, "pick-folder")}${folder(w.contracts, "pick-other")}</div></div><div class="foot"><button class="btn">${c.cancel}</button><button class="btn dark" data-testid="pick-go" disabled>${c.choose}</button></div></div>
</div></body></html>`;
};

const drawn = async (p, name, body) => {
  await p.unroute(`**/${name}`).catch(() => {});
  await p.route(`**/${name}`, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body }));
  return `/${name}`;
};
/** The folder where the browser put the file. */
export const openFiles = (p, language) => drawn(p, "film-files", page(language, "files"));
/** Chrome with an empty tab. */
export const openChrome = (p, language) => drawn(p, "film-chrome", page(language, "chrome"));

// ── The tax portal: the sign-in and the first reading ────────────────────────
/** What the made-up firm has on the portal: [side, whom, status, days ago, [what, unit, how many, the price before VAT]]. */
const INVOICES = [
  ["inbox", ["Mərkəz Plaza MMC", "1702200031"], "approved", 26, ["Ofis icarəsi", "ay", 1, 1500]],
  ["inbox", ["Rəngli Çap MMC", "1702200021"], "approved", 19, ["Kataloq çapı", "ədəd", 300, 2.4]],
  ["inbox", ["Bulaq Su MMC", "1702200061"], "approved", 12, ["İçməli su, 19 l", "ədəd", 20, 6]],
  ["inbox", ["Texno Anbar MMC", "1702200051"], "approved", 8, ["Kağız A4", "paçka", 40, 7.5]],
  ["inbox", ["Rəngli Çap MMC", "1702200021"], "onApproval", 4, ["Vitrin çapı", "m²", 34, 25]],
  ["inbox", ["Sürətli Şəbəkə MMC", "1702200041"], "onApproval", 1, ["Yeni xəttin çəkilişi", "xidmət", 1, 420]],
  ["outbox", ["Xəzər Otel MMC", "1701100031"], "approved", 21, ["Sosial şəbəkə idarəsi", "ay", 1, 1000]],
  ["outbox", ["Bərəkət Market MMC", "1701100041"], "approved", 11, ["Aksiya materialları", "ədəd", 200, 9.5]],
  ["outbox", ["Sahil Kafe MMC", "1701100021"], "onApproval", 3, ["Menyu çapı", "ədəd", 100, 2.5]],
];
/** What came since a firm that already reads its invoices looked last (the lesson about the reading by itself). */
export const SINCE = [
  ["inbox", ["Bulaq Su MMC", "1702200061"], "onApproval", 1, ["İçməli su, 19 l", "ədəd", 20, 6]],
  ["inbox", ["Mərkəz Plaza MMC", "1702200031"], "onApproval", 0, ["Zalın icarəsi", "gün", 1, 350]],
];

/** Runs in the page before the extension: its Chrome, and the portal behind it. The pass appears with the sign-in, as on the portal. */
function portal(language, own, icon, invoices) {
  Object.defineProperty(navigator, "language", { get: () => (language === "ru" ? "ru-RU" : "az-AZ") });
  localStorage.removeItem("aztax-jwt");
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function () { return attach.call(this, { mode: "open" }); };
  // The extension asks LeadDrive every half a minute whether it is time: the film does not wait that long once the first reading is in.
  let brought = false;
  const every = window.setInterval.bind(window);
  window.setInterval = (work, ms, ...rest) => (ms < 30_000 ? every(work, ms, ...rest) : every(() => { if (brought) work(); }, 1500));
  const base64 = (value) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const two = (n) => String(n).padStart(2, "0");
  const cards = invoices.map(([side, [name, tin], status, ago, [productName, unit, quantity, pricePerUnit]], index) => {
    const at = new Date(Date.now() - ago * 86_400_000), other = { tin, name }, me = { tin: own.voen, name: own.name }, cost = quantity * pricePerUnit;
    return { side, at, id: `portal-${index + 1}`, serialNumber: `MT2612${String(30_100 + index * 9).padStart(8, "0")}`, sourceSystem: "avis", kind: "defaultInvoice", type: "current", status, createdAt: `${two(at.getDate())}-${two(at.getMonth() + 1)}-${at.getFullYear()} 11:20:00`, sender: side === "inbox" ? other : me, receiver: side === "inbox" ? me : other, items: [{ productName, unit, quantity, pricePerUnit, cost, vat18: cost, productGroup: { type: ["ay", "xidmət"].includes(unit) ? "service" : "good" } }] };
  });
  document.addEventListener("DOMContentLoaded", () => {
    for (const card of cards) { const line = document.createElement("p"), name = document.createElement("b"), number = document.createElement("span"); name.textContent = card.side === "inbox" ? card.sender.name : card.receiver.name; number.textContent = card.serialNumber; line.append(name, number); document.getElementById(card.side).append(line); }
    document.getElementById("sign").addEventListener("click", () => {
      document.getElementById("sign").disabled = true; document.getElementById("phone").hidden = false;
      setTimeout(() => { localStorage.setItem("aztax-jwt", `x.${base64({ exp: Date.now() / 1000 + 36000, authtype: "asanImza", organizationName: own.name, voen: own.voen })}.y`); document.getElementById("door").hidden = true; document.getElementById("inside").hidden = false; document.getElementById("company").textContent = own.name; }, 1500);
    });
  });
  const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const day = (text) => { const [d, m, y] = text.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
  const site = window.fetch.bind(window);
  window.fetch = async (url, init = {}) => {
    const at = String(url).split("?")[0];
    if (!at.includes("/api/po/")) return site(url, init);
    await new Promise((done) => setTimeout(done, 260));
    if (at.endsWith("/find.inbox") || at.endsWith("/find.outbox")) {
      const body = JSON.parse(init.body), side = at.endsWith("/find.inbox") ? "inbox" : "outbox";
      const found = cards.filter((card) => card.side === side && card.at >= day(body.creationDateFrom) && card.at < day(body.creationDateTo));
      return reply({ invoices: found.slice(body.offset, body.offset + body.maxCount), totalCount: found.length });
    }
    const card = cards.find((one) => at.includes(one.id));
    if (card && at.endsWith("/pdf")) return new Response("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF", { status: 200, headers: { "content-type": "application/pdf" } });
    return card ? reply(card) : new Response("{}", { status: 404 });
  };
  const leaddrive = async (path, init) => { const response = await site(`/api/finance/e-qaime${path}`, init); return { ok: response.ok, status: response.status, json: await response.json().catch(() => null) }; };
  const json = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  window.chrome = { runtime: {
    getURL: () => icon, getManifest: () => ({}), onMessage: { addListener: () => {} },
    sendMessage: async (message) => {
      if (message.type === "ld-session") return leaddrive("/session");
      if (message.type === "ld-known") return leaddrive("/known", json(message.body));
      if (message.type === "ld-import") return leaddrive("/import", json(message.body));
      if (message.type === "ld-auto") { const answer = await leaddrive("/auto/reading", json(message.body)); if (message.body.step === "end") brought = true; return answer; }
      if (message.type === "ld-pdf") return leaddrive(`/${message.id}/pdf`, { method: "PUT", headers: { "content-type": "application/pdf" }, body: Uint8Array.from(atob(message.base64), (one) => one.charCodeAt(0)) });
      // «Load from e-Taxes» was pressed in LeadDrive: the reading begins by itself after the sign-in.
      if (message.type === "take-auto-sync") return { ok: true, json: { autoSync: true } };
      return null;
    },
  } };
}

export function openSignIn(p, language, own, invoices = INVOICES) {
  const w = WORDS[language];
  return drawn(p, "film-tax-portal", `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><title>${w.portal}</title>${script(`(${portal})(${JSON.stringify(language)},${JSON.stringify(own)},${JSON.stringify(EXTENSION.icon)},${JSON.stringify(invoices)})`)}<style>${BASE}
body{background:#f4f3f1}.head{display:flex;align-items:baseline;gap:16px;padding:22px 40px;background:#fff;border-bottom:1px solid #e4e0dc}.head b{font-size:22px}.head span{color:#6d655e;font-size:15px}.head em{margin-left:auto;font-style:normal;font-weight:600}
#door{display:grid;justify-items:center;gap:20px;margin:90px auto 0;width:460px;background:#fff;border-radius:22px;padding:44px 40px}#door h1{margin:0;font-size:25px}#sign{width:100%;min-height:58px;border:0;border-radius:16px;background:#26221f;color:#fff;font-weight:650;font-size:18px}#sign:disabled{opacity:.45}#phone{margin:0;font-size:17px;color:#08704a;font-weight:600}
#inside{padding:30px 40px;width:900px}#inside h1{margin:0 0 18px;font-size:24px}#inside div{display:grid;grid-template-columns:1fr 1fr;gap:22px;align-items:start}#inside section{background:#fff;border-radius:18px;padding:18px 22px}#inside h2{margin:0 0 8px;font-size:18px}#inside p{display:grid;gap:2px;margin:0;padding:10px 0;border-top:1px solid #eeebe8;font-size:15px}#inside b{font-weight:600}#inside p span{color:#6d655e}</style></head><body>
<div class="head"><b>${w.portal}</b><span>${w.drawn}</span><em id="company"></em></div>
<main id="door"><h1>${w.portal}</h1><button id="sign" data-testid="portal-sign">${w.sign}</button><p id="phone" hidden>${w.phone}</p></main>
<main id="inside" data-testid="portal-inside" hidden><h1>${w.list}</h1><div><section id="inbox"><h2>${w.inbox}</h2></section><section id="outbox"><h2>${w.outbox}</h2></section></div></main>
${EXTENSION.code.map(script).join("")}</body></html>`);
}
