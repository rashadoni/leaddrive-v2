/**
 * Films to send to a person before a talk (owner 2026-12-29: «4 ролика трейлера на азербайджанском… для финансистов, бухгалтеров,
 * кадровиков и təchizat anbar», «по времени не делай ограничение»): each begins with that person's own trouble and goes through the whole of
 * their day in the program. Azerbaijani only, handed over as files: they are not lessons of the site, so video-assets.ts does not know them.
 *
 * A fifth shows how the parts hold together, on three cases (the same day: «взаимосвязи между ними с примерами, кейсами»): an order, goods that run
 * out, a month of pay. Each case needs an example of its own, so they are three takes joined afterwards: warehouse-trailer-order,
 * warehouse-trailer-supply, personnel-trailerwages.
 *
 * A sixth is about the analytics of the money alone («аналитика только по финансам… это будут смотреть финансисты, бухгалтера»), in three takes
 * joined in this order: finance-trailer-analytics, warehouse-trailer-analytics, accounting-trailer-analytics.
 *
 * Each is filmed on the example of its section, with real buttons pressed. The words name no sums: a figure on the screen may move.
 */
import { phoneOf } from "./personnel-kit.mjs";

const tid = (id) => `[data-testid='${id}']`;
const missing = (selector) => console.log(`    ! not on the screen: ${selector}`);
const waitFor = (p, selector, ms = 15000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => missing(selector));
const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }), null, { timeout: 4000 }).catch(() => {});
const top = (p) => p.evaluate(() => { for (const el of document.querySelectorAll("main, main *")) if (el.scrollTop > 0) el.scrollTo({ top: 0, behavior: "smooth" }); window.scrollTo({ top: 0, behavior: "smooth" }); }).catch(() => {});
// h.click falls back to the middle of the page when nothing matches: here that would press a random button.
const press = async (p, h, selector) => { await centre(p, selector); await h.sleep(420); if (await visible(p, selector)) await h.click([selector]); else missing(selector); };
const show = async (p, h, selector) => { await centre(p, selector); await h.sleep(420); if (await visible(p, selector)) await h.moveTo([selector]); else missing(selector); };
const type = async (p, h, selector, text, until) => { await centre(p, selector); await h.sleep(300); if (await visible(p, selector)) await h.typeIn([selector], text, until); else missing(selector); };
const file = async (p, h, near, input, path) => { await show(p, h, near); await p.locator(input).first().setInputFiles(path, { timeout: 6000 }).catch(() => missing(`${input} ← ${path}`)); };
const open = async (p, path) => { const moved = await p.evaluate((to) => { if (!window.next?.router?.push) return false; window.next.router.push(to); return true; }, path).catch(() => false); if (!moved) await p.goto(new URL(path, p.url()).href, { waitUntil: "domcontentloaded" }).catch(() => missing(path)); };
/** A barcode reader is a keyboard: the code goes to the page, not into a field. */
const scan = async (p, code) => { await p.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }); await p.keyboard.type(code, { delay: 9 }); await p.keyboard.press("Enter"); };
/** Points at the places one after another: [[share of the voice, selector], …]. */
const walk = async (p, h, stops) => { for (const [at, selector] of stops) { await h.holdUntil(at); await show(p, h, selector); } await h.holdUntil(0.95); };
/** Words over the whole picture, on warm black. */
const words = async (p, h, card) => { await h.card(card); await p.evaluate(() => { const el = document.getElementById("ld-reel-card"); if (!el) return; el.style.background = "rgba(24,20,16,.88)"; const logo = el.querySelector("img"); if (logo) logo.style.filter = "brightness(0) invert(1)"; }).catch(() => {}); };
/** The steps of a document up to its last one, where it is looked over and posted. */
const toCheck = async (p, h) => { for (let i = 0; i < 2 && !(await visible(p, tid("document-facts"))); i += 1) { await press(p, h, tid("step-next")); await h.sleep(500); } await waitFor(p, tid("document-facts")); };
const az = (text) => ({ az: text, ru: "", en: "" });

const FILES = process.env.FILM_FILES_DIR || "video/.tmp-guides/files";
const monthBack = (back) => { const at = new Date(Date.now() + 4 * 3600_000); at.setUTCDate(1); at.setUTCMonth(at.getUTCMonth() - back); return at.toISOString().slice(0, 7); };
const hook = (ready, text, title, sub) => ({ ready, voice: az(text), do: async (p, l, h) => { await words(p, h, { title, sub }); await h.holdUntil(0.97); } });
const end = (route, ready, text, title, chips) => ({
  route, ready, voice: az(text),
  do: async (p, l, h) => { await back(p, route, ready); await h.holdUntil(0.4); await words(p, h, { logo: true, title, chips, url: "leaddrivecrm.org" }); await h.holdUntil(0.98); await h.sleep(1600); },
});
/** The recorder does not load a page it believes it is on: a film that left it by a button is brought back here. */
const back = async (p, route, ready) => { const to = new URL(route, p.url()), at = new URL(p.url()); if (at.pathname === to.pathname) return; await open(p, route); if (ready) await waitFor(p, ready); };
const scene = (route, ready, text, act) => ({ ...(route ? { route } : {}), ...(ready ? { ready } : {}), voice: az(text), do: async (p, l, h) => { if (route) await back(p, route, ready); else await h.clearOverlays(); await act(p, h, l); } });

const HR = "/mtm/attendance", phones = {};
const PAYMENT = (name) => `${tid("pay-row")}:has-text('${name}')`;
const SHORT = (name) => `${tid("supply-list")} li:has-text('${name}')`;
const COUNTED = (name) => `${tid("count-cards")} article:has-text('${name}')`;
const FINDING = (kind) => `${tid("expense")}[data-kind='${kind}']`;
const LEAVE = "[data-testid^='leave-request-']:has-text('Aynur Məmmədova')";

export default {
  "finance-trailer": {
    route: "/finance", title: az("Maliyyəçi üçün LeadDrive"), posterAfterScene: 2,
    scenes: [
      hook(tid("money-today"), "Rəhbər soruşur: bu gün nə qədər pulumuz var? Siz isə bankı açırsınız, sonra Exceli, sonra da kimin nə vaxt ödəyəcəyini xatırlayırsınız. Tanışdır?",
        "Bu gün nə qədər pulumuz var?", "Cavab üçün neçə fayl açırsınız?"),
      scene(null, null, "LeadDrive-da cavab bir səhifədədir. Bankda və kassada nə qədər pul var, nə qədəri həqiqətən sərbəstdir, debitor və kreditor borclarınız nə qədərdir.",
        (p, h) => walk(p, h, [[0.26, tid("today-cash")], [0.48, tid("today-free")], [0.68, tid("today-owed")], [0.84, tid("today-owe")]])),
      scene(null, null, "Səhəri nədən başlamalı? Proqram bu günün işlərini özü yığır: kimə xatırlatmaq, kimə ödəmək, hansı ödənişə razılıq vermək lazımdır.",
        (p, h) => walk(p, h, [[0.2, tid("panel-todo")], [0.5, tid("todo-late")], [0.66, tid("todo-pay")], [0.8, tid("todo-agree")]])),
      scene("/invoices/create", "#invoice-company", "Müştəriyə hesab yazmaq bir neçə dəqiqəlik işdir. Müştərini seçirsiniz, xidmətə basırsınız, hesab isə sağda gözünüzün qabağında yaranır.",
        async (p, h) => { await h.holdUntil(0.2); await type(p, h, "#invoice-company", "Nərgiz", 0.36); await waitFor(p, tid("company-picker-option")); await press(p, h, `${tid("company-picker-option")}:has-text('Nərgiz')`); await h.holdUntil(0.58); await press(p, h, `${tid("form-product")}:has-text('Loqo dizaynı')`); await h.holdUntil(0.76); await h.moveTo([tid("form-sheet")]); await h.holdUntil(0.95); }),
      scene("/invoices", tid("invoice-row"), "Kim gecikir? Siyahının başında gecikənlər durur, neçə gün gecikdikləri də yazılıb. Hamısına nəzakətli xatırlatma göndərmək üçün bir düymə bəsdir.",
        async (p, h) => { await h.holdUntil(0.24); await show(p, h, `${tid("invoice-row")} >> nth=0`); await h.holdUntil(0.66); await press(p, h, tid("remind-late")); await waitFor(p, tid("pick-late")); await h.holdUntil(0.95); }),
      scene("/invoices?view=customers", tid("customer-row"), "Debitor borclarına müştərilər üzrə baxırsınız: kim cəmi nə qədər borcludur, hansı hesablar üzrə. Zəng etməzdən əvvəl bütün mənzərə qarşınızdadır.",
        async (p, h) => { await h.holdUntil(0.24); await show(p, h, `${tid("customer-row")} >> nth=0`); await h.holdUntil(0.46); await press(p, h, `${tid("customer-open")} >> nth=0`); await h.holdUntil(0.7); await show(p, h, `${tid("customers")} a[href^='/invoices/'] >> nth=0`); await h.holdUntil(0.95); }),
      scene("/finance/pay/new", tid("read-file"), "İndi isə bizim ödənişlər. Təchizatçının hesabını əllə köçürmürsünüz: faylı və ya şəkli seçirsiniz, proqram adı, məbləği və son günü özü oxuyur.",
        async (p, h) => { await h.holdUntil(0.2); await file(p, h, tid("choose-file"), tid("file-input"), `${FILES}/hesab-RC-0931.pdf`); await waitFor(p, tid("form-supplier"), 20000); await h.holdUntil(0.7); await h.moveTo([tid("pay-document")]); await h.holdUntil(0.82); await show(p, h, "#pay-amount"); await h.holdUntil(0.95); }),
      scene("/finance/pay", tid("pay-rule"), "Böyük ödənişlər rəhbərin razılığını gözləyir. Hansı məbləğdən yuxarı, bunu özünüz təyin edirsiniz. Rəhbər siyahıda bir düyməyə basır, vəssalam.",
        async (p, h) => { await h.holdUntil(0.22); await show(p, h, tid("pay-rule")); await h.holdUntil(0.62); await show(p, h, PAYMENT("Texno Anbar")); await h.moveTo([`${PAYMENT("Texno Anbar")} ${tid("row-agree")}`]); await h.holdUntil(0.95); }),
      scene("/finance/bank", tid("bank-hero"), "Bank çıxarışı ilə saatlarla oturmağa ehtiyac yoxdur. Faylı yükləyirsiniz, proqram hər sətrin hansı hesaba aid olduğunu tapır, siz yoxlayıb birdəfəyə təsdiqləyirsiniz.",
        async (p, h) => { await h.holdUntil(0.24); await press(p, h, tid("bank-upload")); await waitFor(p, tid("choose-file")); await file(p, h, tid("choose-file"), tid("statement-file"), `${FILES}/cixaris-son-hefte.csv`); await waitFor(p, tid("hero-check"), 20000); await h.holdUntil(0.6); await press(p, h, tid("hero-check")); await waitFor(p, tid("bank-pick")); await h.holdUntil(0.84); await h.moveTo([tid("pick-go")]); await h.holdUntil(0.95); }),
      scene("/finance/forecast", tid("forecast-hero"), "Bəs üç həftədən sonra pul çatacaqmı? Proqnoz on üç həftə qabağı göstərir. Çətin həftəni o gələndə yox, əvvəlcədən görürsünüz.",
        (p, h) => walk(p, h, [[0.3, tid("forecast-headline")], [0.54, tid("forecast-chart")], [0.76, tid("week-1")]])),
      scene("/finance/forecast?view=plan", tid("plan-answer"), "Yeni filial açmaq istəyirsiniz? Əvvəlcə burada yoxlayın: məbləği yazın, proqram desin, pulunuz buna çatır, ya yox.",
        async (p, h) => { await h.holdUntil(0.12); await h.moveTo(["[data-choice='branch']"]); await h.holdUntil(0.44); await type(p, h, tid("plan-once"), "12000", 0.64); await show(p, h, tid("plan-headline")); await h.holdUntil(0.95); }),
      scene("/finance/funds", tid("funds-hero"), "Hesabdakı pulun içində vergi də var, maaş da. Proqram onları kənara ayırır ki, sabahkı vergini bu gün xərcləməyəsiniz.",
        async (p, h) => { await h.holdUntil(0.34); await h.moveTo([`${tid("funds-cut")} a >> nth=0`]); await h.holdUntil(0.72); await h.moveTo([tid("funds-free")]); await h.holdUntil(0.95); }),
      scene("/finance/e-qaime", tid("eqaime-hero"), "Elektron qaimələr də buradadır: Chrome genişlənməsi onları vergi portalından oxuyur. Hansı cavab gözləyir, hansının ödənişi hələ yazılmayıb, dərhal görünür.",
        (p, h) => walk(p, h, [[0.5, tid("group-answer")], [0.76, `${tid("row-pay")} >> nth=0`]])),
      scene("/finance/e-qaime?view=sums", tid("eqaime-sums"), "Üstəlik, proqram təchizatçıların qiymətlərini izləyir. Mal bahalaşıbsa, bunu görürsünüz və danışığa əlinizdə rəqəmlə gedirsiniz.",
        (p, h) => walk(p, h, [[0.14, `${tid("sums-net")} >> nth=0`], [0.48, tid("sums-prices")]])),
      end("/finance", tid("money-today"), "Proqram pulu özü köçürmür: qərar həmişə sizindir. Amma rəhbər növbəti dəfə soruşanda cavabınız hazır olacaq. LeadDrive. Maliyyə.",
        "Cavabınız həmişə hazırdır", ["Hesablar", "Ödənişlər", "Bank", "Proqnoz", "E-qaimə"]),
    ],
  },
  "accounting-trailer": {
    route: "/accounting", title: az("Mühasib üçün LeadDrive"), posterAfterScene: 2,
    scenes: [
      hook(tid("panel-eqaime"), "Ayın sonudur. Qaimələr, çıxarışlar, ə-də-ve, uyğunlaşdırma aktları. Hamı evə gedir, mühasib isə qalır. Bu ay da belə olacaq?",
        "Ay sonu. Yenə gecəyə qalırsınız?", "Gəlin görək, nəyi proqrama tapşırmaq olar"),
      scene(null, null, "LeadDrive-da mühasibat bu səhifədən başlayır. Bu ay nə almısınız, nə satmısınız, ə-də-ve nə qədərdir və hansı iş sizi gözləyir.",
        async (p, h) => { if (await visible(p, tid("guide-close"))) await h.click([tid("guide-close")]); await walk(p, h, [[0.34, tid("month-bought")], [0.5, tid("month-sold")], [0.66, tid("month-vat")], [0.82, tid("panel-eqaime")]]); }),
      scene("/warehouse/eqaime", tid("eqaime-rows"), "Mal elektron qaimə ilə gəlir. Qaimə artıq proqramdadır, onu bir daha yazmırsınız: «Anbara qəbul et» basırsınız, sətirlər hazır açılır.",
        async (p, h) => { const bill = `${tid("eqaime-rows")} [data-testid^='eqaime-']:has-text('Kofe İdxal')`; await h.holdUntil(0.3); await show(p, h, bill); await h.holdUntil(0.62); await press(p, h, `${bill} [data-testid^='receive-']`); await waitFor(p, tid("supplier-words")); await h.holdUntil(0.95); }),
      scene("/accounting/bank/statement", tid("statement-drop"), "Bank çıxarışını yükləyirsiniz. Proqram pulun kimdən gəldiyini tanıyır və hansı qaiməni bağladığını təklif edir. Şübhəli sətri isə sizdən soruşur.",
        async (p, h) => { await h.holdUntil(0.1); await file(p, h, tid("statement-choose"), "input[type=file]", `${FILES}/bank-cixarisi.csv`); await waitFor(p, `${tid("statement-ask-account")}, ${tid("statement-shelves")}`); await h.holdUntil(0.34); if (await visible(p, tid("statement-ask-account"))) await press(p, h, "[data-testid^='statement-account-']:has-text('Nümunə Bank')"); await waitFor(p, tid("statement-shelves")); await h.holdUntil(0.6); await show(p, h, tid("shelf-ready")); await h.holdUntil(0.8); await show(p, h, "[data-testid^='question-'] >> nth=0"); await h.holdUntil(0.95); }),
      scene("/accounting/bank", tid("money-feed"), "Bəs müxabirləşmələr? Onları əl ilə yazmırsınız, sənəd özü yazır. İstənilən ödənişi açın, uçotda nə yazıldığını görün.",
        async (p, h) => { const row = "[data-testid^='money-row-']:has-text('Bağ Restoranı')"; await h.holdUntil(0.46); await show(p, h, row); await h.holdUntil(0.6); await press(p, h, row); await waitFor(p, tid("document-entries")); await h.holdUntil(0.88); await press(p, h, tid("document-entries")); }),
      scene(null, tid("entry-groups"), "Debet, kredit və yanında sadə sözlə izah: alıcının borcu azaldı, bankda pul artdı. Yeni başlayan da anlayır, yoxlayan da.",
        (p, h) => walk(p, h, [[0.06, tid("entry-receipt.customer-1-dt")], [0.24, tid("entry-receipt.customer-1-ct")], [0.5, tid("group-receipt.customer")]])),
      scene("/accounting/reports/debts", tid("debts-figures"), "Debitor borcları: kim bizə borcludur və nə vaxtdan. Borclar yaşına görə bölünür. Hər rəqəmə basıb onun hansı sənəddən yarandığını görmək olur.",
        (p, h) => walk(p, h, [[0.12, tid("debts-whole")], [0.38, tid("debts-ages")]])),
      scene("/accounting/reconciliations/new", tid("party-pick"), "Uyğunlaşdırma aktı? Müştərini seçirsiniz, akt hazırdır. Müştərinin rəqəmi fərqlidirsə, proqram fərqi dərhal göstərir.",
        async (p, h) => { await h.holdUntil(0.24); await press(p, h, `${tid("party-pick")} button:has-text('Sahil Kafe') >> nth=0`); await waitFor(p, tid("act-flow")); await h.holdUntil(0.6); await type(p, h, tid("act-theirs"), "1200", 0.74); await show(p, h, tid("act-difference")); await h.holdUntil(0.95); }),
      scene(`/accounting/vat?month=${monthBack(1)}`, tid("vat-equation"), "Ayın ə-də-ve-si bir sətirdədir: nə hesablanıb, nə əvəzləşdirilir, büdcəyə nə qalır. Əvəzləşməyən məbləğin səbəbi də yazılıb.",
        (p, h) => walk(p, h, [[0.3, tid("sum-charged")], [0.46, tid("sum-taken")], [0.6, tid("sum-due")], [0.78, tid("vat-offset")]])),
      scene("/accounting/reports/express", tid("express-title"), "Səhvi vergidən əvvəl özünüz tapın. Ekspress yoxlama uçota bir düymə ilə baxır və tapdığı hər şeyin yanında onu düzəltmək üçün keçid qoyur.",
        async (p, h) => { await h.holdUntil(0.36); await press(p, h, tid("express-run")); await waitFor(p, tid("express-count"), 40000); await h.holdUntil(0.7); await show(p, h, `${tid("express-found")} li >> nth=0`); await h.holdUntil(0.95); }),
      scene("/accounting/month", tid("step-check"), "Ayı bağlamaq da üç addımdır. Proqram əvvəlcə nəyin çatmadığını deyir, sonra ayı bağlayır, sonda isə heç kim köhnə aya toxuna bilmir.",
        (p, h) => walk(p, h, [[0.24, tid("step-check")], [0.42, tid("check-drafts")], [0.62, tid("step-close")], [0.8, tid("step-ban")]])),
      scene("/accounting/reports", tid("home-asks"), "Hesabatlar sual kimi durur: pul hara getdi, balans necədir. Əsas vəsaitlər və köhnəlmə, valyuta, gömrük, təhtəlhesab pullar da eyni uçotun içindədir.",
        async (p, h) => { await h.holdUntil(0.12); await show(p, h, tid("ask-money")); await h.holdUntil(0.28); await show(p, h, tid("ask-balance")); await h.holdUntil(0.46); await words(p, h, { title: "Hamısı bir uçotda", chips: ["Əsas vəsaitlər", "Valyuta", "Gömrük", "Təhtəlhesab pullar", "Əmək haqqı"] }); await h.holdUntil(0.97); }),
      scene("/accounting/profit", tid("profit-ladder"), "Və rəhbərin ən sevdiyi sual: bu ay nə qazandıq? Satışdan mənfəətə qədər hər addım görünür. Mənfəət vergisini də proqram hesablaya bilər.",
        (p, h) => walk(p, h, [[0.34, tid("step-sold")], [0.5, tid("step-cost")], [0.64, tid("step-profit")], [0.8, tid("profit-year")]])),
      scene("/accounting/month/compare", tid("compare-title"), "Köhnə proqramdan keçmək qorxuludur, bilirik. Ona görə ayı köhnə proqramla yanaşı aparırsınız, hər hesabı tutuşdurursunuz və düz gələndə keçirsiniz.",
        (p, h) => walk(p, h, [[0.4, tid("compare-month")], [0.64, tid("compare-row-205.01")]])),
      end("/accounting", tid("panel-eqaime"), "Son söz yenə mühasibindir. Təkrar iş isə proqramındır. Bu ay evə vaxtında gedin. LeadDrive. Mühasibat.",
        "Bu ay evə vaxtında gedin", ["E-qaimə", "Bank", "ƏDV", "Ayın bağlanması", "Hesabatlar"]),
    ],
  },
  "personnel-trailer": {
    route: HR, title: az("Kadr mütəxəssisi üçün LeadDrive"), posterAfterScene: 2,
    scenes: [
      hook(tid("attendance-today-arrived"), "Saat ona az qalıb. Kim gəlib, kim gecikir, kim məzuniyyətdədir? Şöbələrə zəng edirsiniz, jurnala baxırsınız, tabeli isə ayın sonunda yenə əllə yığırsınız.",
        "Bu gün kim işdədir?", "Cavab üçün neçə nəfərə zəng edirsiniz?"),
      scene(null, null, "LeadDrive-da cavab açılan kimi görünür: neçə nəfər işdədir, kim gecikib, kim gəlməyib və niyə.",
        (p, h) => walk(p, h, [[0.3, tid("attendance-today-arrived")], [0.52, tid("attendance-today-late")], [0.74, tid("attendance-today-absent")]])),
      scene(null, null, "Necə? Əməkdaşın telefonunda «Time» tətbiqi var. Səhər bir düyməyə basır, axşam bir düyməyə. Ofisin girişində isə QR kod qoymaq olur.",
        async (p, h, l) => { const phone = phones.day = await phoneOf(p, h, l, "aynur", { place: "middle" }); await phone.come(); await h.holdUntil(0.3); await phone.press("time-tab-OwnWorkday"); await phone.see("office-workday-action"); await h.holdUntil(0.97); await phone.away(); }),
      scene(`${HR}/timesheet`, tid("attendance-month-grid"), "Tabel gün ərzində özü yığılır. Ayın sonunda saat saymırsınız: hər xanaya basıb həmin günün nə vaxt başladığını və bitdiyini görmək olur.",
        async (p, h) => { await h.holdUntil(0.2); await show(p, h, `${tid("attendance-month-person")} >> nth=1`); await h.holdUntil(0.6); await press(p, h, tid("attendance-filter-late")); await h.holdUntil(0.95); }),
      scene(`${HR}/explanations`, tid("attendance-explanation-row"), "Kimsə gecikib? İzahatı kağızda yox, telefonda istəyirsiniz. Əməkdaş səbəbi yazır, siz qəbul edirsiniz və hamısı bir yerdə qalır.",
        (p, h) => walk(p, h, [[0.3, tid("attendance-explanation-row")], [0.6, tid("attendance-explanation-answer")]])),
      scene(`${HR}/leave`, LEAVE, "Məzuniyyət sorğusu da telefondan gəlir. Neçə gün qaldığı yanında yazılıb. Təsdiqləyirsiniz, cavab dərhal əməkdaşın telefonuna düşür.",
        async (p, h, l) => { await h.holdUntil(0.24); await show(p, h, `${LEAVE} >> ${tid("leave-request-balance")}`); await h.holdUntil(0.48); const phone = await phoneOf(p, h, l, "aynur"); await press(p, h, `${LEAVE} button >> nth=0`); await phone.come(); await phone.push(); await h.holdUntil(0.98); await phone.away(); }),
      scene(`${HR}/leave?tab=calendar`, tid("leave-calendar"), "Kim nə vaxt istirahətdədir, təqvimdə görünür. Bir şöbədən hamının eyni vaxtda getməsinin qarşısını əvvəlcədən alırsınız. Əmr də hazırdır.",
        async (p, h) => { await h.holdUntil(0.1); await show(p, h, tid("leave-calendar")); await h.holdUntil(0.34); await show(p, h, "[data-testid^='leave-span-']"); await h.holdUntil(0.8); await press(p, h, tid("attendance-tab-orders")); await h.holdUntil(0.96); }),
      scene(`${HR}/documents`, tid("document-tile-template-contract"), "Əmək müqaviləsi, mükafat əmri, arayış. Nümunə hazırdır, ad, vəzifə və maaş kartdan gəlir. Əməkdaş sənədi telefonunda açıb imzalayır.",
        async (p, h) => { await walk(p, h, [[0.06, tid("document-tile-template-contract")], [0.2, tid("document-tile-template-bonus")], [0.32, tid("document-tile-certificate-work")]]); }),
      scene(`${HR}/people?tab=files`, tid("files-title"), "Şəxsi işi də siz doldurmursunuz. Əməkdaşa sorğu göndərirsiniz, o, məlumatlarını və sənədlərin şəklini özü yazır. Sizə yoxlamaq qalır.",
        async (p, h) => { await h.holdUntil(0.3); await show(p, h, tid("files-title")); await h.holdUntil(0.95); }),
      scene(`${HR}/payroll`, tid("payroll-path"), "Ən ağır iş əmək haqqıdır. Proqram günləri, maaşı, məzuniyyəti və mükafatı artıq toplayıb. Sizdən yalnız bilmədiyini soruşur.",
        async (p, h) => { for (const [at, step] of [[0.24, 1], [0.36, 2], [0.48, 3], [0.58, 4]]) { await h.holdUntil(at); await h.moveTo([`${tid("payroll-path")} li:nth-child(${step})`]); } await h.holdUntil(0.76); await press(p, h, tid("payroll-sector-private")); await waitFor(p, tid("payroll-question")); await h.holdUntil(0.96); }),
      scene(null, null, "Hər sual bir düymədir. Cavab verdikcə vergi və sığorta da hesablanır, sonda hər əməkdaşın hesablama vərəqəsi öz telefonunda olur.",
        async (p, h) => { await h.holdUntil(0.12); await show(p, h, tid("payroll-question")); await h.holdUntil(0.3); await press(p, h, tid("payroll-answer-no")); await h.holdUntil(0.6); await show(p, h, tid("payroll-question")); await h.holdUntil(0.95); }),
      scene(`${HR}/hiring`, tid("hiring-today"), "Yeni işçi axtarırsınız? Namizədlər bir lövhədədir. Kimə zəng etmək, kiminlə görüşmək lazımdır, proqram səhər özü deyir.",
        (p, h) => walk(p, h, [[0.24, tid("hiring-vacancy")], [0.5, tid("hiring-waiting-call")], [0.7, tid("hiring-waiting-meeting")]])),
      scene(`${HR}/property`, tid("property-person"), "Noutbuk kimdədir, ofisin açarı kimdədir? Verilən hər əşya adın yanında yazılır və işdən çıxanda heç nə unudulmur.",
        (p, h) => walk(p, h, [[0.16, `${tid("property-person")} >> nth=0`], [0.6, tid("property-count")]])),
      scene(`${HR}/announcements`, tid("announcements-page"), "Elanı bir dəfə yazırsınız, hamının telefonuna çatır. Yaxınlaşan ad günləri də yanındadır ki, kimsə yaddan çıxmasın.",
        async (p, h) => { await h.holdUntil(0.06); await press(p, h, tid("announcement-new")); await waitFor(p, tid("announcement-form")); await type(p, h, tid("announcement-title"), "Bayram tədbiri: 30 dekabr, saat 17:00", 0.5); await h.holdUntil(0.62); await show(p, h, tid("birthdays-card")); await h.holdUntil(0.95); }),
      scene(`${HR}/analytics`, tid("people-headline"), "Rəhbər hesabat istəyəndə isə bu səhifəni açırsınız: neçə nəfər gəlib, neçə nəfər gedib, gecikmələr azalıb, yoxsa artıb.",
        async (p, h) => { await h.holdUntil(0.4); await show(p, h, "[data-tile='moves']"); await h.holdUntil(0.7); await h.moveTo(["[data-tile='late']"]); await h.holdUntil(0.95); }),
      end(HR, tid("attendance-today-arrived"), "Kağız azalır, zəng azalır, insanlara vaxt qalır. Kadr işi də elə bunun üçündür. LeadDrive. Kadr uçotu.",
        "Kağıza yox, insanlara vaxt", ["Tabel", "Məzuniyyət", "Sənədlər", "Əmək haqqı", "Vakansiyalar"]),
    ],
  },
  "warehouse-trailer": {
    route: "/warehouse", title: az("Təchizat və anbar üçün LeadDrive"), posterAfterScene: 2,
    scenes: [
      hook(tid("panel-receive"), "Müştəri gəlib, pulu hazırdır, mal isə rəfdə yoxdur. Təchizatçıya zəng edirsiniz: bir həftəyə gələr. Müştəri isə bir həftə gözləmir.",
        "Mal niyə həmişə birdən qurtarır?", "Bəlkə də birdən qurtarmır"),
      scene(null, null, "LeadDrive-da anbar bu səhifədən başlayır. Bu gün nə gəlib, nə çıxıb, hansı iş gözləyir. Qəbul, satış, köçürmə, sayım, hər biri bir düymədir.",
        async (p, h) => { if (await visible(p, tid("guide-close"))) await h.click([tid("guide-close")]); await walk(p, h, [[0.3, tid("figure-in")], [0.42, tid("figure-out")], [0.58, tid("panel-receive")], [0.7, tid("panel-sale")], [0.8, tid("panel-count")]]); }),
      scene("/warehouse/supply", SHORT("Kağız stəkan"), "Proqram hər gün satışlara baxır və əvvəlcədən deyir: bu mal nə vaxt qurtaracaq, yenisi isə neçə günə gələcək. Yəni bu gün sifariş vaxtıdır.",
        async (p, h) => { await h.holdUntil(0.2); await show(p, h, SHORT("Kağız stəkan")); await h.holdUntil(0.6); await show(p, h, `${SHORT("Kağız stəkan")} ${tid("supply-word")}`); await h.holdUntil(0.95); }),
      scene(null, null, "Nə qədər almaq? Onu da hesablayıb: satışa, yola və ehtiyata görə, bütöv qutularla. Sorğu sağda hazırdır, məbləği də yazılıb.",
        async (p, h) => { await h.holdUntil(0.14); await show(p, h, `${SHORT("Kağız stəkan")} input`); await h.holdUntil(0.58); await show(p, h, tid("supply-request")); await h.holdUntil(0.8); await show(p, h, tid("request-sum")); await h.holdUntil(0.95); }),
      scene(null, null, "«Təchizata göndər» basırsınız və sorğu təchizat şöbəsindədir. Nə mesaj yazmaq lazımdır, nə də siyahını köçürmək.",
        async (p, h) => { await h.holdUntil(0.06); await press(p, h, tid("request-send")); await waitFor(p, tid("supply-sent")); await h.holdUntil(0.5); await show(p, h, tid("supply-sent")); await h.holdUntil(0.95); }),
      scene("/procurement/requests", "main a[href*='/procurement/requests/']", "Təchizatçı üçün isə bütün sorğular bir siyahıdadır. Təkliflər müqayisə olunur, sifariş verilir, gecikən təchizatçını proqram özü xatırladır.",
        async (p, h) => { await h.holdUntil(0.2); await show(p, h, "main a[href*='/procurement/requests/'] >> nth=0"); await h.holdUntil(0.46); await press(p, h, "main a[href*='/procurement/requests/'] >> nth=0"); await h.holdUntil(0.96); }),
      scene("/warehouse/receipts/new", `${tid("usual-parties")} button`, "Mal gəldi. Təchizatçını seçirsiniz və davam edirsiniz. Əlinizdə skaner varsa, malın adını axtarmağa ehtiyac yoxdur.",
        async (p, h) => { await h.holdUntil(0.2); await press(p, h, `${tid("usual-parties")} button:has-text('Kofe İdxal')`); await h.holdUntil(0.5); await press(p, h, tid("step-next")); await waitFor(p, tid("scan-strip")); await h.holdUntil(0.7); await show(p, h, tid("scan-strip")); await h.holdUntil(0.95); }),
      scene(null, tid("scan-strip"), "Qutunu oxudursunuz, sətir özü yaranır. Bir də oxudursunuz, say artır. Qaimə elektrondursa, onu da yenidən yazmırsınız.",
        async (p, h) => { await h.holdUntil(0.08); await scan(p, "4760012000257"); await waitFor(p, tid("line-quantity-1")); await h.holdUntil(0.38); await scan(p, "4760012000257"); await h.holdUntil(0.52); await show(p, h, tid("line-quantity-1")); await h.holdUntil(0.95); }),
      scene("/warehouse/labels", "main h1", "Ştrixkodu olmayan mala kodu proqram verir, etiketi də buradan çap edirsiniz. Rəfdə nəyin nə olduğunu təxmin etmirsiniz.",
        async (p, h) => { const goods = `${tid("labels-receipts")} a >> nth=0`; await waitFor(p, goods); await h.holdUntil(0.1); await press(p, h, goods); await waitFor(p, tid("labels-drawn")); await h.holdUntil(0.46); await show(p, h, tid("labels-drawn")); await h.holdUntil(0.95); }),
      scene("/warehouse/reports/stock", `${tid("stock-cards")} button`, "Hansı anbarda nə qədər qalıb? Hər mal bir kartdır. Rəqəm qəribə görünürsə, üstünə basın: nə vaxt gəlib, kimə gedib, hamısı yazılıb.",
        async (p, h) => { await h.holdUntil(0.24); await h.moveTo([`${tid("stock-cards")} button >> nth=1`]); await h.holdUntil(0.52); await press(p, h, `${tid("stock-cards")} button:has-text('Qəhvə dənəli')`); await waitFor(p, `${tid("stock-story")} li`); await h.holdUntil(0.76); await show(p, h, `${tid("stock-story")} li >> nth=1`); await h.holdUntil(0.95); }),
      scene("/warehouse/stocktakings/new", tid("count-start"), "Sayım günü anbarı bağlamağa ehtiyac yoxdur, bir rəfdən başlayın. Yerində olanı bir düymə ilə təsdiqləyirsiniz, fərqi isə proqram tapır.",
        async (p, h) => { if (await visible(p, tid("guide-close"))) await h.click([tid("guide-close")]); await h.holdUntil(0.16); await press(p, h, `${tid("warehouse-cards")} button:has-text('Mağaza')`); await h.holdUntil(0.34); await press(p, h, tid("count-begin")); await waitFor(p, `${tid("count-cards")} article`); await h.holdUntil(0.6); await press(p, h, `${COUNTED("Bal")} [data-testid^='shelf-same-']`); await h.holdUntil(0.76); await type(p, h, `${COUNTED("Kağız stəkan")} input`, "380", 0.88); await h.holdUntil(0.96); }),
      scene("/warehouse/prices", tid("price-rows"), "Topdan və pərakəndə qiymət də bir siyahıdadır. Müştərinin hansı qiymətlə aldığını proqram bilir, satışda onu özü qoyur.",
        async (p, h) => { await h.holdUntil(0.16); await show(p, h, `${tid("price-rows")} li:has-text('Qəhvə dənəli')`); await h.holdUntil(0.95); }),
      scene("/warehouse/documents", "main h1", "Qəbul, satış, silinmə, köçürmə. Hər sənəd yerindədir və lazım olanda tapılır. Mühasib də eyni rəqəmləri görür, aranızda mübahisə qalmır.",
        async (p, h) => { await h.holdUntil(0.24); await show(p, h, "main h1"); await h.holdUntil(0.95); }),
      end("/warehouse", tid("panel-receive"), "Mal birdən qurtarmır. Sadəcə, kimsə vaxtında baxmalıdır. Qoy buna proqram baxsın. LeadDrive. Təchizat və anbar.",
        "Rəf boş qalmasın", ["Ehtiyat", "Təchizat", "Ştrixkod", "Sayım", "Qiymətlər"]),
    ],
  },
  "warehouse-trailer-order": {
    route: "/invoices", title: az("Bir şirkət, bir proqram: üç hadisə"), posterAfterScene: 2,
    scenes: [
      hook(tid("invoice-shipped"), "Satış bir proqramda, anbar başqasında, mühasibat üçüncüsündə, kadrlar isə Exceldə. Eyni rəqəm dörd dəfə yazılır və dördü də fərqli çıxır. Tanışdır?",
        "Eyni rəqəmi neçə dəfə yazırsınız?", "Üç hadisəyə baxaq"),
      scene(null, null, "Birinci hadisə. Dəniz Otel mal sifariş edib, hesab göndərilib. Mal çıxıbmı? Zəng etməyə ehtiyac yoxdur, bunu hesabın özü deyir: yüklənməyib.",
        async (p, h) => { await words(p, h, { title: "1. Müştəri mal sifariş edir", chips: ["Maliyyə", "Anbar", "Mühasibat"] }); await h.holdUntil(0.28); await h.clearOverlays(); await show(p, h, `${tid("invoice-row")}:has-text('Dəniz')`); await h.holdUntil(0.7); await h.moveTo([tid("invoice-shipped")]); await h.holdUntil(0.92); await h.click([`${tid("invoice-row")}:has-text('Dəniz') a`]); }),
      scene(null, tid("invoice-books"), "Hesabın içində pul və mal yanaşıdır: nə qədər ödənilib, nə qədər göndərilib. Satıcı buradan «Malı göndər» basır.",
        async (p, h) => { await h.holdUntil(0.14); await show(p, h, tid("invoice-came")); await h.holdUntil(0.44); await h.moveTo([tid("invoice-left")]); await h.holdUntil(0.84); await press(p, h, tid("invoice-ship")); }),
      scene(null, tid("document-by-steps"), "Anbarda satış sənədi hazır açılır: alıcı, mallar, qiymətlər hesabdan keçib. Anbardar yalnız yoxlayır və keçirir.",
        async (p, h) => { await toCheck(p, h); await h.holdUntil(0.3); await show(p, h, tid("fact-counterparty")); await h.holdUntil(0.46); await show(p, h, tid("fact-goods")); await h.holdUntil(0.62); await show(p, h, tid("stock-change")); await h.holdUntil(0.84); await press(p, h, tid("step-post")); await waitFor(p, tid("document-done"), 20000); await top(p); }),
      scene(null, tid("document-entries"), "Qalıq dərhal azaldı. Mühasib isə hələ heç nə etməyib, amma onun işi artıq görülüb. Baxaq, uçotda nə yazıldı.",
        async (p, h) => { await h.holdUntil(0.1); await show(p, h, tid("document-done")); await h.holdUntil(0.56); await show(p, h, tid("document-entries")); await h.holdUntil(0.9); await press(p, h, tid("document-entries")); }),
      scene(null, tid("entry-groups"), "Gəlir, müştərinin borcu, ə-də-ve. Yazılışları sənədin özü yaratdı, mühasib onlara baxıb yoxlayır.",
        async (p, h) => { await h.holdUntil(0.1); await show(p, h, `${tid("entry-groups")} [data-testid^='group-'] >> nth=0`); await h.holdUntil(0.5); await show(p, h, `${tid("entry-groups")} [data-testid^='group-'] >> nth=1`); await h.holdUntil(0.95); }),
      scene(null, null, "Pul gələndə də eyni hesabdan davam edirsiniz: ödəniş hazır açılır, məbləğ yazılıb. Borc bağlanır və satıcı, mühasib, rəhbər eyni rəqəmi görür.",
        async (p, h) => { await open(p, "/invoices"); await waitFor(p, `${tid("invoice-row")}:has-text('Dəniz') a`); await h.holdUntil(0.12); await press(p, h, `${tid("invoice-row")}:has-text('Dəniz') a`); await waitFor(p, tid("invoice-pay")); await h.holdUntil(0.4); await press(p, h, tid("invoice-pay")); await waitFor(p, tid("payment-amount")); await h.holdUntil(0.6); await show(p, h, tid("payment-amount")); await h.holdUntil(0.95); }),
      scene(null, null, "Hesab bir dəfə yazıldı. Anbara da, mühasibata da onu proqram özü çatdırdı.",
        async (p, h) => { await words(p, h, { title: "Bir hesab. Üç şöbə. Sıfır köçürmə.", chips: ["Hesab", "Yükləmə", "Yazılış", "Ödəniş"] }); await h.holdUntil(0.98); }),
    ],
  },
  "warehouse-trailer-supply": {
    route: "/warehouse/supply", title: az("Bir şirkət, bir proqram: mal qurtarır"), posterAfterScene: 1,
    scenes: [
      scene(null, SHORT("Kağız stəkan"), "İkinci hadisə. Mal qurtarır. Satıcı satır, proqram isə bu satışlara baxıb anbara deyir: sifariş vaxtıdır, bu qədər də lazımdır.",
        async (p, h) => { await words(p, h, { title: "2. Mal qurtarır", chips: ["Satış", "Anbar", "Təchizat", "Mühasibat"] }); await h.holdUntil(0.3); await h.clearOverlays(); await show(p, h, SHORT("Kağız stəkan")); await h.holdUntil(0.7); await show(p, h, `${SHORT("Kağız stəkan")} input`); await h.holdUntil(0.95); }),
      scene(null, null, "Anbardar bir düyməyə basır və sorğu təchizata gedir. Mallar, miqdar, son qiymətlər, hamısı içindədir.",
        async (p, h) => { await h.holdUntil(0.1); await show(p, h, tid("supply-request")); await h.holdUntil(0.36); await press(p, h, tid("request-send")); await waitFor(p, tid("supply-sent")); await h.holdUntil(0.7); await show(p, h, tid("supply-sent")); await h.holdUntil(0.95); }),
      scene("/procurement/requests", "main a[href*='/procurement/requests/']", "Təchizatçı həmin sorğunu öz siyahısında görür. Təklifləri yığır, sifariş verir. Yenidən yazdığı bir sətir belə yoxdur.",
        async (p, h) => { await h.holdUntil(0.2); await show(p, h, "main a[href*='/procurement/requests/'] >> nth=0"); await h.holdUntil(0.95); }),
      scene("/warehouse/supply", tid("supply-group-coming"), "Anbar isə görür ki, mal artıq yoldadır. Ona görə proqram onu ikinci dəfə sifariş etməyi təklif etmir.",
        async (p, h) => { await h.holdUntil(0.14); await press(p, h, tid("supply-group-coming")); await waitFor(p, tid("supply-list")); await h.holdUntil(0.5); await show(p, h, `${tid("supply-list")} li >> nth=0`); await h.holdUntil(0.95); }),
      scene("/warehouse/receipts/new", `${tid("usual-parties")} button`, "Mal gəldi. Anbardar təchizatçını seçir, qutunu skanerlə oxudur, sayını yazır və qəbulu keçirir.",
        async (p, h) => { await h.holdUntil(0.1); await press(p, h, `${tid("usual-parties")} button:has-text('Kofe İdxal')`); await h.holdUntil(0.24); await press(p, h, tid("step-next")); await waitFor(p, tid("scan-strip")); await scan(p, "4760012000257"); await waitFor(p, tid("line-quantity-1")); await h.holdUntil(0.56); await type(p, h, tid("line-quantity-1"), "60", 0.68); await p.keyboard.press("Tab"); await toCheck(p, h); await h.holdUntil(0.9); await press(p, h, tid("step-post")); await waitFor(p, tid("document-done"), 20000); await top(p); }),
      scene(null, tid("document-entries"), "Bu anda qalıq artdı, malın maya dəyəri yazıldı, təchizatçıya borcumuz yarandı. Mühasib bunu öz səhifəsində görür.",
        async (p, h) => { await h.holdUntil(0.2); await show(p, h, tid("document-entries")); await h.holdUntil(0.44); await press(p, h, tid("document-entries")); await waitFor(p, tid("entry-groups")); await h.holdUntil(0.7); await show(p, h, `${tid("entry-groups")} [data-testid^='group-'] >> nth=0`); await h.holdUntil(0.95); }),
      scene("/accounting/reports/debts", tid("debts-figures"), "Rəhbər isə kimə nə qədər borclu olduğumuzu bir səhifədə görür. Boş rəfdən borca qədər heç kim heç nəyi iki dəfə yazmadı.",
        async (p, h) => { await h.holdUntil(0.1); await press(p, h, tid("debts-side-supplier")); await waitFor(p, tid("debts-supplier")); await h.holdUntil(0.4); await show(p, h, "[data-testid^='debts-party-']:has-text('Kofe İdxal')"); await h.holdUntil(0.95); }),
    ],
  },
  "personnel-trailerwages": {
    route: `${HR}/timesheet`, title: az("Bir şirkət, bir proqram: ay bitdi"), posterAfterScene: 1,
    scenes: [
      scene(null, tid("attendance-month-grid"), "Üçüncü hadisə. Ay bitdi. Əməkdaşlar telefonda gəliş-gedişi qeyd edib, tabel də özü yığılıb. Əmək haqqı məhz ondan hesablanır.",
        async (p, h) => { await words(p, h, { title: "3. Ay bitdi, maaş vaxtıdır", chips: ["Kadrlar", "Mühasibat", "Bank"] }); await h.holdUntil(0.38); await h.clearOverlays(); await show(p, h, `${tid("attendance-month-person")} >> nth=1`); await h.holdUntil(0.95); }),
      scene(`${HR}/payroll?month=${monthBack(1)}`, tid("payroll-books"), "Kadrlarda ay təsdiqlənib. Mühasibə cədvəl göndərmək lazım deyil: son plitəni açırıq və «Mühasibata yaz» basırıq.",
        async (p, h) => { await h.holdUntil(0.24); await show(p, h, tid("payroll-books")); await h.holdUntil(0.52); await press(p, h, tid("payroll-books")); await waitFor(p, tid("own-books")); await h.holdUntil(0.84); await press(p, h, tid("own-books-send")); await waitFor(p, tid("own-books-open")); await h.holdUntil(0.97); }),
      scene("/accounting/wages", tid("wages-expense"), "Ay artıq mühasibatdadır: maaş şirkətə neçəyə başa gəlib, işçilərə nə çatır, dövlətə nə ödənilməlidir. Kimin nə aldığı isə kadrlarda gizli qalır.",
        (p, h) => walk(p, h, [[0.2, tid("wages-expense")], [0.4, tid("wages-people")], [0.56, tid("wages-state")]])),
      scene(null, null, "Vergini ödəmək üçün məbləği axtarmırsınız. Verginin yanında «Ödə» basırsınız, bank ödənişi hazır açılır.",
        async (p, h) => { await h.holdUntil(0.08); await press(p, h, tid("wages-pay-state")); await waitFor(p, tid("wages-taxes")); await h.holdUntil(0.46); await press(p, h, `${tid("wages-tax-income")} a`); await waitFor(p, tid("payment-amount")); await h.holdUntil(0.76); await show(p, h, tid("payment-amount")); await h.holdUntil(0.95); }),
      scene("/accounting/wages", tid("wages-units"), "Kadrlarda səhv tapılsa, orada düzəldirsiniz, mühasibatda o özü düzəlir. Bir yerdə düzəlir, hər yerdə düz olur.",
        async (p, h) => { await h.holdUntil(0.2); await show(p, h, tid("wages-units")); await h.holdUntil(0.95); }),
      end("/accounting/wages", tid("wages-title"), "Satış, anbar, təchizat, mühasibat, kadrlar. Ayrı-ayrı şöbələr, amma bir şirkət. Proqram da bir olmalıdır. LeadDrive.",
        "Bir dəfə yazılır, hər yerdə görünür", ["Maliyyə", "Mühasibat", "Anbar", "Təchizat", "Kadrlar"]),
    ],
  },
  "finance-trailer-analytics": {
    route: "/finance", title: az("Maliyyə analitikası: pul"), posterAfterScene: 2,
    scenes: [
      hook(tid("money-today"), "Satış var, hərəkət var, pul isə yenə çatmır. Hara gedir? Hesabatı hazırlayana qədər ay bitir və o artıq heç kimə lazım olmur.",
        "Satış var. Bəs pul haradadır?", "Maliyyə analitikası, Excelsiz"),
      scene(null, null, "LeadDrive-da pulun mənzərəsi hər gün hazırdır. Nə qədər var, nə qədəri sərbəstdir və hamı hamıya ödəsə, əlinizdə nə qalacaq.",
        (p, h) => walk(p, h, [[0.3, tid("today-cash")], [0.48, tid("today-free")], [0.72, tid("today-left")]])),
      scene(null, null, "Aylar yanaşı durur: yaşıl gələn puldur, narıncı gedən. Hansı ayda çox xərcləmisiniz, bir baxışda görünür.",
        async (p, h) => { await show(p, h, tid("money-months")); await h.holdUntil(0.5); await show(p, h, tid(`month-${Number(monthBack(1).slice(5))}`)); await h.holdUntil(0.95); }),
      scene("/finance/forecast", tid("forecast-hero"), "Bu, keçmiş idi. İndi gələcək: on üç həftəlik proqnoz. Yaşıl sütun, pul çatır. Qırmızı sütun, çatmayacaq, həm də məbləği yazılıb.",
        async (p, h) => { await h.holdUntil(0.32); await show(p, h, tid("forecast-chart")); await h.holdUntil(0.66); await h.moveTo([`${tid("forecast-chart")} [data-state='short'] >> nth=0`]); await h.holdUntil(0.95); }),
      scene(null, null, "Həftəyə basın: kimdən pul gəlməlidir, kimə getməlidir, hansı sənədlə. Proqnoz təxmin deyil, sizin hesablarınızdan yığılıb.",
        async (p, h) => { await h.holdUntil(0.06); await press(p, h, tid("week-1")); await show(p, h, tid("week-card")); await h.holdUntil(0.44); await h.moveTo([`${tid("week-item")} >> nth=0`]); await h.holdUntil(0.7); await h.moveTo([`${tid("week-item")} >> nth=1`]); await h.holdUntil(0.95); }),
      scene(null, null, "Bəs nə edək? Gecikən bir borcu yığsaq, nə dəyişər? «Hesabla» basırıq və bütün həftələr dərhal yenidən hesablanır.",
        async (p, h) => { await show(p, h, tid("step-collect")); await h.holdUntil(0.5); await press(p, h, `${tid("step-collect")} button`); await h.holdUntil(0.64); await top(p); await h.sleep(500); await h.moveTo([tid("forecast-headline")]); await h.holdUntil(0.95); }),
      scene("/finance/bank?view=expenses", tid("expenses-headline"), "Pul bəzən səssizcə gedir. Proqram bir illik çıxarışa baxıb və tapıb: eyni gün, eyni alana, eyni məbləğ iki dəfə ödənilib.",
        async (p, h) => { await h.holdUntil(0.36); await show(p, h, FINDING("double")); await h.holdUntil(0.7); await h.moveTo([`${FINDING("double")} li >> nth=1`]); await h.holdUntil(0.95); }),
      scene(null, null, "Burada isə xidmət sakitcə bahalaşıb. Çıxarışda bunu sezmək çətindir, proqram isə ildə sizə neçəyə başa gələcəyini də yazıb.",
        async (p, h) => { await show(p, h, FINDING("dearer")); await h.holdUntil(0.6); await h.moveTo([`${FINDING("dearer")} p >> nth=1`]); await h.holdUntil(0.95); }),
      scene(null, null, "Bu məbləğ də hər ay çıxır, sənədi isə yoxdur. Lazımdır, ya artıq unudulub? Cavabı siz verirsiniz, proqram yadda saxlayır.",
        async (p, h) => { await show(p, h, FINDING("monthly")); await h.holdUntil(0.7); await h.moveTo([`${FINDING("monthly")} ${tid("expense-fine")}`]); await h.holdUntil(0.95); }),
    ],
  },
  "warehouse-trailer-analytics": {
    route: "/reports/products", title: az("Maliyyə analitikası: məhsul üzrə qazanc"), posterAfterScene: 1,
    scenes: [
      scene(null, tid("profit-list"), "Növbəti sual: nə qazandırır? Çox satılan mal həmişə qazanc gətirmir. Burada hər malın satışından maya dəyəri çıxılıb və əsl nəticə qalıb.",
        async (p, h) => { await h.holdUntil(0.46); await h.moveTo([tid("profit-headline")]); await h.holdUntil(0.74); await h.moveTo([tid("profit-total")]); await h.holdUntil(0.95); }),
      scene(null, null, "Bu mal zərər gətirir. Niyə? Basırıq və səbəb görünür: neçəyə almışıq, neçəyə satmışıq. Zərərsiz qiymət də yazılıb.",
        async (p, h) => { await h.holdUntil(0.2); await press(p, h, `${tid("profit-row")}:has-text('Zeytun yağı') button`); await waitFor(p, tid("profit-why")); await h.holdUntil(0.46); await show(p, h, `${tid("profit-why")} dl`); await h.holdUntil(0.74); await h.moveTo([`${tid("profit-why")} > p`]); await h.holdUntil(0.95); }),
    ],
  },
  "accounting-trailer-analytics": {
    route: "/accounting/profit", title: az("Maliyyə analitikası: mənfəət və uçot"), posterAfterScene: 1,
    scenes: [
      scene(null, tid("profit-ladder"), "Bəs bütün şirkət? Mənfəət pilləkən kimi oxunur: satdıq, malın dəyərini çıxdıq, xərcləri çıxdıq. Qalan bizim qazancımızdır.",
        (p, h) => walk(p, h, [[0.36, tid("step-sold")], [0.5, tid("step-cost")], [0.64, tid("step-office")], [0.78, tid("step-profit")]])),
      scene(null, null, "Hansı ay qazanclı keçib, hansı zərərli? Aya basırsınız, bütün hesablama həmin ayı göstərir.",
        async (p, h) => { await top(p); await h.holdUntil(0.1); await show(p, h, tid("profit-year")); await h.holdUntil(0.56); await press(p, h, `${tid("profit-year")} [data-testid^='profit-month-'] >> nth=-2`); await h.holdUntil(0.95); }),
      scene("/accounting/reports/money", tid("money-line"), "Mənfəət var, pul yoxdur, tanış vəziyyətdir. «Pul hara getdi» hesabatı onu izah edir: nə qədər idi, haradan gəldi, nəyə xərcləndi.",
        async (p, h) => { await h.holdUntil(0.3); await press(p, h, tid("period-before")); await h.holdUntil(0.56); await show(p, h, tid("money-line")); await h.holdUntil(0.95); }),
      scene("/accounting/reports/debts", tid("debts-figures"), "Pul çox vaxt borclarda ilişib. Borclar yaşına görə bölünür: bir həftəlik, iki həftəlik, bir aylıq. Kimdən başlamaq lazımdır, aydındır.",
        (p, h) => walk(p, h, [[0.1, tid("debts-whole")], [0.4, tid("debts-age-0")], [0.54, tid("debts-age-1")], [0.68, tid("debts-age-2")]])),
      scene("/accounting/reports", tid("home-asks"), "Mühasib üçün isə dövriyyə balansı. İstənilən hesabın adına basıb nədən ibarət olduğunu, sonra da sənədin özünü açmaq olur.",
        async (p, h) => { await h.holdUntil(0.14); await press(p, h, tid("ask-balance")); await waitFor(p, tid("ledger-widgets")); await h.holdUntil(0.4); await show(p, h, tid("account-211.01")); await h.holdUntil(0.6); await press(p, h, tid("account-211.01-open")); await waitFor(p, tid("report-drill")); await h.holdUntil(0.95); }),
      scene("/accounting/reports", tid("home-agrees"), "Rəqəmlərə inanmaq olar? Proqram özünü yoxlayır: debet kreditlə, anbar uçotla düz gəlirmi. Fərq varsa, gizlətmir.",
        (p, h) => walk(p, h, [[0.2, tid("home-agrees")], [0.46, tid("agrees-sides")], [0.66, tid("agrees-stock")]])),
      end("/accounting/profit", tid("profit-ladder"), "Pul hara gedir, nə qazandırır, sabah nə olacaq. Üç suala cavab, hər gün, sizin öz sənədlərinizdən. LeadDrive. Maliyyə analitikası.",
        "Pulun hara getdiyini bilin", ["Proqnoz", "Xərclər", "Məhsul üzrə qazanc", "Mənfəət", "Borclar"]),
    ],
  },
};
