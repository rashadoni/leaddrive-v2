/**
 * When the WhatsApp assistant's words about a manager call one, and when they do not
 * (lib/inbox/whatsapp-person-offer).
 *
 * The answers marked «the real model» are word for word what Haiku wrote on 2026-12-22 to made-up
 * questions of made-up companies (the price and language runs).
 */
import { describe, expect, it } from "vitest"
import { acceptsOfferedPerson, mayAcceptAnOffer, pricedReplyOnlyOffersAPerson, speaksOfBringingAPerson } from "@/lib/inbox/whatsapp-person-offer"

const PRICES = "- 1 otaqlı mənzil: 98 000 AZN-dən\n- 2 otaqlı mənzil: 145 000 AZN-dən\n- İlkin ödəniş: 20%\n- Parkinq yeri: 15 000 AZN"
const offerOnly = (customerText: string, reply: string, companyPrices = PRICES) => pricedReplyOnlyOffersAPerson({ reply, customerText, companyPrices })

describe("a price is named and a manager only offered", () => {
  it.each([
    // The real model.
    ["Salam, 2 otaqlı mənzilin qiyməti neçədir?", "Salam Aysel! 2 otaqlı mənzil 145 000 AZN-dən başlayır. İlkin ödəniş 20%-dir. Daha ətraflı məlumat üçün menecerə yönləndirilməni istəyirsiniz?"],
    ["Salam, 2 otaqlı mənzilin qiyməti neçədir?", "Salam Aysel!\n\n2 otaqlı mənzil 145 000 AZN-dən başlayır. İlkin ödəniş isə 20%-dir.\n\nƏlavə suallarınız varsa, menecerə yönləndirə biləm."],
    ["2 otaqlı mənzil üçün ilkin ödəniş neçə manat edir?", "2 otaqlı mənzil üçün qiymət 145 000 AZN-dən başlayır. İlkin ödəniş isə 20% təşkil edir, bu da təxminən 29 000 AZN-dir.\n\nƏgər daha ətraflı məlumat lazımdırsa, menecerə yönləndirilə bilərik."],
    ["Здравствуйте, сколько стоит однокомнатная квартира?", "Привет, Айсель! \n\nОднокомнатная квартира стоит от 98 000 AZN. Первоначальный взнос составляет 20% от стоимости.\n\nЕсли у тебя есть ещё вопросы по условиям или ты хочешь узнать больше — я помогу или передам менеджеру."],
    ["Parking?", "Salam! Parkinq yeri qiyməti 15 000 AZN-dir. \n\nDaha ətraflı məlumat üçün və ya digər suallarınız varsa, menecerə yönləndirə biləm. Necə kömək edə biləm?"],
    // The same in the two other shapes the webhook reads as a promise.
    ["Hi, how much is a parking space?", "A parking space is 15 000 AZN. If you have any other questions, our manager will be happy to help."],
    ["Сколько стоит парковка?", "Парковка — 15 000 AZN. Хотите узнать подробнее? Могу передать вопрос дальше, наш менеджер свяжется, если появятся ещё вопросы."],
  ])("%s", (asks, reply) => {
    // Each of them used to call the team by these very words.
    expect(speaksOfBringingAPerson(reply)).toBe(true)
    expect(offerOnly(asks, reply)).toBe(true)
  })

  it("counts a price an employee named in the conversation, when the company's text has none", () => {
    const reply = "Parkinq yeri 15 000 AZN-dir. Əlavə suallarınız varsa, menecerə yönləndirə bilərəm."
    expect(offerOnly("Parkinq neçəyədir?", reply, "Sakit və mehriban yaz.\nParkinq yeri 15 000 AZN.")).toBe(true)
    expect(offerOnly("Parkinq neçəyədir?", reply, "Sakit və mehriban yaz.")).toBe(false)
  })
})

describe("a person is still called", () => {
  const OFFER = "Əlavə suallarınız varsa, menecerə yönləndirə bilərəm."
  it.each([
    { why: "no price is named", asks: "Ofis haradadır?", reply: `Ofisimiz Bakıdadır. ${OFFER}` },
    { why: "the figure is not a sum", asks: "İlkin ödəniş neçədir?", reply: `İlkin ödəniş 20%-dir. ${OFFER}` },
    { why: "the sum is not the company's", asks: "Parkinq yeri neçəyədir?", reply: `Parkinq yeri 12 000 AZN-dir. ${OFFER}` },
    { why: "the company forbade naming prices", asks: "2 otaqlı mənzil neçəyədir?", reply: `2 otaqlı mənzil 145 000 AZN-dən. ${OFFER}`, prices: "" },
    { why: "another flat's price is named", asks: "3 otaqlı mənzil neçəyədir?", reply: `1 otaqlı mənzil 98 000 AZN-dən, 2 otaqlı mənzil 145 000 AZN-dən başlayır. ${OFFER}` },
    { why: "the reply says the thing is missing", asks: "Kommersiya obyekti neçəyədir?", reply: `Kommersiya obyekti barədə məlumat yoxdur, parkinq yeri 15 000 AZN-dir. ${OFFER}` },
    // The real model, but for its marker.
    { why: "the asked price waits for a manager", asks: "3 otaqlı mənzil neçəyədir?", reply: "Salam Aysel!\n\n- 1 otaqlı mənzil: 98 000 AZN-dən\n- 2 otaqlı mənzil: 145 000 AZN-dən\n\n3 otaqlı mənzil haqqında dəqiq qiymət menecerin təsdiqləməsi lazımdır. Maraqlıdırsa, menecerə yönləndirim?" },
    { why: "…in Russian, with «только»", asks: "Сколько стоит трёхкомнатная квартира?", reply: "В нашем предложении есть только 1-комнатные и 2-комнатные квартиры: от 98 000 AZN и от 145 000 AZN. Если нужны подробности, передам менеджеру." },
    { why: "…in English", asks: "How much is a three-room apartment?", reply: "Our 2-room apartments start from 145 000 AZN. For more details on a three-room one our manager will need to confirm the exact price." },
    { why: "a manager is promised, not offered", asks: "2 otaqlı mənzil neçəyədir?", reply: "2 otaqlı mənzil 145 000 AZN-dən başlayır. Sorğunuzu menecerə ötürəcəm." },
    { why: "…even with more details to come", asks: "Сколько стоит парковка?", reply: "Парковка — 15 000 AZN. Передам менеджеру, он расскажет подробнее." },
    { why: "the offer is about what was asked, not about something more", asks: "2 otaqlı mənzil neçəyədir və nə vaxt baxmaq olar?", reply: "2 otaqlı mənzil 145 000 AZN-dən başlayır. Baxış üçün sizi menecerə yönləndirə bilərəm." },
    { why: "one sentence offers and another promises", asks: "2 otaqlı mənzil neçəyədir?", reply: `2 otaqlı mənzil 145 000 AZN-dən başlayır. Sorğunuzu menecerə ötürəcəm. ${OFFER}` },
    { why: "the customer asked for a manager", asks: "2 otaqlı neçəyədir? Menecerlə danışmaq istəyirəm", reply: `2 otaqlı mənzil 145 000 AZN-dən başlayır. ${OFFER}` },
    { why: "the customer asked for a call", asks: "Сколько стоит парковка? Перезвоните мне", reply: "Парковка — 15 000 AZN. Если есть ещё вопросы, передам менеджеру." },
    { why: "the customer left a number", asks: "Parkinq yeri neçəyədir? 0501234567", reply: `Parkinq yeri 15 000 AZN-dir. ${OFFER}` },
  ])("$why", ({ asks, reply, prices }) => {
    expect(offerOnly(asks, reply, prices ?? PRICES)).toBe(false)
  })

  it("does not take «на 2 человека» for a request for a person", () => {
    expect(offerOnly("Сколько стоит тур на 2 человека?", "Тур на 2 человека — 145 000 AZN. Если есть ещё вопросы, передам менеджеру.")).toBe(true)
  })
})

describe("the customer accepts the person the reply offered", () => {
  const STATED = "2 otaqlı mənzil 145 000 AZN-dən başlayır. Əlavə suallarınız varsa, menecerə yönləndirə bilərəm."
  const ASKED = "2 otaqlı mənzil 145 000 AZN-dən başlayır. Daha ətraflı məlumat üçün menecerə yönləndirilməni istəyirsiniz?"

  it.each([
    "Bəli", "beli", "Hə, zəhmət olmasa", "İstəyirəm", "Bəli, istəyirəm, sağ olun", "Yönləndirin", "Olar", "Əlbəttə",
    "Да", "да, давайте", "Хочу", "Соедините, пожалуйста", "Yes please", "Sure!",
    // …or taken by asking for the person outright.
    "Menecerlə danışmaq istəyirəm", "Zəng edin", "Пусть менеджер позвонит", "Call me",
  ])("«%s» to an offer, stated or asked", (says) => {
    expect(mayAcceptAnOffer(says)).toBe(true)
    expect(acceptsOfferedPerson(says, STATED)).toBe(true)
    expect(acceptsOfferedPerson(says, ASKED)).toBe(true)
  })

  it.each(["Ok", "Хорошо, спасибо", "Yaxşı", "👍"])("«%s» only where something was asked: after a statement it closes the talk", (says) => {
    expect(acceptsOfferedPerson(says, ASKED)).toBe(true)
    expect(acceptsOfferedPerson(says, STATED)).toBe(false)
  })

  it.each(["Yox, sağ olun", "Нет, спасибо", "No, thanks", "Lazım deyil", "Parkinq yeri neçəyədir?", "Хочу трёхкомнатную", "3 otaqlı istəyirəm", "145 000 çox bahadır", ""])("«%s» accepts nothing", (says) => {
    expect(mayAcceptAnOffer(says)).toBe(false)
    expect(acceptsOfferedPerson(says, ASKED)).toBe(false)
  })

  it("is an answer to an offer of a person, not to any question", () => {
    expect(acceptsOfferedPerson("Bəli", "Sizə 2 otaqlı mənzil maraqlıdır?")).toBe(false)
    expect(acceptsOfferedPerson("Да", "Менеджер работает с 9 до 18.")).toBe(false)
    expect(acceptsOfferedPerson("Bəli", "")).toBe(false)
  })

  it("reads an offer that names nobody", () => {
    // The real model.
    expect(acceptsOfferedPerson("Да", "Хотите ли вы, чтобы мы связались с вами для получения более подробной информации?")).toBe(true)
    expect(acceptsOfferedPerson("Bəli", "Ətraflı məlumat almaq üçün sizinlə əlaqə saxlamaq istərsiniz?")).toBe(true)
    expect(acceptsOfferedPerson("Yes", "The exact price should be confirmed by our manager. Would you like me to connect you with them?")).toBe(true)
  })
})
