/**
 * The loyalty program's films, on one made-up coffee house: scripts/help-video/loyalty-program-film-seed.ts makes it,
 * scripts/help-video/loyalty-campaign-film-hook.cjs stands in for WhatsApp. Everything pressed here is really done on
 * the stand: the purchase is written, the code is the one that was «sent».
 *
 * Seed again before each language: a reminder goes to a guest once in two weeks, and a code is good once.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

const T = (id) => [`[data-testid='${id}']`]
const waitFor = (p, sel, ms = 20_000) => p.locator(sel[0]).first().waitFor({ state: "visible", timeout: ms }).catch(() => {})
const text = (name) => { try { return readFileSync(join(process.env.FILM_DIR ?? "", name), "utf8").trim() } catch { return "" } }
const film = () => JSON.parse(text("program.json") || "{}")
/** The stand writes the code WhatsApp would have carried; the newest one is what the guest reads out. */
const code = () => text("code")
/** The keys of a US keyboard for a card's code: a scanner presses them, capitals with Shift, whatever language is on. */
const keyOf = (sign) => (/[A-Z]/.test(sign) ? `Shift+Key${sign}` : /[a-z]/.test(sign) ? `Key${sign.toUpperCase()}` : /\d/.test(sign) ? `Digit${sign}` : { "-": "Minus", _: "Shift+Minus", ".": "Period" }[sign])
/** A scanner is a keyboard that types very fast and presses Enter, wherever the cursor stands. */
const scan = async (p, token = film().seideCard) => {
  // the till listens once it has come alive and the last customer is put away; a scan before that loses its first signs
  await p.locator("[data-testid='till-today'], #till-find").first().waitFor({ state: "visible", timeout: 10_000 })
  await p.waitForTimeout(1200)
  await p.evaluate(() => document.activeElement?.blur())
  for (const sign of token ?? "") await p.keyboard.press(keyOf(sign))
  await p.keyboard.press("Enter")
  await p.locator("[data-testid='till-member']").first().waitFor({ state: "visible", timeout: 15_000 })
}
/** The card a guest has just made, taken from its own address: the till reads this one. */
let madeCard = ""
/** The guest's page stands in the frame as a phone does: its own width, on a quiet ground — also on the page it leads to. */
const PHONE = `
  html, body { background: #3a332b !important; }
  body > div[lang], body > div:not([lang]):has(> [lang]) { max-width: 420px; margin: 8px auto !important; border: 9px solid #14110d; border-radius: 40px; overflow: hidden auto; height: 704px; min-height: 0 !important; scrollbar-width: none; background: #fff; }`
const phone = async (p) => {
  await p.addInitScript((css) => {
    if (!location.pathname.startsWith("/k/")) return
    const dress = () => document.documentElement.appendChild(Object.assign(document.createElement("style"), { textContent: css }))
    if (document.documentElement) dress()
    else document.addEventListener("readystatechange", dress, { once: true })
  }, PHONE)
  await p.addStyleTag({ content: PHONE })
}
const settle = (p, ms = 900) => p.waitForTimeout(ms)

export default {
  "loyalty-dashboard": {
    route: "/loyalty/dashboard",
    title: { az: "Loyallıq paneli", ru: "Панель лояльности", en: "Loyalty Dashboard" },
    posterAfterScene: 2,
    scenes: [
      {
        ready: T("loyalty-panel-sentence"),
        voice: {
          az: "«Proqram necə gedir» səhifəsi hər şeyi bir cümlə ilə deyir: son otuz gündə kartla neçə müştəri gəlib, neçəsi təkrar gəlib və neçə hədiyyə vermisiniz. Dövrü yuxarıda seçirsiniz.",
          ru: "Страница «Как идёт программа» говорит всё одним предложением: сколько клиентов пришли с картой за тридцать дней, сколько вернулись и сколько подарков вы выдали. Период выбирается сверху.",
          en: "The page on how the program is going says it all in one sentence: how many customers came with a card in thirty days, how many came back, and how many gifts you gave. The period is chosen at the top.",
        },
        do: async (p, l, h) => {
          await h.hover(T("loyalty-panel-sentence"))
          await h.holdUntil(0.75)
          await h.moveTo("main button:has-text('30')")
        },
      },
      {
        voice: {
          az: "Dörd rəqəm: proqramın üzvləri, kartla gələnlər, kartla satış və verilən hədiyyələr. Hər birinin altında əvvəlki dövr də yazılıb.",
          ru: "Четыре числа: участники программы, пришедшие с картой, продажи по картам и выданные подарки. Под каждым — прошлый период.",
          en: "Four figures: the members, those who came with a card, sales by card, and the gifts given. Under each one is the period before.",
        },
        do: async (p, l, h) => {
          await h.hover(T("loyalty-tile-members"))
          await h.holdUntil(0.35)
          await h.moveTo(T("loyalty-tile-came"))
          await h.holdUntil(0.55)
          await h.moveTo(T("loyalty-tile-sales"))
          await h.holdUntil(0.75)
          await h.moveTo(T("loyalty-tile-rewards"))
        },
      },
      {
        voice: {
          az: "«İndi nə etməli» konkret iş deyir: bu müştərilərin pulsuz qəhvəyə xalı çatır. Xatırlatma düyməsini basırıq: əvvəlcə mesajın kimə gedəcəyi görünür, göndərmək isə ikinci basışdır.",
          ru: "«Что сделать сейчас» называет дело: этим клиентам уже хватает баллов на бесплатный кофе. Нажимаем «Напомнить»: сначала видно, кому уйдёт сообщение, а отправляет только второе нажатие.",
          en: "What to do now names the job: these customers already have the points for a free coffee. We press the reminder: first you see who will get the message, and only the second press sends it.",
        },
        do: async (p, l, h) => {
          await h.hover(T("loyalty-panel-todo"))
          await h.holdUntil(0.35)
          await h.click(T("loyalty-remind-open"))
          await waitFor(p, T("loyalty-remind-plan"))
          await h.hover(T("loyalty-remind-plan"))
          await h.holdUntil(0.85)
          await h.click(T("loyalty-remind-send"))
          await waitFor(p, T("loyalty-remind-done"), 60_000)
        },
      },
      {
        voice: {
          az: "Çoxdan gəlməyənlərin siyahısı da buradadır: kim olduqları və axırıncı dəfə nə vaxt gəldikləri görünür.",
          ru: "Здесь же список тех, кто давно не приходил: видно, кто это и когда был в последний раз.",
          en: "The list of those who have not come for a while is here too: who they are and when they came last.",
        },
        do: async (p, l, h) => {
          await h.click(T("loyalty-away-open"))
          await waitFor(p, T("loyalty-away-list"))
          await h.hover(T("loyalty-away-list"))
        },
      },
      {
        voice: {
          az: "Sarı blok baxmağa dəyən şeyi göstərir: bir hədiyyə müştəri kodu olmadan verilib. Bu, ittiham deyil, yoxlamaq üçün səbəbdir.",
          ru: "Жёлтый блок показывает, на что стоит взглянуть: один подарок выдан без кода клиента. Это не обвинение, а повод проверить.",
          en: "The yellow block shows what is worth a look: one gift was given without the customer's code. It is not an accusation, only a reason to check.",
        },
        do: async (p, l, h) => { await h.hover(T("loyalty-panel-check")) },
      },
      {
        voice: {
          az: "Qrafikdə həftələr üzrə ilk dəfə və təkrar gələnlər var. Yanında dövrün ən yaxşı müştəriləri: neçə dəfə gəliblər və nə qədər xərcləyiblər.",
          ru: "На графике — по неделям, кто пришёл впервые и кто вернулся. Рядом лучшие клиенты периода: сколько раз были и сколько потратили.",
          en: "The chart shows, week by week, who came for the first time and who came back. Beside it are the best customers: how often they came and how much they spent.",
        },
        do: async (p, l, h) => {
          await h.hover(T("loyalty-panel-chart"))
          await h.holdUntil(0.55)
          await h.moveTo(T("loyalty-panel-best"))
        },
      },
      {
        voice: {
          az: "«Kassa əməliyyatları» vərəqində kassanın bütün işi var: hər alış və hər hədiyyə, vaxtı və kassiri ilə.",
          ru: "На вкладке «Операции кассы» — вся работа кассы: каждая покупка и каждый подарок, со временем и кассиром.",
          en: "The till operations tab holds all the till's work: every purchase and every gift, with its time and cashier.",
        },
        do: async (p, l, h) => {
          await h.click(T("loyalty-tab-operations"))
          await waitFor(p, T("till-operations-list"))
          await h.hover(T("till-operations-list"))
        },
      },
    ],
  },

  "loyalty-pos": {
    route: "/loyalty/pos",
    title: { az: "Loyallıq kassası", ru: "Касса лояльности", en: "Loyalty POS" },
    posterAfterScene: 5,
    scenes: [
      {
        ready: T("till-operations"),
        voice: {
          az: "Kassa. Müştərini telefonla, kart nömrəsi ilə və ya QR kodla tapırsınız. Aşağıda bu gün kassada nə edildiyi görünür.",
          ru: "Касса. Клиента находят по телефону, по номеру карты или по QR-коду. Ниже видно, что сегодня уже сделано на кассе.",
          en: "The till. You find a customer by phone, by card number or by QR code. Below is what the till has done today.",
        },
        do: async (p, l, h) => {
          await h.hover("#till-find")
          await h.holdUntil(0.65)
          await h.hover(T("till-operations"))
        },
      },
      {
        voice: {
          az: "Müştəri nömrəsini deyir. Yazırıq və tapırıq. Kənanın hələ kartı yoxdur: kart bu alışla özü açılacaq.",
          ru: "Клиент называет номер. Вводим и находим. У Кенана карты ещё нет: она откроется сама с этой покупкой.",
          en: "The customer says the number. We type it and find him. Kanan has no card yet: it opens by itself with this purchase.",
        },
        do: async (p, l, h) => {
          await h.fill("#till-find", "050 555 01 42")
          await h.holdUntil(0.4)
          await h.click("[data-testid='till-find'] button[type='submit']")
          await waitFor(p, T("till-member"))
          await h.hover(T("till-member"))
        },
      },
      {
        voice: {
          az: "Yalnız alışın məbləğini yazırıq: on səkkiz manat əlli qəpik. Xalı kassir yazmır, proqram özü hesablayır. Alışı keçiririk.",
          ru: "Вводим только сумму покупки: восемнадцать манатов пятьдесят гяпиков. Баллы кассир не пишет, их считает программа. Проводим покупку.",
          en: "We type only the purchase amount: eighteen manats fifty. The cashier never writes points, the program counts them. We record the purchase.",
        },
        do: async (p, l, h) => {
          await h.fill("#till-amount", "18.50")
          await h.holdUntil(0.4)
          await h.hover(T("till-earn"))
          await h.holdUntil(0.82)
          await h.click(T("till-commit"))
          await waitFor(p, T("till-done"))
        },
      },
      {
        voice: {
          az: "Hazırdır, Kənan ilk xallarını aldı. Səhv olubsa, alışı otuz dəqiqə ərzində ləğv etmək olar.",
          ru: "Готово, Кенан получил первые баллы. Если ошиблись, покупку можно отменить в течение тридцати минут.",
          en: "Done, Kanan has his first points. If it was a mistake, the purchase can be cancelled within thirty minutes.",
        },
        do: async (p, l, h) => {
          await h.hover(T("till-done"))
          await h.holdUntil(0.55)
          await h.moveTo(T("till-undo"))
          await h.holdUntil(0.92)
          await h.click(T("till-next"))
        },
      },
      {
        voice: {
          az: "Növbəti müştəri kartını göstərir. QR skanerlə oxuyuruq: heç bir sahəyə basmaq lazım deyil. Səidənin xalları, səviyyəsi və son gəlişi dərhal açılır.",
          ru: "Следующая клиентка показывает карту. Считываем QR сканером: никуда нажимать не нужно. Баллы, уровень и последний визит Саиды открываются сразу.",
          en: "The next customer shows her card. We scan the QR: there is no need to click any field. Saida's points, tier and last visit open at once.",
        },
        do: async (p, l, h) => {
          await h.holdUntil(0.42)
          await scan(p)
          await waitFor(p, T("till-member"))
          await h.hover(T("till-balance"))
        },
      },
      {
        voice: {
          az: "Otuz iki manatlıq alış və promo kod. Endirim yaşıl sətirdə və yekunda dərhal görünür.",
          ru: "Покупка на тридцать два маната и промокод. Скидка сразу видна в зелёной строке и в итоге.",
          en: "A purchase of thirty-two manats and a promo code. The discount shows at once, in the green line and in the total.",
        },
        do: async (p, l, h) => {
          await h.fill("#till-amount", "32")
          await h.fill("#till-promo", "SEHER10")
          await h.click("#till-promo + button")
          await waitFor(p, T("till-promo-ok"))
          await h.hover(T("till-promo-ok"))
          await h.holdUntil(0.8)
          await h.moveTo(T("till-pay"))
        },
      },
      {
        voice: {
          az: "Səidə bir hissəsini xalla ödəmək istəyir: yüz xal beş manat edir. Alışı keçiririk və telefonuna altı rəqəmli kod gedir.",
          ru: "Саида хочет часть оплатить баллами: сто баллов — это пять манатов. Проводим покупку, и ей на телефон уходит код из шести цифр.",
          en: "Saida wants to pay a part with points: a hundred points are five manats. We record the purchase and a six-digit code goes to her phone.",
        },
        do: async (p, l, h) => {
          await h.click("[data-testid='till-points'] input[type='checkbox']")
          await waitFor(p, ["#till-points"])
          await h.fill("#till-points", "100")
          await h.holdUntil(0.6)
          await h.click(T("till-commit"))
          await waitFor(p, T("till-points-code"), 40_000)
        },
      },
      {
        voice: {
          az: "Kodu müştəri deyir, kassir yazır. Kod olmadan onun xalını heç kim xərcləyə bilməz. Alış keçirildi: xallar silindi və ödənən məbləğə yeniləri yazıldı.",
          ru: "Код называет клиент, кассир вводит. Без кода его баллы не потратит никто. Покупка проведена: баллы списаны, а за оплаченную сумму начислены новые.",
          en: "The customer reads the code out and the cashier types it. Without it nobody can spend her points. The purchase is recorded: points are taken, and new ones are given for the amount paid.",
        },
        do: async (p, l, h) => {
          await settle(p, 500)
          await h.fill("[data-testid='till-points-code'] input", code())
          await h.holdUntil(0.5)
          await h.click("[data-testid='till-points-code'] button[type='submit']")
          await waitFor(p, T("till-done"), 30_000)
          await h.hover(T("till-done"))
        },
      },
      {
        voice: {
          az: "Hədiyyə də burada verilir. Müştərini yenidən tapıb «Mükafat ver» vərəqini açırıq: xalı çatan hədiyyələrin düyməsi aktivdir. Bunun üçün də müştərinin kodu lazımdır.",
          ru: "Подарок выдают здесь же. Снова находим клиента и открываем вкладку «Выдать награду»: у подарков, на которые хватает баллов, кнопка активна. Для этого тоже нужен код клиента.",
          en: "A gift is given here too. We find the customer again and open the reward tab: gifts she has the points for have an active button. This needs the customer's code as well.",
        },
        do: async (p, l, h) => {
          await h.click(T("till-next"))
          await settle(p, 400)
          await scan(p)
          await waitFor(p, T("till-tab-reward"))
          await h.holdUntil(0.4)
          await h.click(T("till-tab-reward"))
          await waitFor(p, T("till-reward-list"))
          await h.hover("[data-testid='till-reward-list'] button >> nth=0")
        },
      },
    ],
  },

  "loyalty-card": {
    route: "/loyalty/builder",
    title: { az: "Müştəri kartı necə alır", ru: "Как клиент получает карту", en: "How a Customer Gets the Card" },
    posterAfterScene: 4,
    scenes: [
      {
        ready: T("builder-settings"),
        voice: {
          az: "Müştəri kartı kassirsiz, özü ala bilər. «Konstruktor»un aşağısında bu ayarı açırıq: QR kod yaranır. Onu çap edib kassanın yanında qoyursunuz.",
          ru: "Клиент может получить карту сам, без кассира. Внизу «Конструктора» включена эта настройка: появляется QR-код. Распечатайте его и поставьте у кассы.",
          en: "A customer can get the card without the cashier. At the bottom of the Builder this setting is on, and it gives a QR code. Print it and put it by the till.",
        },
        do: async (p, l, h) => {
          await h.hover(T("loyalty-join-card"))
          await h.holdUntil(0.55)
          await h.hover("[data-testid='loyalty-join-link'] img")
        },
      },
      {
        get route() { return film().join ?? "/loyalty/builder" },
        ready: T("join-name"),
        voice: {
          az: "Müştəri kodu telefonla açır. Proqram yükləmək və qeydiyyatdan keçmək lazım deyil: adını və nömrəsini yazır. Yuxarıda qoşulana verilən hədiyyə xalları yazılıb.",
          ru: "Клиент открывает код телефоном. Ничего устанавливать не нужно: он пишет имя и номер. Вверху сказано, сколько баллов дарят за вступление.",
          en: "The customer opens the code with a phone. There is nothing to install: they write a name and a number. At the top it says how many points joining gives.",
        },
        do: async (p, l, h) => {
          await phone(p)
          await h.hover(T("join-gift"))
          await h.holdUntil(0.4)
          await h.fill(T("join-name"), "Lamiyə Əhmədova")
          await h.fill(T("join-phone"), "050 733 18 26")
        },
      },
      {
        voice: {
          az: "Nömrəyə WhatsApp-da altı rəqəmli kod gəlir. Kodu yazır və kart hazırdır. Bir nömrəyə yalnız bir kart düşür.",
          ru: "На номер в WhatsApp приходит код из шести цифр. Клиент вводит его, и карта готова. На один номер — одна карта.",
          en: "A six-digit code comes to the number in WhatsApp. They type it and the card is ready. One number has one card.",
        },
        do: async (p, l, h) => {
          await h.click(T("join-send"))
          await waitFor(p, T("join-code"), 40_000)
          await settle(p, 400)
          await h.holdUntil(0.4)
          await h.fill(T("join-code"), code())
          await h.holdUntil(0.62)
          await h.click(T("join-confirm"))
          await waitFor(p, T("loyalty-card"), 40_000)
          madeCard = new URL(p.url()).pathname.split("/").pop() ?? ""
        },
      },
      {
        voice: {
          az: "Bu, müştərinin öz kartıdır: xalı, səviyyəsi, hədiyyələri və tarixçəsi. Kassada bu QR kodu göstərir. Linki saxlasa, kart həmişə əlinin altındadır.",
          ru: "Это карта самого клиента: баллы, уровень, подарки и история. На кассе он показывает этот QR-код. Сохранит ссылку — карта всегда под рукой.",
          en: "This is the customer's own card: points, tier, gifts and history. At the till they show this QR code. With the link saved, the card is always at hand.",
        },
        do: async (p, l, h) => {
          await h.hover(T("loyalty-card-points"))
          await h.holdUntil(0.55)
          await h.hover("[data-testid='loyalty-card'] svg, [data-testid='loyalty-card'] img >> nth=0")
        },
      },
      {
        route: "/loyalty/pos",
        ready: ["#till-find"],
        voice: {
          az: "Kassada kartı skanerlə oxuyuruq: müştəri dərhal açılır. Alışın məbləğini yazırıq, xallar özü yazılır. Kartda yeni xal da görünür, WhatsApp-a isə mesaj gedir.",
          ru: "На кассе считываем карту сканером: клиент сразу открывается. Вводим сумму, баллы начисляются сами. На карте виден новый баланс, а в WhatsApp уходит сообщение.",
          en: "At the till we scan the card and the customer opens at once. We type the amount and the points are given by themselves. The card shows the new balance, and a message goes to WhatsApp.",
        },
        do: async (p, l, h) => {
          await h.holdUntil(0.15)
          await scan(p, madeCard)
          await waitFor(p, T("till-member"))
          await h.hover(T("till-balance"))
          await h.holdUntil(0.45)
          await h.fill("#till-amount", "14.20")
          await h.hover(T("till-earn"))
          await h.holdUntil(0.75)
          await h.click(T("till-commit"))
          await waitFor(p, T("till-done"))
          await h.hover(T("till-done"))
        },
      },
    ],
  },

  "loyalty-tiers": {
    route: "/loyalty/tiers",
    title: { az: "Loyallıq səviyyələri", ru: "Уровни лояльности", en: "Loyalty Tiers" },
    posterAfterScene: 2,
    scenes: [
      {
        ready: T("catalog-row"),
        voice: {
          az: "Səviyyələr daimi müştərini mükafatlandırır: nə qədər çox xal toplayıbsa, hər alışda bir o qədər çox qazanır. Burada üç pillə var: Bürünc, Gümüş və Qızıl.",
          ru: "Уровни награждают постоянных клиентов: чем больше баллов человек набрал, тем больше получает за каждую покупку. Здесь три ступени: бронза, серебро и золото.",
          en: "Tiers reward regular customers: the more points they have collected, the more they earn with every purchase. Here there are three steps: bronze, silver and gold.",
        },
        do: async (p, l, h) => {
          await h.hover("[data-testid='catalog-row']:nth-child(1)")
          await h.holdUntil(0.7)
          await h.moveTo("[data-testid='catalog-row']:nth-child(3)")
        },
      },
      {
        voice: {
          az: "Yeni pillə əlavə edək. Adını yazırıq: Platin. Min iki yüz xaldan başlasın. Yandakı pilləkən onun yerini göstərir.",
          ru: "Добавим ступень. Пишем название: Platin. Пусть начинается с тысячи двухсот баллов. Лестница рядом показывает её место.",
          en: "Let us add a step. We write its name, Platin, and let it start at twelve hundred points. The ladder beside it shows where it stands.",
        },
        do: async (p, l, h) => {
          await h.click(T("catalog-new"))
          await waitFor(p, T("tier-form"))
          await h.fill(T("tier-name"), "Platin")
          await h.holdUntil(0.5)
          await h.fill(T("tier-from"), "1200")
          await h.holdUntil(0.78)
          await h.hover(T("preview-ladder"))
        },
      },
      {
        voice: {
          az: "İndi neçə dəfə çox xal qazanacağını seçirik: bir yarım dəfə. Yəni iyirmi manatlıq alışa iyirmi yox, otuz xal alacaq. Yadda saxlayırıq.",
          ru: "Теперь выбираем, во сколько раз больше баллов: в полтора раза. То есть за покупку на двадцать манатов — не двадцать баллов, а тридцать. Сохраняем.",
          en: "Now we choose how many times more points: one and a half. So a twenty-manat purchase gives thirty points instead of twenty. We save.",
        },
        do: async (p, l, h) => {
          await h.fill(T("tier-times"), "1.5")
          await h.holdUntil(0.85)
          await h.click(T("form-save"))
          await waitFor(p, ["[data-testid='catalog-row']:nth-child(4)"])
        },
      },
      {
        voice: {
          az: "Platin siyahıdadır. Müştəri lazım olan xalı toplayanda səviyyəsi özü qalxır, sizdən heç nə tələb olunmur. Xallarını xərcləsə də, səviyyəsi düşmür.",
          ru: "Platin в списке. Когда клиент набирает нужные баллы, уровень повышается сам, от вас ничего не требуется. Потратит баллы — уровень не упадёт.",
          en: "Platin is on the list. When a customer collects the points, the tier goes up by itself, nothing is needed from you. Spending points does not bring the tier down.",
        },
        do: async (p, l, h) => {
          await h.hover("[data-testid='catalog-row']:nth-child(4)")
          await h.holdUntil(0.6)
          await h.moveTo("[data-testid='catalog-row']:nth-child(4) [data-testid='row-edit']")
        },
      },
    ],
  },

  "loyalty-earn-rules": {
    route: "/loyalty/earn-rules",
    title: { az: "Xallar nəyə görə verilir", ru: "За что дают баллы", en: "What Earns Points" },
    posterAfterScene: 2,
    scenes: [
      {
        ready: T("catalog-row"),
        voice: {
          az: "Burada müştərinin nəyə görə xal aldığı yazılıb. İndi iki qayda işləyir: hər alışda məbləğə görə xal və karta qoşulana hədiyyə.",
          ru: "Здесь записано, за что клиент получает баллы. Сейчас работают два правила: баллы с суммы каждой покупки и подарок за вступление.",
          en: "This is what customers earn points for. Two rules work now: points on the amount of every purchase, and a gift for joining.",
        },
        do: async (p, l, h) => {
          await h.hover("[data-testid='catalog-row']:nth-child(1)")
          await h.holdUntil(0.7)
          await h.moveTo("[data-testid='catalog-row']:nth-child(2)")
        },
      },
      {
        voice: {
          az: "Ad günü üçün də qayda quraq. Birinci sual: müştəri nəyə görə xal qazansın? Ad gününü seçirik: ildə bir dəfə, həmin gün.",
          ru: "Сделаем правило и для дня рождения. Первый вопрос: за что клиент получит баллы? Выбираем день рождения: раз в год, в этот день.",
          en: "Let us make a rule for birthdays too. The first question: what should the customer earn points for? We choose the birthday: once a year, on the day.",
        },
        do: async (p, l, h) => {
          await h.click(T("catalog-new"))
          await waitFor(p, T("rule-form"))
          await h.holdUntil(0.55)
          await h.click(T("why-birthday"))
        },
      },
      {
        voice: {
          az: "İkinci sual: neçə xal? Hər dəfə eyni, altmış xal yazırıq: bu, düz bir pulsuz qəhvəyə çatır. Yanda hər səviyyənin neçə xal alacağı dərhal görünür.",
          ru: "Второй вопрос: сколько баллов? Каждый раз одинаково, пишем шестьдесят: ровно на один бесплатный кофе. Рядом сразу видно, сколько получит каждый уровень.",
          en: "The second question: how many points? The same every time, sixty: just enough for one free coffee. Beside it you see at once what each tier gets.",
        },
        do: async (p, l, h) => {
          await h.click(T("step-next"))
          await waitFor(p, T("rule-points"))
          await h.fill(T("rule-points"), "60")
          await h.holdUntil(0.7)
          await h.hover(T("preview-points"))
        },
      },
      {
        voice: {
          az: "Son addım: adı yoxlayırıq, qayda həmişə işləsin. Yaradırıq, və qayda dərhal işə düşür.",
          ru: "Последний шаг: проверяем название, пусть правило работает всегда. Создаём — и оно сразу начинает действовать.",
          en: "The last step: we check the name and let the rule work always. We create it, and it starts at once.",
        },
        do: async (p, l, h) => {
          await h.click(T("step-next"))
          await waitFor(p, T("rule-name"))
          await h.hover(T("rule-name"))
          await h.holdUntil(0.7)
          await h.click(T("form-save"))
          await waitFor(p, ["[data-testid='catalog-row']:nth-child(3)"])
        },
      },
      {
        voice: {
          az: "Hər qaydanı istənilən vaxt söndürə və ya dəyişə bilərsiniz. Müştərinin əvvəl aldığı xallar özündə qalır.",
          ru: "Любое правило можно в любой момент выключить или изменить. Баллы, которые клиент уже получил, остаются у него.",
          en: "Any rule can be turned off or changed at any time. The points a customer already has stay with them.",
        },
        do: async (p, l, h) => {
          await h.hover("[data-testid='catalog-row']:nth-child(1) [data-testid='row-active']")
          await h.holdUntil(0.45)
          await h.moveTo("[data-testid='catalog-row']:nth-child(1) [data-testid='row-edit']")
        },
      },
    ],
  },

  "loyalty-promo-codes": {
    route: "/loyalty/promo-codes",
    title: { az: "Promo kodlar", ru: "Промокоды", en: "Promo Codes" },
    posterAfterScene: 2,
    scenes: [
      {
        ready: T("catalog-row"),
        voice: {
          az: "Promo kod müştərinin kassada dediyi bir sözdür, endirim isə özü hesablanır. Siyahıda hər kodun şərti və müddəti görünür.",
          ru: "Промокод — это слово, которое клиент называет на кассе, а скидка считается сама. В списке видны условия и срок каждого кода.",
          en: "A promo code is a word the customer says at the till, and the discount is counted by itself. The list shows the terms and the dates of each code.",
        },
        do: async (p, l, h) => {
          await h.hover("[data-testid='catalog-row']:nth-child(1)")
          await h.holdUntil(0.65)
          await h.moveTo("[data-testid='catalog-row']:nth-child(2)")
        },
      },
      {
        voice: {
          az: "Yeni kod yaradaq. Hazır nümunələrdən ilk alışa on beş faizi seçirik. Yandakı kupon kassanın necə hesablayacağını göstərir.",
          ru: "Создадим новый код. Из готовых примеров берём пятнадцать процентов на первую покупку. Купон рядом показывает, как посчитает касса.",
          en: "Let us make a new code. From the ready examples we take fifteen percent off the first purchase. The coupon beside it shows how the till will count.",
        },
        do: async (p, l, h) => {
          await h.click(T("catalog-new"))
          await waitFor(p, T("idea-welcome"))
          await h.holdUntil(0.35)
          await h.click(T("idea-welcome"))
          await h.holdUntil(0.7)
          await h.hover(T("sample-result"))
        },
      },
      {
        voice: {
          az: "Müddəti seçirik: bir ay. Son gün də sayılır, vaxtı bitən kodu isə kassa qəbul etmir.",
          ru: "Выбираем срок: месяц. Последний день тоже считается, а просроченный код касса не примет.",
          en: "We choose how long it lasts: a month. The last day counts too, and the till will not take a code that has run out.",
        },
        do: async (p, l, h) => {
          await h.click(T("step-next"))
          await waitFor(p, T("days-month"))
          await h.holdUntil(0.3)
          await h.click(T("days-month"))
        },
      },
      {
        voice: {
          az: "Şərtlər: bir müştəri bu kodu yalnız bir dəfə işlətsin. Yaradırıq.",
          ru: "Условия: один клиент может использовать этот код только один раз. Создаём.",
          en: "The terms: one customer may use this code only once. We create it.",
        },
        do: async (p, l, h) => {
          await h.click(T("step-next"))
          await waitFor(p, T("form-save"))
          await h.click("[data-testid='promo-per-customer-none'] + button")
          await h.holdUntil(0.75)
          await h.click(T("form-save"))
          await waitFor(p, ["[data-testid='catalog-row']:nth-child(3)"])
        },
      },
      {
        route: "/loyalty/pos",
        ready: ["#till-find"],
        voice: {
          az: "Kassada yoxlayaq. Müştəri kodu deyir, kassir yazır: endirim dərhal çıxılır.",
          ru: "Проверим на кассе. Клиент называет код, кассир вводит: скидка сразу вычитается.",
          en: "Let us try it at the till. The customer says the code, the cashier types it, and the discount comes off at once.",
        },
        do: async (p, l, h) => {
          await scan(p)
          await waitFor(p, T("till-member"))
          await h.fill("#till-amount", "24")
          await h.fill("#till-promo", l === "az" ? "SALAM15" : "HELLO15") // the ready example is named in the language of the screen
          await h.click("#till-promo + button")
          await waitFor(p, T("till-promo-ok"))
          await h.hover(T("till-promo-ok"))
        },
      },
    ],
  },
}
