/**
 * «Kadr uçotu → Vakansiyalar» (owner 2026-12-28: «Снимай урок»): from «we need somebody» to «taken on», for an HR person who
 * opens the page for the first time.
 *
 * Recorded on the invented company of scripts/help-video/personnel-film-seed.mjs: it has been looking for a storeman for nine
 * days, with somebody at every step of the board. Seed again before every language: a take opens a vacancy, writes a candidate
 * in, moves another, takes a third on and closes the search.
 *
 * The candidates' own page is shut until a lawyer has answered about the consent (HIRING_PAGE_OPEN in src/lib/mtm/hiring-link.ts):
 * the voice promises no link. When it is opened, the film gets a scene about sharing the vacancy.
 */
import { press, show, tid, top, type, v, waitFor } from "./personnel-kit.mjs";

const BASE = "/mtm/attendance/hiring";
const NEXT = tid("hiring-form-next");
const POSITION = `${tid("hiring-position")}:has-text('Marketinq mütəxəssisi')`;
const CARD = (name) => `${tid("hiring-card")}:has-text('${name}')`;
const COLUMN = (stage) => tid(`hiring-column-${stage}`);
const CLOSED = `${tid("hiring-closed")} button[aria-expanded]`;
const pause = (p, ms) => p.waitForTimeout(ms);

/** A card carried by the mouse and let go over another column. During a drag the page hears «dragover», so the drawn cursor is led by hand. */
const carry = async (p, h, from, to) => {
  await h.hover([from]);
  const card = await p.locator(from).first().boundingBox().catch(() => null), place = await p.locator(to).first().boundingBox().catch(() => null);
  if (!card || !place) return console.log(`    ! nothing to carry: ${from} → ${to}`);
  const [x0, y0] = [card.x + card.width / 2, card.y + card.height / 2], [x1, y1] = [place.x + place.width / 2, place.y + Math.min(place.height - 30, 190)];
  await p.mouse.move(x0, y0); await p.mouse.down();
  for (let i = 1; i <= 24; i += 1) {
    const [x, y] = [x0 + ((x1 - x0) * i) / 24, y0 + ((y1 - y0) * i) / 24];
    await p.mouse.move(x, y);
    await p.evaluate(([a, b]) => { const cursor = document.getElementById("ld-pilot-cursor"); if (cursor) cursor.style.transform = `translate(${a}px, ${b}px)`; }, [x, y]).catch(() => {});
    await pause(p, 28);
  }
  await p.mouse.up(); await pause(p, 500);
};

export default {
  "personnel-hiring": {
    route: BASE, title: v("Vakansiyalar", "Вакансии", "Vacancies"),
    scenes: [
      { voice: v(
        "Yeni işçi axtarırsınız. Kim müraciət edib, kimə zəng etmək lazımdır, müsahibə nə vaxtdır? «Vakansiyalar» açılan kimi bu gün kimin gözlədiyini göstərir.",
        "Вы ищете нового сотрудника. Кто откликнулся, кому позвонить, когда встреча? «Вакансии» сразу показывают, кто ждёт вас сегодня.",
        "You are looking for a new employee. Who has applied, whom to call, when is the interview? «Vacancies» shows at once who is waiting for you today."),
        ready: [tid("hiring-today")], do: async (p, l, h) => { await waitFor(p, tid("hiring-waiting-call")); await h.holdUntil(0.22); await h.hover([tid("hiring-waiting-call")]); await h.holdUntil(0.42); await h.hover([tid("hiring-waiting-meeting")]); await h.holdUntil(0.66); await show(p, h, tid("hiring-vacancy")); } },
      { voice: v(
        "«Yeni vakansiya» basırıq. Proqram beş qısa sual verir. Birincisi: kimi axtarırsınız? Vəzifələr ştat cədvəlindən gəlir, yanında boş yer olub-olmadığı yazılır. İkincisi: neçə nəfər?",
        "Нажимаем «Новая вакансия». Программа задаёт пять коротких вопросов. Первый: кого ищете? Должности берутся из штатного расписания, рядом написано, есть ли свободное место. Второй: сколько человек?",
        "We press «New vacancy». The program asks five short questions. The first: whom are you looking for? The positions come from the staff list, and beside each it says whether a place is free. The second: how many people?"),
        do: async (p, l, h) => { await press(p, h, tid("hiring-new")); await waitFor(p, tid("hiring-position")); await h.holdUntil(0.42); await show(p, h, POSITION); await h.holdUntil(0.68); await press(p, h, POSITION); await h.holdUntil(0.8); await press(p, h, NEXT); await waitFor(p, tid("hiring-count-1")); await press(p, h, tid("hiring-count-1")); } },
      { voice: v(
        "Maaşı göstərin və ya «razılaşma ilə» yazın. Şərtlərin çoxu hazır düymələrdir, öz şərtinizi də əlavə edə bilərsiniz. Yanda isə elanın necə görünəcəyi dərhal görünür.",
        "Зарплату можно показать или написать «по договорённости». Большинство условий стоят готовыми кнопками, можно добавить и своё. А рядом сразу видно, как будет выглядеть объявление.",
        "You can show the pay or write «by agreement». Most conditions are ready buttons, and you can add your own. Beside them you see at once how the advertisement will look."),
        do: async (p, l, h) => { await press(p, h, NEXT); await waitFor(p, tid("hiring-pay-show")); await press(p, h, tid("hiring-pay-show")); await type(p, h, tid("hiring-pay-from"), "1000"); await type(p, h, tid("hiring-pay-to"), "1300"); await h.holdUntil(0.34); await press(p, h, NEXT); await waitFor(p, tid("hiring-want-experience")); await press(p, h, tid("hiring-want-experience")); await press(p, h, tid("hiring-want-russian")); await h.holdUntil(0.72); await show(p, h, tid("hiring-preview")); } },
      { voice: v(
        "Son sual: namizədlərlə kim danışacaq? Kamranı seçirik. Rəhbər yalnız öz vakansiyasını görür, işə qəbul isə kadrlar şöbəsində qalır. «Vakansiyanı aç» basırıq.",
        "Последний вопрос: кто будет говорить с кандидатами? Выбираем Кямрана. Руководитель видит только свою вакансию, а приём на работу остаётся за отделом кадров. Нажимаем «Открыть вакансию».",
        "The last question: who will talk to the candidates? We choose Kamran. A manager sees only their own vacancy, and taking people on stays with HR. We press «Open the vacancy»."),
        do: async (p, l, h) => { await press(p, h, NEXT); await waitFor(p, tid("hiring-lead")); await h.holdUntil(0.3); await press(p, h, `${tid("hiring-lead")}:has-text('Kamran')`); await h.holdUntil(0.84); await press(p, h, NEXT); await waitFor(p, tid("hiring-board-title"), 20000); } },
      { voice: v(
        "Orxan tanışını tövsiyə edib. «Namizəd əlavə et» basırıq: ad, telefon, haradan gəldiyi və kimin tövsiyə etdiyi. Eyni nömrəni proqram ikinci dəfə yazmır. CV varsa, onu da bura qoyun: PDF, şəkil və ya Word faylı.",
        "Орхан порекомендовал знакомую. Нажимаем «Добавить кандидата»: имя, телефон, откуда пришла и кто порекомендовал. Один и тот же номер программа второй раз не запишет. Есть резюме — приложите его здесь же: PDF, фото или файл Word.",
        "Orkhan has recommended somebody he knows. We press «Add a candidate»: the name, the phone, where they came from and who recommended them. The program will not write the same number in twice. If there is a resume, put it here too: a PDF, a photo or a Word file."),
        do: async (p, l, h) => { await press(p, h, tid("hiring-add")); await waitFor(p, tid("candidate-name")); await type(p, h, tid("candidate-name"), "Leyla Əliyeva"); await type(p, h, tid("candidate-phone"), "500000271"); await press(p, h, tid("candidate-source-team")); await waitFor(p, tid("candidate-referred")); const orxan = await p.locator(`${tid("candidate-referred")} option`, { hasText: "Orxan" }).first().getAttribute("value").catch(() => null); if (orxan) await p.locator(tid("candidate-referred")).selectOption(orxan); else console.log("    ! nobody to recommend"); await h.holdUntil(0.62); await show(p, h, tid("candidate-file")); } },
      { voice: v(
        "Kart özü soruşur: indi nə edək? Danışdınızsa, «Müsahibəyə çağırıram» basın və vaxtı seçin. Dəvət mətni hazırdır, onu WhatsApp-da özünüz göndərirsiniz. Müsahibəyə bir saat qalmış Kamrana xatırlatma gələcək.",
        "Карточка сама спрашивает: что делаем сейчас? Поговорили — нажмите «Зову на встречу» и выберите время. Приглашение уже написано, в WhatsApp вы отправляете его сами. За час до встречи Кямрану придёт напоминание.",
        "The card itself asks: what do we do now? If you have talked, press «I invite them to meet» and choose the time. The invitation is already written, and you send it in WhatsApp yourself. An hour before the interview Kamran will get a reminder."),
        do: async (p, l, h) => { await press(p, h, tid("candidate-save")); await waitFor(p, tid("hiring-question"), 20000); await h.hover([tid("hiring-question")]); await h.holdUntil(0.28); await press(p, h, tid("hiring-invite")); await waitFor(p, tid("hiring-slot")); await h.holdUntil(0.4); await press(p, h, tid("hiring-slot")); await waitFor(p, tid("hiring-invitation-text"), 20000); await h.holdUntil(0.52); await show(p, h, tid("hiring-invitation-text")); await h.holdUntil(0.66); await show(p, h, tid("hiring-invitation")); } },
      { voice: v(
        "Anbardar vakansiyasında namizədlər çoxdur. Lövhədə beş sütun var: yeni, zəng, müsahibə, təklif və işə qəbul. Kartı növbəti sütuna siçanla çəkirik. Uyğun gəlməyənlər aşağıda qalır.",
        "В вакансии кладовщика кандидатов много. На доске пять столбцов: новые, звонок, встреча, предложение и приняты. Карточку перетаскиваем мышкой в следующий столбец. Кто не подошёл, остаётся внизу.",
        "The warehouse keeper's vacancy has many candidates. The board has five columns: new, call, interview, offer and taken on. We carry a card to the next column with the mouse. Those who did not fit stay below."),
        route: `${BASE}?`, ready: [tid("hiring-vacancy")],
        do: async (p, l, h) => { await press(p, h, `${tid("hiring-vacancy")}:has-text('Anbardar')`); await waitFor(p, tid("hiring-board"), 20000); await h.holdUntil(0.3); for (const [at, stage] of [[0.38, "new"], [0.42, "call"], [0.47, "meet"], [0.53, "offer"], [0.58, "hired"]]) { await h.hover([`${COLUMN(stage)} h2, ${COLUMN(stage)}`]); await h.holdUntil(at); } await carry(p, h, CARD("Samir"), COLUMN("call")); await h.holdUntil(0.86); await show(p, h, tid("hiring-gone")); } },
      { voice: v(
        "Emillə müsahibə keçib. Ulduz və qısa qeyd qoyuruq: bir həftədən sonra təfərrüatlar yadda qalmır. CV-si də buradadır. Bəyəndik, «İş təklif edirik». Uyğun olmasaydı, nəzakətli cavab da hazırdır.",
        "Встреча с Эмилем прошла. Ставим звёзды и короткую заметку: через неделю подробности забудутся. Его резюме тоже здесь. Понравился — «Предлагаем работу». Если бы не подошёл, вежливый ответ тоже готов.",
        "The interview with Emil is over. We give stars and a short note: in a week the details are forgotten. His resume is here too. We liked him, so «We offer the job». If he did not fit, a polite answer is ready as well."),
        do: async (p, l, h) => { await top(p); await press(p, h, CARD("Emil")); await waitFor(p, tid("hiring-opinion"), 20000); await h.holdUntil(0.18); await press(p, h, tid("hiring-star-4")); await type(p, h, tid("hiring-note"), v("Forklift sürür, sabahdan başlaya bilər", "Водит погрузчик, готов выйти завтра", "Drives a forklift, can start tomorrow")[l]); await h.holdUntil(0.5); await show(p, h, tid("hiring-resume")); await h.holdUntil(0.66); await press(p, h, tid("hiring-offer")); await waitFor(p, tid("hiring-take-on"), 20000); await h.hover([tid("hiring-question")]); } },
      { voice: v(
        "Emil razıdır. Bir düymə, və əməkdaş kartı hazırdır: ad, telefon, vəzifə, şöbə və ilk iş günü artıq yazılıb. «İşə qəbul et» basırıq. Növbəti addımlar da buradadır: əmək müqaviləsi, əmr və Time tətbiqinə dəvət.",
        "Эмиль согласен. Одна кнопка — и карточка сотрудника готова: имя, телефон, должность, отдел и первый рабочий день уже записаны. Нажимаем «Принять на работу». Следующие шаги тоже здесь: трудовой договор, приказ и приглашение в приложение Time.",
        "Emil agrees. One button, and the employee's card is ready: the name, the phone, the position, the department and the first day are already written. We press «Take them on». The next steps are here too: the labour contract, the order and the invitation to the Time app."),
        do: async (p, l, h) => { await press(p, h, tid("hiring-take-on")); await waitFor(p, tid("hire-yes"), 20000); await h.holdUntil(0.2); await show(p, h, tid("hire-fact")); await h.holdUntil(0.44); await press(p, h, tid("hire-yes")); await waitFor(p, tid("hired-contract"), 30000); await h.holdUntil(0.72); await h.hover([tid("hired-contract")]); await h.holdUntil(0.84); await h.hover([tid("hired-order")]); await h.holdUntil(0.92); await h.hover([tid("hired-time")]); } },
      { voice: v(
        "Hamı tapılıb, vakansiyanı bağlayırıq. Altı aydan sonra namizədlərin məlumatları və CV-ləri özü silinir. Fikrinizi dəyişsəniz, vakansiyanı yenidən aça bilərsiniz. Bu bölmə lazım deyilsə, onu «Parametrlər»də söndürə bilərsiniz.",
        "Все найдены, закрываем вакансию. Через шесть месяцев данные кандидатов и резюме сотрутся сами. Передумаете — вакансию можно открыть снова. А если раздел вам не нужен, его можно выключить в «Настройках».",
        "Everybody has been found, so we close the vacancy. In six months the candidates' data and resumes erase themselves. If you change your mind, the vacancy can be opened again. And if you do not need this section, you can switch it off in «Settings»."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await press(p, h, tid("hired-close-yes")); await waitFor(p, tid("hiring-closed"), 20000); await press(p, h, CLOSED); await waitFor(p, tid("hiring-closed-open")); await press(p, h, tid("hiring-closed-open")); await waitFor(p, tid("hiring-erase-on"), 20000); await show(p, h, tid("hiring-erase-on")); await h.holdUntil(0.5); await show(p, h, tid("hiring-reopen")); await h.holdUntil(0.72); await show(p, h, tid("attendance-section-tab-personnelSettings")); } },
    ],
  },
};
