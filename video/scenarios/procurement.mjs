/**
 * «Təchizat»: the panel, prices written by suppliers themselves, an order to the shelf, budgets, a sealed tender, an auction and the
 * card of a supplier (docs/module-plans/procurement-merge.md, stage 7). The trading company of «Anbar» buys; its example is
 * scripts/help-video/procurement-film-seed.mjs. The pages of a supplier are the application's own, opened the way a supplier has
 * them — without the sign-in; what the other suppliers do in an auction, the scenario does at their links. All of it is made up.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { button, lift, press, quoted, show, v, visible, waitFor, write } from "./events-surveys.mjs";

const T = (id) => `[data-testid='${id}']`;
const example = () => JSON.parse(readFileSync(join(process.env.FILM_DIR ?? "", "procurement.json"), "utf8"));
const PUBLIC = /\/api\/v1\/public\/supplier-(offers|orders|papers|info)\//;
/** A supplier has no sign-in: their page is answered without the cookies of the person the film is signed in as. */
async function asSupplier(p) {
  await p.unroute(PUBLIC).catch(() => {});
  await p.route(PUBLIC, async (route) => {
    const request = route.request(), { cookie: _own, ...headers } = request.headers();
    const response = await fetch(request.url(), { method: request.method(), headers: { "content-type": headers["content-type"] ?? "application/json", origin: new URL(request.url()).origin }, body: request.method() === "GET" ? undefined : request.postDataBuffer() });
    await route.fulfill({ status: response.status, contentType: response.headers.get("content-type") ?? "application/json", body: Buffer.from(await response.arrayBuffer()) });
  });
}
const atLink = (p, token, body) => fetch(`${new URL(p.url()).origin}/api/v1/public/supplier-offers/${token}`, { method: "POST", headers: { "content-type": "application/json", origin: new URL(p.url()).origin }, body: JSON.stringify(body) }).then(async (res) => { if (!res.ok) console.log(`    ! a supplier was refused: ${res.status} ${await res.text()}`); });
const inCrm = (p, path) => p.evaluate((url) => fetch(url).then((res) => res.json()), path).then((answer) => answer.data);
/** The links of the last asking of a request, by the supplier's id. */
const linksOf = async (p, requestId) => { const { inquiries } = await inCrm(p, `/api/v1/procurement/requests/${requestId}/inquiries`); return (id) => inquiries[0].invites.find((one) => (one.supplier?.id ?? one.supplierId) === id).link; };
const tokenOf = (link) => new URL(link).pathname.split("/").at(-1);
const toastGone = (p) => p.locator("[data-sonner-toast]").first().waitFor({ state: "hidden", timeout: 6000 }).catch(() => {});
/** «Təchizat hesabatları»: the six figures and the three tables, in their order on the page. */
const KPI = (n) => `main div[class*='xl:grid-cols-6'] > div >> nth=${n}`, PART = (n) => `main section:nth-of-type(${n + 1})`;
const pick = (id) => T(`ask-supplier-${id}`);
let link = "";

export default {
  "procurement-panel": {
    route: "/procurement", title: v("Panel: günə nədən başlamaq", "Панель: с чего начать день", "The panel: where to begin the day"), posterAfterScene: 0,
    scenes: [
      { ready: T("panel-hero"),
        voice: v("Günə buradan başlayın. Tünd zolaq deyir ki, sizi neçə iş gözləyir və ən vacibi hansıdır. Düymə birbaşa həmin işi açır. Sağda isə nə qədər sorğu, tender və yolda olan sifariş var.",
          "Начинайте день отсюда. Тёмная полоса говорит, сколько дел вас ждёт и какое самое важное. Кнопка сразу открывает это дело. Справа видно, сколько заявок, тендеров и заказов в пути.",
          "Begin the day here. The dark band says how many things wait for you and which matters most. The button opens it at once. On the right are the open requests, the tenders and the orders on their way."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, T("panel-says")); await h.holdUntil(0.42); await show(p, h, T("panel-first")); await h.holdUntil(0.74); await show(p, h, T("panel-doing-onWay")); } },
      { voice: v("Qalan işlər plitkalardadır: gecikən sifariş, qiyməti seçilməli sorğu, yoxlanmalı sənəd. Burada yalnız sizin edə biləcəyiniz işlər görünür. Başqasının təsdiqini gözləyən sifariş sizi narahat etmir.",
          "Остальные дела на плитках: заказ опаздывает, по заявке нужно выбрать цену, пришли документы на проверку. Здесь только то, что можете сделать вы. Заказ, который ждёт согласия другого человека, вас не беспокоит.",
          "The other things are in tiles: an order that is late, a request that needs a price chosen, papers to check. Only what you can do yourself is here. An order that waits for somebody else's approval does not bother you."),
        do: async (p, l, h) => { await lift(p, h, T("panel-waits")); await h.holdUntil(0.18); await show(p, h, `${T("panel-waits")} li >> nth=0`); await h.holdUntil(0.32); await show(p, h, `${T("panel-waits")} li >> nth=1`); await h.holdUntil(0.46); await show(p, h, `${T("panel-waits")} li >> nth=2`); } },
      { voice: v("Aşağıda yaxın çatdırılmalar durur. Vaxtı keçən qırmızıdır, qalanları gününə görə düzülüb.", "Ниже ближайшие поставки. Просроченная красная, остальные стоят по дням.", "Below are the coming deliveries. The late one is red, the others stand by their day."),
        do: async (p, l, h) => { await lift(p, h, T("panel-coming")); await h.holdUntil(0.3); await show(p, h, `${T("panel-coming")} li >> nth=0`); await h.holdUntil(0.7); await show(p, h, `${T("panel-coming")} li >> nth=1`); } },
      { voice: v("Sonra pul: üç ayda alışa nə qədər getdi və əvvəlki üç aydan nə qədər fərqlidir. Yanında qənaət var. Proqram sifarişi eyni mal üçün gələn təkliflərin ortası ilə müqayisə edir və neçə sifarişi müqayisə etdiyini də yazır.",
          "Дальше деньги: сколько ушло на закупки за три месяца и чем это отличается от прошлых трёх. Рядом экономия. Программа сравнивает заказ со средним предложением за тот же товар и пишет, сколько заказов сравнила.",
          "Then the money: what the buying cost in three months and how that differs from the three before. Next to it is the saving. The program compares an order with the average offer for the same goods, and says how many orders it compared."),
        do: async (p, l, h) => { await lift(p, h, T("panel-money")); await h.holdUntil(0.2); await show(p, h, T("panel-spent")); await h.holdUntil(0.55); await show(p, h, T("panel-saved")); } },
      { voice: v("Bir ili seçin, sütunlar bütün ili göstərər. Sütuna basanda həmin ayın məbləği yazılır. Aşağıda isə ən çox kimdən və nə aldığınız, həm də büdcələrin vəziyyəti var.",
          "Выберите год, и столбики покажут весь год. Нажмите на столбик, и увидите сумму этого месяца. Ниже видно, у кого и что вы покупаете больше всего, и как стоят бюджеты.",
          "Choose one year and the bars show the whole of it. Press a bar to read the sum of that month. Below you see whom you buy from most, what you buy, and how the budgets stand."),
        do: async (p, l, h) => { await press(p, h, T("panel-days-365")); await h.sleep(900); await lift(p, h, T("panel-months")); await h.holdUntil(0.36); await press(p, h, `${T("panel-months")} button >> nth=9`); await h.holdUntil(0.6); await lift(p, h, T("panel-suppliers")); await h.holdUntil(0.7); await show(p, h, `${T("panel-suppliers")} li >> nth=0`); await h.holdUntil(0.86); await show(p, h, T("panel-budgets")); } },
    ],
  },

  procurement: {
    route: "/procurement/requests", title: v("Qiyməti təchizatçı özü yazır", "Цену поставщик вписывает сам", "The supplier writes the price"), posterAfterScene: 3,
    scenes: [
      { ready: "main [data-testid^='request-']",
        voice: v("Əməkdaşlar nə lazım olduğunu buraya yazır. Hər plitka bir sorğudur: nə alınmalıdır, nə vaxta və neçə təklif gəlib. Mağaza üçün stəkan sorğusunu açaq.",
          "Сотрудники пишут сюда, что нужно купить. Каждая плитка — одна заявка: что купить, к какому дню и сколько пришло предложений. Откроем заявку на стаканы для магазина.",
          "The staff write here what has to be bought. Every tile is one request: what to buy, by which day and how many offers have come. Let us open the request for paper cups."),
        do: async (p, l, h) => { const { cups } = example(); await h.holdUntil(0.4); await show(p, h, T(`request-${cups.id}`)); await h.holdUntil(0.88); await press(p, h, T(`request-${cups.id}`)); await waitFor(p, T("request-hero")); } },
      { route: () => `/procurement/requests/${example().cups.id}`, ready: T("request-act-ask"),
        voice: v("Təchizatçılara zəng etmək lazım deyil. «Qiymət istə» basırıq və kimdən qiymət istədiyimizi seçirik. Üç təchizatçı bəs edər.",
          "Обзванивать поставщиков не нужно. Нажимаем «Запросить цены» и выбираем, у кого спросить. Трёх поставщиков хватит.",
          "There is no need to call suppliers. We press «Ask for prices» and choose whom to ask. Three suppliers are enough. Each of them gets a link of their own, and nobody sees who else was asked."),
        do: async (p, l, h) => { const { suppliers } = example(); await h.holdUntil(0.12); await press(p, h, T("request-act-ask")); await waitFor(p, T("ask-suppliers")); await h.holdUntil(0.3); for (const one of ["packs", "shop", "coffee"]) await press(p, h, pick(suppliers[one])); await h.holdUntil(0.96); await press(p, h, T("ask-next")); } },
      { voice: v("Cavab üçün üç gün veririk. Sonuncu addımda proqram kimə məktub gedəcəyini yazır. Göndəririk. Kim linki açdı, kim cavab verdi, hamısı bu kartda görünəcək.",
          "Даём на ответ три дня. На последнем шаге программа пишет, кому уйдёт письмо. Отправляем. Кто открыл ссылку и кто ответил, будет видно в этой же карточке.",
          "We give three days to answer. On the last step the program says who gets a letter. We send it. Who opened the link and who has answered will be seen on this same card."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, T("ask-due-3")); await h.holdUntil(0.2); await press(p, h, T("ask-next")); await h.holdUntil(0.32); await show(p, h, T("ask-summary")); await h.holdUntil(0.42); await press(p, h, T("ask-next")); await waitFor(p, T("request-inquiry")); await lift(p, h, T("request-inquiry")); link = (await linksOf(p, example().cups.id))(example().suppliers.packs); await asSupplier(p); } },
      { route: (_p, l) => `${new URL(link).pathname}?lang=${l}`, ready: T("offer-page"),
        voice: v("Təchizatçının gördüyü səhifə budur. Qeydiyyat yoxdur. O, hər malın qiymətini yazır, yekunu proqram özü hesablayır. Sonra müddəti seçir və göndərir.",
          "Вот страница, которую видит поставщик. Регистрации нет. Он вписывает цену каждого товара, итог программа считает сама. Потом выбирает срок и отправляет.",
          "This is the page the supplier sees. There is no registration. They write a price for every item and the program counts the total. Then they choose how soon they deliver, and send it."),
        do: async (p, l, h) => { const [cup, lid] = example().cups.items; await h.holdUntil(0.24); await write(p, h, T(`offer-price-${cup.id}`), "0,05", 0.44); await write(p, h, T(`offer-price-${lid.id}`), "0,03", 0.56); await h.holdUntil(0.6); await show(p, h, T("offer-total")); await h.holdUntil(0.76); await press(p, h, `${T("offer-page")} button:has-text(${quoted(v("1 həftə", "Неделя", "1 week")[l])})`); await h.holdUntil(0.9); await press(p, h, T("offer-send")); await waitFor(p, `${T("offer-page")}[data-mode='sent']`); const links = await linksOf(p, example().cups.id), { suppliers, cups } = example(); for (const [one, prices, days] of [["shop", ["0.06", "0.035"], 3], ["coffee", ["0.055", "0.04"], 14]]) await atLink(p, tokenOf(links(suppliers[one])), { action: "answer", currency: "AZN", leadTimeDays: days, terms: null, note: null, contactName: null, items: cups.items.map((item, index) => ({ requestItemId: item.id, unitPrice: prices[index], quantity: String(item.quantity), note: null })) }); } },
      { route: () => `/procurement/requests/${example().cups.id}`, ready: T("request-quotes"),
        voice: v("Üç cavab artıq yan-yanadır, heç nəyi köçürmədik. Yaşıl rəng hər malın ən aşağı qiymətini göstərir. Müddətə də baxırıq: ucuz təklif gec gələ bilər.",
          "Три ответа уже стоят рядом, переписывать ничего не пришлось. Зелёным отмечена самая низкая цена каждого товара. Смотрим и на срок: дешёвое предложение может приехать поздно.",
          "Three answers already stand side by side and nobody copied anything. Green marks the lowest price of every item. We look at the time as well: a cheap offer may come late."),
        do: async (p, l, h) => { await lift(p, h, T("request-quotes")); await h.holdUntil(0.4); await show(p, h, `${T("request-quotes")} tbody tr >> nth=0`); await h.holdUntil(0.7); await show(p, h, `${T("request-quotes")} [data-testid^='quote-'] >> nth=0`); } },
      { voice: v("Yuxarıdakı düymə ən yaxşı təklifi özü tanıyır. Basırıq, təsdiqləyirik və sifariş hazırdır: malı, sayı və qiyməti yenidən yazmırıq.",
          "Кнопка наверху сама знает лучшее предложение. Нажимаем, подтверждаем, и заказ готов: товар, количество и цену заново не вписываем.",
          "The button at the top knows the best offer by itself. We press it, confirm, and the order is ready: the goods, the quantity and the price are not typed again."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, T("request-act-order")); await h.holdUntil(0.4); await press(p, h, T("request-act-order")); await waitFor(p, T("request-ask-yes")); await h.holdUntil(0.58); await press(p, h, T("request-ask-yes")); await waitFor(p, T("order-hero")); } },
    ],
  },

  "procurement-orders": {
    route: "/procurement/orders", title: v("Sifariş: razılıqdan anbara qədər", "Заказ: от согласия до склада", "An order: from the answer to the shelf"), posterAfterScene: 2,
    scenes: [
      { ready: "main [data-testid^='order-']",
        voice: v("Təchizatçılara verdiyimiz sifarişlər. Gecikən qırmızıdır, üstündəki düymələr isə yalnız lazım olanları saxlayır. Yanvar üçün qəhvə və çay sifarişini açaq.",
          "Здесь заказы поставщикам. Опоздавший красный, а кнопки сверху оставляют только нужные. Откроем заказ на кофе и чай на январь.",
          "These are the orders to suppliers. A late one is red, and the buttons above keep only the ones you need. Let us open the order of coffee and tea for January."),
        do: async (p, l, h) => { const { coffee } = example(); await h.holdUntil(0.18); await show(p, h, `main ${T("tab-late")}`); await h.holdUntil(0.6); await show(p, h, T(`order-${coffee}`)); await h.holdUntil(0.92); await press(p, h, T(`order-${coffee}`)); await waitFor(p, T("order-hero")); } },
      { route: () => `/procurement/orders/${example().coffee}`, ready: T("order-supplier"),
        voice: v("Sifariş göndərilib, təchizatçının cavabını gözləyirik. Ona məktubla link getdi. Linki WhatsApp ilə də göndərmək olar.",
          "Заказ отправлен, ждём ответа поставщика. Ссылка ушла ему письмом. Её можно послать и в WhatsApp.",
          "The order is sent and we wait for the supplier's answer. The link went to them by letter. It can be sent by WhatsApp too."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, T("order-state")); await h.holdUntil(0.5); await show(p, h, T("order-supplier")); await h.holdUntil(0.8); await show(p, h, T("order-whatsapp")); const { url, link: own } = await p.evaluate((id) => fetch(`/api/v1/procurement/orders/${id}/link`, { method: "POST" }).then((res) => res.json()), example().coffee).then((answer) => answer.data ?? {}); link = url ?? own ?? ""; await asSupplier(p); } },
      { route: (_p, l) => `${new URL(link).pathname}?lang=${l}`, ready: T("order-page"),
        voice: v("Təchizatçı sifarişi öz səhifəsində görür: mal, say, qiymət və gün. Razıdırsa, bir düyməyə basır. Başqa gün təklif edə və ya malın olmadığını da yaza bilər.",
          "Поставщик видит заказ на своей странице: товар, количество, цену и день. Если согласен, нажимает одну кнопку. Может предложить другой день или написать, что товара нет.",
          "The supplier sees the order on their own page: the goods, the quantity, the price and the day. If they agree, they press one button. They may offer another day or say the goods are out."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await show(p, h, T("order-page-goods")); await h.holdUntil(0.46); await press(p, h, T("order-page-confirm")); await h.holdUntil(0.62); if (await visible(p, T("order-page-send"))) await press(p, h, T("order-page-send")); } },
      { route: () => `/procurement/orders/${example().coffee}`, ready: T("order-papers"),
        voice: v("Cavab kartdadır. Mal gələndə «Anbara qəbul et» basırıq. Proqram anbardakı malı adından özü tapır, biz yalnız gələn sayı yoxlayırıq.",
          "Ответ уже в карточке. Когда товар приехал, нажимаем «Принять на склад». Товар склада программа находит по названию сама, мы только проверяем количество.",
          "The answer is on the card. When the goods arrive we press «Receive to the warehouse». The program finds the warehouse item by its name, and we only check how much came."),
        do: async (p, l, h) => { await show(p, h, T("order-supplier-state")); await h.holdUntil(0.24); await press(p, h, T("order-act-stock")); await waitFor(p, T("to-warehouse")); await h.holdUntil(0.6); await show(p, h, `${T("to-warehouse")} [data-testid^='to-warehouse-quantity-'] >> nth=0`); } },
      { voice: v("Yadda saxlayırıq və anbarın sənədi hazırdır: təchizatçı, mal və qiymət içindədir. Anbardar onu keçirəndə sifariş də özü «Qəbul edilib» olacaq. Eyni şeyi iki dəfə yazmırıq.",
          "Сохраняем, и документ склада готов: поставщик, товар и цена уже внутри. Когда кладовщик его проведёт, заказ сам станет «Принят». Одно и то же дважды не вписываем.",
          "We save, and the warehouse document is ready with the supplier, the goods and the price inside. When the storekeeper posts it, the order becomes «Received» by itself. Nothing is written twice."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, T("to-warehouse-save")); await p.waitForURL(/\/warehouse\//, { timeout: 12_000 }).catch(() => console.log("    ! the document of the warehouse did not open")); await h.holdUntil(0.4); await show(p, h, "main h1"); } },
      { route: () => `/procurement/orders/${example().coffee}#papers`, ready: T("order-papers"),
        voice: v("Sifarişin kartında üç şkala yan-yanadır: nə qədər mal gəlib, nə qədər hesab yazılıb, nə qədər ödənib. Hesab gələn maldan çox olsa, proqram ödənişi saxlayır və səbəbi soruşur.",
          "В карточке заказа рядом три шкалы: сколько товара пришло, на сколько выставлен счёт и сколько оплачено. Если счёт больше пришедшего товара, программа придержит оплату и спросит причину.",
          "The card of the order shows three scales side by side: how much has come, how much is billed and how much is paid. If a bill is larger than the goods that came, the program holds the payment and asks why."),
        do: async (p, l, h) => { await lift(p, h, T("order-papers")); await h.holdUntil(0.24); await show(p, h, T("papers-goods")); await h.holdUntil(0.4); await show(p, h, T("papers-billed")); await h.holdUntil(0.52); await show(p, h, T("papers-paid")); } },
    ],
  },

  "procurement-budgets": {
    route: "/procurement/budgets", title: v("Büdcələr: şöbə nə qədər xərcləyə bilər", "Бюджеты: сколько может потратить отдел", "Budgets: what a department may spend"), posterAfterScene: 2,
    scenes: [
      { ready: T("budgets-hero"),
        voice: v("Hər şöbənin alışa ayrılan pulu buradadır. Yuxarıda hamısının cəmi: nə qədər verilib, nə qədəri söz verilib, nə qədər qalıb.",
          "Здесь деньги, которые отделы могут потратить на закупки. Сверху всё вместе: сколько дано, сколько обещано и сколько осталось.",
          "Here is the money every department may spend on buying. At the top is the whole: how much is given, how much is promised and how much is left."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, T("budgets-free")); await h.holdUntil(0.74); await show(p, h, `${T("budget-department")} >> nth=0`); } },
      { voice: v("Ofisin büdcəsi hələ yoxdur. «Yeni büdcə» basırıq. Üç sual var, birincisi: kim alır? Ofisi seçirik.", "У офиса бюджета ещё нет. Нажимаем «Новый бюджет». Вопросов три, первый: кто покупает? Выбираем офис.", "The office has no budget yet. We press «New budget». There are three questions, and the first is who buys. We choose the office."),
        do: async (p, l, h) => { await h.holdUntil(0.24); await press(p, h, T("budget-new")); await waitFor(p, T("budget-new-page")); await h.holdUntil(0.8); await press(p, h, `${T("budget-q-who")} button:has-text("Ofis")`); } },
      { ready: T("budget-q-sum"),
        voice: v("İkinci sual dövrdür: bu ay. Üçüncüsü məbləğ. Yanda dərhal görünür ki, büdcə necə işləyəcək və nə vaxt xəbərdarlıq edəcək. Yadda saxlayırıq.",
          "Второй вопрос — срок: этот месяц. Третий — сумма. Рядом сразу видно, как бюджет будет работать и когда предупредит. Сохраняем.",
          "The second question is the period: this month. The third is the sum. Beside them you see at once how the budget will work and when it will warn. We save it."),
        do: async (p, l, h) => { await press(p, h, T("budget-kind-month")); await h.holdUntil(0.3); await write(p, h, T("budget-amount"), "1500", 0.46); await h.holdUntil(0.56); await show(p, h, T("budget-preview")); await h.holdUntil(0.9); await press(p, h, T("budget-save")); await waitFor(p, T("budget-card")); } },
      { ready: T("budget-card"),
        voice: v("Bundan sonra ofisin hər sifarişi təsdiqə gedəndə pulu bu büdcədən tutur. Sifariş ləğv olunsa, pul geri qayıdır.", "Теперь каждый заказ офиса, уходя на согласование, занимает деньги из этого бюджета. Заказ отменили — деньги вернулись.", "From now on every order of the office takes its money from this budget when it goes for approval. If the order is cancelled, the money comes back."),
        do: async (p, l, h) => { await toastGone(p); await show(p, h, T("budget-free")); } },
      { route: "/procurement/budgets#all", ready: T("budgets-hero"),
        voice: v("Pul çatmayanda proqram sifarişi susub buraxmır: səbəbi soruşur və təsdiq edən onu oxuyur. Dövr bitəndə qalan pulu bir düymə ilə növbəti dövrə keçirmək olar. Büdcələri Excel-dən də yükləyirik.",
          "Когда денег не хватает, программа не пропускает заказ молча: спрашивает причину, и её читает тот, кто согласует. В конце срока остаток одной кнопкой переносится дальше. Бюджеты можно загрузить и из Excel.",
          "When the money is short the program does not let an order through in silence: it asks why, and whoever approves reads the reason. At the end of a period what is left moves on with one button. Budgets can be loaded from Excel too."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await show(p, h, `${T("budget-department")} >> nth=-1`); await h.holdUntil(0.8); await show(p, h, T("budgets-upload")); } },
    ],
  },

  "procurement-tenders": {
    route: "/procurement/tenders", title: v("Tender: qiymətlər qapalı zərfdə", "Тендер: цены в закрытых конвертах", "A tender: prices in sealed envelopes"), posterAfterScene: 4,
    scenes: [
      { ready: T("tenders-page"),
        voice: v("Böyük alış üçün tender keçirin. Yuxarıda sizi gözləyənlər, sonra özü gedənlər durur. İkinci mağazanın avadanlığı üçün yeni tender başlayaq.",
          "Для крупной закупки проведите тендер. Сверху то, что ждёт вас, дальше то, что идёт само. Начнём тендер на оборудование второго магазина.",
          "For a large purchase hold a tender. At the top is what waits for you, then what runs by itself. Let us start a tender for the equipment of the second shop."),
        do: async (p, l, h) => { await h.holdUntil(0.28); await show(p, h, T("tenders-me")); await h.holdUntil(0.85); await press(p, h, T("tender-new")); } },
      { route: () => `/procurement/tenders/new?request=${example().furniture.id}`, ready: T("tender-items"),
        voice: v("Birinci addım: nə alırıq. Ayrı qalib lazımdırsa, malları hissələrə bölmək olar. İkinci addım: necə seçirik. Qiymət və müddət kifayətdirsə, hazır variantı götürürük.",
          "Первый шаг: что покупаем. Если нужны разные победители, товары можно разделить на части. Второй шаг: как выбираем. Если хватает цены и срока, берём готовый вариант.",
          "The first step is what we buy. If different winners are needed, the goods can be split into lots. The second is how we choose. If the price and the time are enough, we take the ready answer."),
        do: async (p, l, h) => { await show(p, h, T("tender-items")); await h.holdUntil(0.24); await show(p, h, T("tender-split-each")); await h.holdUntil(0.5); await press(p, h, T("tender-next")); await waitFor(p, T("tender-preset-quick")); await h.holdUntil(0.76); await press(p, h, T("tender-preset-quick")); await h.holdUntil(0.96); await press(p, h, T("tender-next")); await waitFor(p, T("questions-editor")); } },
      { voice: v("Üçüncü addım: qiymətdən başqa nə bilmək istəyirik. Hazır suallardan seçirik: zəmanət verirsiniz, oxşar işi kimə görmüsünüz. Cavablar da zərfin içində gələcək.",
          "Третий шаг: что хотим знать, кроме цены. Выбираем готовые вопросы: даёте ли гарантию, для кого делали похожее. Ответы тоже придут внутри конверта.",
          "The third step is what we want to know besides the price. We pick ready questions: do you give a warranty, for whom have you done similar work. The answers come inside the envelope too."),
        do: async (p, l, h) => { await show(p, h, T("questions-editor")); await h.holdUntil(0.4); await press(p, h, T("question-ready-warranty")); await h.holdUntil(0.6); await press(p, h, T("question-ready-similar")); await h.holdUntil(0.96); await press(p, h, T("tender-next")); } },
      { voice: v("Dördüncü addım: kimi çağırırıq və nə vaxta qədər. Qərardan sonra neçə gün gözləyəcəyimizi də burada seçirik, bu günlərdə iştirakçı etiraz edə bilər. Sonda proqram nə olacağını yazır. Göndəririk, məktublar gedir.", "Четвёртый шаг: кого зовём и до какого дня. Здесь же выбираем, сколько ждать после решения: в эти дни участник может возразить. В конце программа пишет, что произойдёт. Отправляем, письма ушли.", "The fourth step is whom we invite and until which day. Here we also choose how long to wait after the decision: in those days a participant may object. At the end the program says what will happen. We send it, and the letters go."),
        do: async (p, l, h) => { const { suppliers } = example(); for (const one of ["shop", "steel", "packs"]) await press(p, h, pick(suppliers[one])); await h.holdUntil(0.3); await press(p, h, T("tender-due-7")); await h.holdUntil(0.6); await press(p, h, T("tender-next")); await waitFor(p, T("tender-check")); await h.holdUntil(0.74); await show(p, h, T("tender-check")); await h.holdUntil(0.86); await press(p, h, T("tender-send")); await waitFor(p, T("tender-card")); } },
      { ready: T("tender-sealed"),
        voice: v("Son günə qədər qiymətləri heç kim görmür: nə siz, nə də rəhbər. Kart yalnız neçə zərfin gəldiyini deyir. Vaxtından əvvəl açmaq mümkün deyil.",
          "До последнего дня цен не видит никто: ни вы, ни руководитель. Карточка говорит только, сколько конвертов пришло. Открыть их раньше срока нельзя.",
          "Until the last day nobody sees a price: neither you nor the manager. The card says only how many envelopes have come. Opening them early is not possible."),
        do: async (p, l, h) => { await toastGone(p); await show(p, h, T("tender-state")); await h.holdUntil(0.5); await show(p, h, T("tender-sealed")); } },
      { route: () => `/procurement/tenders/${example().tender}`, ready: T("tender-act-open"),
        voice: v("Anbar rəflərinin tenderində vaxt bitib. «Zərfləri aç» basırıq, hamısı birdən açılır. Qiymətə və müddətə balı proqram verir.",
          "У тендера на стеллажи время вышло. Нажимаем «Вскрыть конверты», они открываются все сразу. Баллы за цену и срок ставит программа.",
          "The time of the tender for shelves is over. We press «Open the envelopes» and all of them open together. The program gives the points for the price and the time."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, T("tender-act-open")); await waitFor(p, T("tender-bids")); await toastGone(p); await h.holdUntil(0.66); await show(p, h, `main [data-testid^='tender-row-'] >> nth=0`); } },
      { voice: v("Suallarımızın cavabları da açıldı və yan-yana durur: zəmanəti kim verir, oxşar işi kim görüb. Ulduz qoyanda bunlar kömək edir.",
          "Ответы на наши вопросы тоже открылись и стоят рядом: кто даёт гарантию, кто делал похожее. Они помогают ставить звёзды.",
          "The answers to our questions have opened as well and stand side by side: who gives a warranty, who has done similar work. They help to give the stars."),
        do: async (p, l, h) => { await lift(p, h, T("tender-asked")); await h.holdUntil(0.35); await show(p, h, T("answers-q1")); await h.holdUntil(0.66); await show(p, h, T("answers-q2")); } },
      { voice: v("Keyfiyyətə ulduzu siz qoyursunuz. Bütün ulduzlar qoyulanda ən yaxşı təklif bəlli olur. Başqasını seçsəniz, proqram səbəbi soruşur və o, protokolda qalır.",
          "За качество звёзды ставите вы. Когда все звёзды стоят, видно лучшее предложение. Выберете другое — программа спросит причину, и она останется в протоколе.",
          "You give the stars for quality. When every star is in place the best offer is known. If you choose another, the program asks why, and the reason stays in the record."),
        do: async (p, l, h) => { await lift(p, h, T("tender-bids")); for (const [index, stars] of [5, 3, 4].entries()) await press(p, h, `main [data-testid^='tender-bid-'] >> nth=${index} >> [data-testid$='-${stars}']`); await h.holdUntil(0.5); await show(p, h, `main [data-testid^='tender-row-'] >> nth=0`); } },
      { voice: v("Qərar veririk, hər iştirakçıya nəticə yazılır. Sonra bir düymə qalibə sifariş yaradır, bütün işin protokolu isə PDF kimi saxlanılır. Qaliblə müqavilənin qaralaması «Müqavilələr»də artıq özü yaranıb.", "Принимаем решение, и каждому участнику уходит итог. Затем одна кнопка создаёт заказ победителю, а протокол всего тендера сохраняется в PDF. Черновик договора с победителем уже сам появился в «Договорах».", "We decide, and every participant gets the result. Then one button makes the order for the winner, and the record of the whole tender is kept as a PDF. The draft contract with the winner has already appeared in Contracts by itself."),
        do: async (p, l, h) => { await press(p, h, T("tender-act-decide")); await waitFor(p, T("tender-ask-yes")); await h.holdUntil(0.28); await press(p, h, T("tender-ask-yes")); await waitFor(p, T("tender-act-order")); await h.holdUntil(0.4); await show(p, h, T("tender-act-order")); await h.holdUntil(0.58); await show(p, h, T("tender-protocol")); await h.holdUntil(0.76); await lift(p, h, T("contract-line")); await show(p, h, T("contract-line")); } },
    ],
  },

  "procurement-info": {
    route: "/procurement/info", title: v("Almazdan əvvəl sual verin", "Спросите до закупки", "Ask before you buy"), posterAfterScene: 3,
    scenes: [
      { ready: T("info-board"),
        voice: v("Nə alacağınızı hələ dəqiq bilmirsiniz? Əvvəlcə təchizatçılara sual verin. Burada qiymət yoxdur, yalnız suallar və cavablar. Yeni sorğu başlayaq.",
          "Ещё не решили, что именно покупать? Сначала спросите поставщиков. Здесь нет цен, только вопросы и ответы. Начнём новый запрос.",
          "Not sure yet what exactly to buy? Ask the suppliers first. There are no prices here, only questions and answers. Let us start a new request."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, T(`info-${example().info}`)); await h.holdUntil(0.9); await press(p, h, T("info-new")); } },
      { route: "/procurement/info/new", ready: T("info-title-input"),
        voice: v("Mövzunu yazırıq: mağaza üçün kondisioner. Sonra hazır suallardan seçirik: zəmanət verirsiniz, öz servisiniz var. Öz sualınızı da əlavə edə bilərsiniz.",
          "Пишем тему: кондиционер для магазина. Дальше выбираем готовые вопросы: даёте ли гарантию, есть ли свой сервис. Можно добавить и свой вопрос.",
          "We write what it is about: an air conditioner for the shop. Then we pick ready questions: do you give a warranty, do you have your own service. You can add a question of your own as well."),
        do: async (p, l, h) => { await write(p, h, T("info-title-input"), v("Mağaza üçün kondisioner", "Кондиционер для магазина", "Air conditioner for the shop")[l], 0.24); await h.holdUntil(0.34); await press(p, h, T("question-ready-warranty")); await h.holdUntil(0.48); await press(p, h, T("question-ready-service")); await h.holdUntil(0.62); await show(p, h, T("question-own")); await h.holdUntil(0.8); await press(p, h, T("info-next")); } },
      { voice: v("Təchizatçıları seçirik. Son addımda neçə məktub gedəcəyi yazılıb. Göndəririk. Susana proqram özü xatırladacaq.",
          "Выбираем поставщиков. На последнем шаге написано, сколько писем уйдёт. Отправляем. Молчащим программа напомнит сама.",
          "We choose the suppliers and the last day for an answer. The last step says how many letters go and how many questions they carry. We send it. The program will remind the silent ones by itself."),
        do: async (p, l, h) => { const { suppliers } = example(); for (const one of ["shop", "steel"]) await press(p, h, pick(suppliers[one])); await press(p, h, T("info-next")); await waitFor(p, T("info-check")); await h.holdUntil(0.6); await press(p, h, T("info-submit")); await waitFor(p, T("info-card")); const card = await inCrm(p, `/api/v1/procurement/info/${new URL(p.url()).pathname.split("/").at(-1)}`); link = card.invites.find((one) => one.supplier.id === suppliers.shop).link; await asSupplier(p); } },
      { route: (_p, l) => `${new URL(link).pathname}?lang=${l}`, ready: T("info-page"),
        voice: v("Təchizatçı linki açır, qeydiyyatdan keçmir. Suala bir toxunuşla cavab verir və göndərir. Son günə qədər cavabını dəyişə bilər.",
          "Поставщик открывает ссылку, регистрация не нужна. На вопрос отвечает одним нажатием и отправляет. До последнего дня ответ можно изменить.",
          "The supplier opens the link without registering. They answer a question with one press and send it. Until the last day the answer can be changed."),
        do: async (p, l, h) => { await h.holdUntil(0.34); await press(p, h, `${T("asked-q1")} button >> nth=0`); await h.holdUntil(0.48); await press(p, h, `${T("asked-q2")} button >> nth=0`); await h.holdUntil(0.66); await press(p, h, T("info-send")); await waitFor(p, T("info-edit")); await h.holdUntil(0.84); await show(p, h, T("info-edit")); } },
      { route: () => `/procurement/info/${example().info}`, ready: T("info-card"),
        voice: v("Soyuducu vitrinlər üzrə cavablar isə artıq yığılıb. Hər sualın altında hamının cavabı yan-yana durur. «Bəli» yaşıl, «Xeyr» qırmızıdır, müqayisə etmək asandır.",
          "А по холодильным витринам ответы уже собраны. Под каждым вопросом стоят ответы всех. «Да» зелёным, «Нет» красным, сравнивать легко.",
          "For the refrigerated displays the answers are already in. Under each question everybody's answer stands side by side. «Yes» is green, «No» is red, so it is easy to compare."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await lift(p, h, T("info-answers")); await h.holdUntil(0.45); await show(p, h, T("answers-q1")); await h.holdUntil(0.7); await show(p, h, T("answers-q2")); } },
      { voice: v("Uyğun gələnləri qeyd edirik və bir düymə ilə onlarla tender keçiririk. Seçdiyimiz təchizatçılar orada artıq işarələnib.",
          "Отмечаем, кто подходит, и одной кнопкой проводим с ними тендер. Выбранные поставщики там уже отмечены.",
          "We mark those who fit, and one button holds a tender with them. The suppliers we chose are already marked there."),
        do: async (p, l, h) => { const { suppliers } = example(); await lift(p, h, T("info-fits")); await h.holdUntil(0.14); await press(p, h, T(`info-fits-${suppliers.shop}`)); await h.holdUntil(0.32); await press(p, h, T(`info-fits-${suppliers.steel}`)); await h.holdUntil(0.56); await lift(p, h, T("info-hero")); await show(p, h, T("info-act-tender")); } },
    ],
  },

  "procurement-auctions": {
    route: "/procurement/tenders", title: v("Auksion: qiymət gözünüzün qabağında düşür", "Аукцион: цена падает на глазах", "An auction: the price falls before your eyes"), posterAfterScene: 1,
    scenes: [
      { ready: T("tenders-page"),
        voice: v("Eyni malı çoxları satırsa, auksion keçirin: təchizatçılar ən aşağı qiyməti görür və ondan aşağı yazır. Auksionu sorğudan və ya bu düymədən başlayırıq. Şəkər və un üçün biri artıq gedir.",
          "Если одно и то же продают многие, проведите аукцион: поставщики видят самую низкую цену и предлагают ниже. Начинают его из заявки или этой кнопкой. Один уже идёт: сахар и мука.",
          "If many sell the same goods, hold an auction: suppliers see the lowest price and go below it. It starts from a request or with this button. One is running already, for sugar and flour."),
        do: async (p, l, h) => { const { live } = example(); await h.holdUntil(0.5); await show(p, h, T("auction-new")); await h.holdUntil(0.76); await show(p, h, T(`auction-${live}`)); await h.holdUntil(0.94); await press(p, h, T(`auction-${live}`)); } },
      { route: () => `/procurement/auctions/${example().live}`, ready: T("auction-best"),
        voice: v("Səhifə canlıdır, yeniləmək lazım deyil. Böyük rəqəm ən aşağı qiymətdir, sağda qalan vaxt. İndi baxın: təchizatçılar bir-birinin ardınca endirir, qrafik də düşür.",
          "Страница живая, обновлять её не нужно. Крупная цифра — самая низкая цена, справа оставшееся время. Смотрите: поставщики один за другим снижают, и график идёт вниз.",
          "The page is live and needs no refreshing. The large number is the lowest price, and on the right is the time left. Now watch: the suppliers go lower one after another, and the chart falls."),
        do: async (p, l, h) => { const { liveTokens: one } = example(); await show(p, h, T("auction-best")); await h.holdUntil(0.36); await show(p, h, T("auction-clock")); await h.holdUntil(0.5); await atLink(p, one.tea, { action: "bid", total: 3390 }); await h.sleep(3200); await atLink(p, one.coffee, { action: "bid", total: 3340 }); await show(p, h, T("auction-chart")); await h.sleep(2600); } },
      { voice: v("Aşağıda kim necə durur: birinci qiyməti də, indikini də görürük. Bunu yalnız siz görürsünüz. Təchizatçılar bir-birinin adını bilmir.", "Ниже видно, кто на каком месте: и первая цена, и нынешняя. Это видите только вы. Поставщики имён друг друга не знают.", "Below is who stands where, with their first price and the present one. Only you see this. The suppliers do not know each other's names."),
        do: async (p, l, h) => { await lift(p, h, T("auction-suppliers")); await h.holdUntil(0.3); await show(p, h, `${T("auction-suppliers")} li >> nth=0`); await h.holdUntil(0.6); await show(p, h, `${T("auction-suppliers")} li >> nth=1`); await asSupplier(p); } },
      { route: (_p, l) => `/supplier/offer/${example().liveTokens.tea}?lang=${l}`, ready: T("room-prices"),
        voice: v("Təchizatçının telefonunda isə belədir: ondan aşağı qiymət var, yanında bir düymə. Basır, təsdiqləyir və yenidən öndədir. Son dəqiqələrdə kimsə endirsə, vaxt beş dəqiqə uzanır ki, hamı cavab verə bilsin.",
          "А у поставщика так: есть цена ниже его, и рядом одна кнопка. Нажал, подтвердил и снова впереди. Если кто-то снизит в последние минуты, время продлится на пять минут, чтобы успели ответить все.",
          "This is what the supplier sees: somebody is lower, and there is one button. They press it, confirm, and lead again. If anybody goes lower in the last minutes, five more minutes are added so that everybody can answer."),
        do: async (p, l, h) => { await show(p, h, T("room-place")); await h.holdUntil(0.24); await press(p, h, T("room-step")); await h.holdUntil(0.4); await press(p, h, T("room-yes")); await h.sleep(900); await show(p, h, T("room-place")); } },
      { route: () => `/procurement/auctions/${example().over}`, ready: T("auction-act-decide"),
        voice: v("Zeytun yağının auksionu bitib. Proqram auksionda nə qədər qənaət olunduğunu yazır. Bir düymə ilə qalibə sifariş veririk. Ən aşağı olmayan qiyməti seçsək, səbəbini yazmalıyıq.",
          "Аукцион на оливковое масло закончился. Программа пишет, сколько он сэкономил. Одной кнопкой делаем заказ победителю. Если выбрать не самую низкую цену, нужно написать причину.",
          "The auction for olive oil is over. The program says how much it saved. With one button we order from the winner. If we choose a price that is not the lowest, we have to write why."),
        do: async (p, l, h) => { await h.holdUntil(0.18); await show(p, h, T("auction-saved")); await h.holdUntil(0.44); await press(p, h, T("auction-act-decide")); await waitFor(p, T("auction-ask-yes")); await h.holdUntil(0.62); await press(p, h, T("auction-ask-yes")); await waitFor(p, T("auction-order")); } },
    ],
  },

  "procurement-supplier-card": {
    route: "/procurement/suppliers", title: v("Təchizatçının kartı: sənəd, qiymətləndirmə, razılaşdırılmış qiymət", "Карточка поставщика: документы, оценка, согласованные цены", "The card of a supplier: papers, rating, agreed prices"), posterAfterScene: 1,
    scenes: [
      { ready: "main a[href*='/procurement/suppliers/']",
        voice: v("Hər təchizatçının plitkasında onun vəziyyəti yazılıb: təsdiqlənib, yoxlanmayıb və ya sənəd göndərib. Sənədi gələn şirkəti açaq.", "На плитке каждого поставщика написано, как он стоит: одобрен, не проверен или прислал документы. Откроем компанию, от которой пришли документы.", "The tile of every supplier says how they stand: approved, not checked, or papers have come. Let us open the company whose papers have arrived."),
        do: async (p, l, h) => { const { suppliers } = example(), tile = `main a[href*='${suppliers.packs}']`; await h.holdUntil(0.3); await show(p, h, `main a[href*='${suppliers.coffee}']`); await h.holdUntil(0.62); await show(p, h, tile); await h.holdUntil(0.92); await press(p, h, tile); await waitFor(p, T("supplier-hero")); } },
      { route: () => `/procurement/suppliers/${example().suppliers.packs}`, ready: T("supplier-papers"),
        voice: v("Sənədləri təchizatçı özü link ilə göndərib, biz heç nə yükləmədik. Baxırıq və qəbul edirik. Bank rekvizitləri hələ gəlməyib, onu gözləyirik.", "Документы поставщик прислал сам по ссылке, мы ничего не загружали. Смотрим и принимаем. Банковские реквизиты ещё не пришли, их ждём.", "The supplier sent the papers at a link, we uploaded nothing. We look and accept them. The bank details have not come yet, so we wait for them."),
        do: async (p, l, h) => { await lift(p, h, T("supplier-papers")); await h.holdUntil(0.42); await press(p, h, T("paper-accept-registration")); await h.holdUntil(0.6); await press(p, h, T("paper-accept-tax")); await h.holdUntil(0.8); await show(p, h, T("paper-bank")); } },
      { voice: v("Ulduzlar rəy deyil, faktdır: vaxtında gətiribmi, qiyməti başqalarından yüksəkdirmi və malın keyfiyyəti necə olub. Son bir il hesablanır.", "Звёзды — не мнение, а факты: привозит ли вовремя, дороже ли он других и каким был товар. Считается последний год.", "The stars are facts, not opinions: whether they deliver on time, whether they cost more than others and how good the goods were. The last year is counted."),
        do: async (p, l, h) => { await lift(p, h, T("supplier-rating")); await h.holdUntil(0.34); await show(p, h, T("supplier-stars")); } },
      { voice: v("Bir mal üçün qiyməti əvvəlcədən razılaşdırmısınızsa, buraya yazın. Müddəti bitənə qədər sifarişi bir düymə ilə verirsiniz, yenidən qiymət soruşmursunuz.", "Если цену на товар вы согласовали заранее, впишите её сюда. До конца её срока заказ делается одной кнопкой, цены заново не спрашивают.", "If the price of something is agreed in advance, write it here. Until it runs out an order takes one button and nobody asks for prices again."),
        do: async (p, l, h) => { await lift(p, h, T("supplier-prices")); await h.holdUntil(0.3); await show(p, h, T("price-Karton qutu")); await h.holdUntil(0.6); await press(p, h, T("price-more-Karton qutu")); await h.holdUntil(0.8); await show(p, h, T("price-order")); } },
      { voice: v("Sonda qərar: təsdiqləyirik. Hər sənəd hazır deyilsə, proqram səbəbi soruşur. Bağladığınız təchizatçıya isə nə sifariş, nə qiymət sorğusu getməz, səbəbi kartda qalar.", "В конце решение: одобряем. Если готовы не все документы, программа спросит причину. А закрытому поставщику не уйдёт ни заказ, ни запрос цены, и причина останется в карточке.", "At the end comes the decision: we approve. If some papers are missing, the program asks why. A supplier you close gets neither an order nor a price request, and the reason stays on the card."),
        do: async (p, l, h) => { await press(p, h, T("supplier-act-approve")); await waitFor(p, T("supplier-ask-yes")); await write(p, h, T("supplier-why"), v("Bank rekvizitləri bu həftə gəlir", "Реквизиты придут на этой неделе", "The bank details come this week")[l], 0.5); await h.holdUntil(0.56); await press(p, h, T("supplier-ask-yes")); await show(p, h, T("supplier-state")); } },
    ],
  },

  "procurement-reports": {
    route: "/procurement/reports", title: v("Təchizat hesabatları: pul, vaxt, marja", "Отчёты по закупкам: деньги, сроки, маржа", "Purchasing reports: money, time, margin"), posterAfterScene: 1,
    scenes: [
      { ready: KPI(0),
        voice: v("Rəhbər soruşur: təchizata nə qədər pul getdi, kim vaxtında gətirir? Cavab bu səhifədədir. Başlanğıc tarixini yarım il əvvələ çəkirik və «Göstər» basırıq.",
          "Руководитель спрашивает: сколько ушло на закупки и кто привозит вовремя? Ответ на этой странице. Ставим начало на полгода назад и нажимаем «Показать».",
          "The manager asks: how much went on buying, and who delivers on time? The answer is on this page. We move the start half a year back and press «Show»."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await show(p, h, "#report-from"); await h.holdUntil(0.66); await p.locator("#report-from").fill(new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10)); await h.holdUntil(0.84); await press(p, h, button(l, "procurement.reports.show")); await h.sleep(900); await waitFor(p, KPI(0)); } },
      { voice: v("Yuxarıda qısa cavab var: neçə sifariş, təsdiqlənmiş xərc, vaxtında gələnlərin faizi və orta gecikmə. Yanında indi gecikən sifarişlər, bir də təsdiqin neçə saat çəkdiyi.",
          "Сверху короткий ответ: сколько заказов, согласованный расход, доля привезённого вовремя и среднее опоздание. Рядом заказы, которые опаздывают сейчас, и сколько часов длится согласование.",
          "At the top is the short answer: how many orders, the approved spend, the share delivered on time and the average delay. Next to them are the orders late now and how many hours an approval takes."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await show(p, h, KPI(0)); await h.holdUntil(0.25); await show(p, h, KPI(1)); await h.holdUntil(0.38); await show(p, h, KPI(2)); await h.holdUntil(0.52); await show(p, h, KPI(3)); await h.holdUntil(0.66); await show(p, h, KPI(4)); await h.holdUntil(0.84); await show(p, h, KPI(5)); } },
      { voice: v("Birinci cədvəl təchizatçılardır. Ən çox pul gedən yuxarıda durur. Qəhvə təchizatçısı hər dəfə vaxtında gətirib. Çay təchizatçısı isə gecikir, neçə gün gecikdiyi də yazılıb. Danışığa bu rəqəmlə gedin.",
          "Первая таблица — поставщики. Выше тот, кому ушло больше денег. Поставщик кофе каждый раз привозил вовремя. А поставщик чая опаздывает, и написано, на сколько дней. С этой цифрой и идите на переговоры.",
          "The first table is the suppliers. Whoever got the most money stands higher. The coffee supplier was on time every time. The tea supplier runs late, and it says by how many days. Take that number to your next talk with them."),
        do: async (p, l, h) => { const { suppliers } = example(), row = (id) => `${PART(0)} tr:has(a[href*='${id}'])`; await lift(p, h, PART(0)); await h.holdUntil(0.3); await show(p, h, `${row(suppliers.coffee)} td >> nth=0`); await h.holdUntil(0.42); await show(p, h, `${row(suppliers.coffee)} td >> nth=3`); await h.holdUntil(0.6); await show(p, h, `${row(suppliers.tea)} td >> nth=4`); await h.holdUntil(0.74); await show(p, h, `${row(suppliers.tea)} td >> nth=5`); } },
      { voice: v("Mal müştəri sövdələşməsi üçün alınıbsa, marja da hesablanır: müştəri nə qədər ödəyir, mal bizə neçəyə başa gəlib, bizə nə qalır. Çay sövdələşməsi az qazandırır, növbəti dəfə qiyməti əvvəlcədən yoxlayarıq.",
          "Если товар куплен под сделку клиента, считается и маржа: сколько платит клиент, во сколько обошёлся товар и что осталось нам. Сделка с чаем приносит мало, в следующий раз проверим цену заранее.",
          "If the goods were bought for a customer's deal, the margin is counted too: what the customer pays, what the goods cost us and what is left. The tea deal earns little, so next time we check the price beforehand."),
        do: async (p, l, h) => { const { reported } = example(), cell = (id, n) => `${PART(1)} tr:has(a[href*='${id}']) td >> nth=${n}`; await lift(p, h, PART(1)); await h.holdUntil(0.28); await show(p, h, cell(reported.good, 1)); await h.holdUntil(0.4); await show(p, h, cell(reported.good, 2)); await h.holdUntil(0.52); await show(p, h, cell(reported.good, 3)); await h.holdUntil(0.66); await show(p, h, cell(reported.thin, 3)); } },
      { voice: v("Ən aşağıda dövrün bütün sifarişləri var. Gecikən dərhal görünür, nömrəsinə bassanız, kartı açılar.",
          "В самом низу все заказы за период. Опаздывающий сразу видно, а нажмёте на номер — откроется его карточка.",
          "At the bottom are all the orders of the period. A late one is seen at once, and pressing its number opens its card."),
        do: async (p, l, h) => { const { reported } = example(), row = `${PART(2)} tr:has(a[href*='${reported.late}'])`; await lift(p, h, PART(2)); await h.holdUntil(0.4); await show(p, h, `${row} td >> nth=3`); await h.holdUntil(0.68); await show(p, h, `${row} a`); } },
      { voice: v("Hesabatı rəhbərə göndərmək üçün «Excel» və ya «PDF» basın. Faylda seçdiyiniz dövrün eyni rəqəmləri olur.",
          "Чтобы отправить отчёт руководителю, нажмите «Excel» или «PDF». В файле будут те же цифры за выбранный период.",
          "To send the report to the manager, press «Excel» or «PDF». The file has the same numbers for the period you chose."),
        do: async (p, l, h) => { await p.locator("#report-from").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" })).catch(() => {}); await h.sleep(900); await h.holdUntil(0.34); await show(p, h, "main a[href*='format=xlsx']"); await h.holdUntil(0.5); await show(p, h, "main a[href*='format=pdf']"); } },
    ],
  },
};
