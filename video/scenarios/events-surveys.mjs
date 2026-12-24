/**
 * «Tədbirlər» and «Sorğular» (owner 2026-12-24): six films, three for each section — the first ones these screens
 * have. Recorded on a stand with a made-up training centre (scripts/help-video/events-surveys-film-seed.ts, letters
 * kept on this computer by events-surveys-film-net.cjs, loaded into the stand).
 *
 * Everything pressed is really done by the application: the event, the invitations, the guest's registration, the
 * survey's letters, the client's answer. Seed again before every take: a guest signs up once, and a survey asks the
 * same person once in 90 days. FILM_DIR must be the stand's.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const words = Object.fromEntries(["az", "ru", "en"].map((l) => [l, JSON.parse(readFileSync(join(root, `messages/${l}.json`), "utf8"))]));
/** The words of the screen, as they stand in this language: a button is found by what is written on it. */
export const say = (l, key) => key.split(".").reduce((at, part) => at?.[part], words[l]) ?? key;
export const quoted = (text) => JSON.stringify(String(text).replace(/\s*\{[^}]*\}\s*/g, "").trim());
export const button = (l, key, inside = "main") => `${inside} button:has-text(${quoted(say(l, key))})`;
export const v = (az, ru, en) => ({ az, ru, en });

const missing = (selector) => console.log(`    ! not on the screen: ${selector}`);
export const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
export const waitFor = (p, selector, ms = 12_000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => missing(selector));
const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }), null, { timeout: 4000 }).catch(() => {});
// h.click falls back to the middle of <main> when nothing matches: here that would press a random button.
export const press = async (p, h, selector) => { await centre(p, selector); await h.sleep(350); if (await visible(p, selector)) await h.click([selector]); else missing(selector); };
/** A part of a long page brought right under the header: what stands above it is out of the frame. */
export const lift = async (p, h, selector) => {
  await p.locator(selector).first().evaluate((el) => { el.style.scrollMarginTop = "24px"; el.scrollIntoView({ block: "start", behavior: "smooth" }); }, null, { timeout: 4000 }).catch(() => missing(selector));
  await h.sleep(700);
};
export const show = async (p, h, selector) => { await centre(p, selector); await h.sleep(350); if (await visible(p, selector)) await h.moveTo([selector]); else missing(selector); };
/** A native list opens outside the page and is never in the frame: the cursor comes to it and the choice changes. */
const choose = async (p, h, selector, value) => { await show(p, h, selector); await p.locator(selector).first().selectOption(value, { timeout: 4000 }).catch(() => missing(`${selector} = ${JSON.stringify(value)}`)); };
export const write = async (p, h, selector, text, until) => { if (await visible(p, selector)) await h.typeIn([selector], text, until); else missing(selector); };

/** An ordinary link reloads the page, with an empty frame and the menu open. The press is shown, the next scene opens its address. */
let opened = "";
const pressLink = async (p, h, selector) => {
  opened = await p.locator(selector).first().evaluate((el) => {
    const link = el.closest("a"); link.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); }, { capture: true });
    return new URL(link.href).pathname;
  }, null, { timeout: 4000 }).catch(() => { missing(selector); return ""; });
  if (opened) await h.click([selector]);
};

const DIALOG = "[role='dialog']";
const TAB = (l, key) => `main [role='tab']:has-text(${quoted(say(l, key))}), main button:has-text(${quoted(say(l, key))})`;
const ROW = (name) => `main tr:has-text(${JSON.stringify(name)})`;
export const film = () => JSON.parse(readFileSync(join(process.env.FILM_DIR ?? "", "film.json"), "utf8"));

/** The day the film's own event is held on, as the field of the browser wants it. */
const inTwelveDays = (hour) => { const day = new Date(Date.now() + 12 * 86_400_000 + 4 * 3_600_000); return `${day.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00`; };
const NEW_EVENT = v("Açıq qapı günü", "День открытых дверей", "Open day");
const PLACE = v("Bakı, Nizami küçəsi 100", "Баку, ул. Низами 100", "100 Nizami Street, Baku");
const NEW_SURVEY = v("Seminardan sonra", "После семинара", "After the seminar");
const COMPANY = v("Nümunə Akademiya", "Академия «Пример»", "Example Academy");

// ── the guest's and the client's telephone ─────────────────────────────────────────────────────────────────────
const PHONE = "iframe#phone >> internal:control=enter-frame >> ";
const phoneCase = (l, src, bar) => `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><title>phone</title><style>
  html,body{margin:0;height:100%;background:#e9e4db;font-family:-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif}
  .case{position:absolute;left:50%;top:14px;width:372px;height:684px;transform:translateX(-50%);background:#1b1713;border-radius:44px;padding:10px;box-sizing:border-box;box-shadow:0 24px 60px rgba(40,30,20,.28)}
  .glass{height:100%;border-radius:35px;overflow:hidden;background:#fff;display:flex;flex-direction:column}
  .bar{flex:none;padding:13px 20px 10px;border-bottom:1px solid #ece7df;background:#fbf9f6;color:#2b241d}
  .bar b{display:block;font-size:13px}.bar span{display:block;font-size:12px;color:#6b6157;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  iframe{flex:1;border:0;width:100%;background:#fff}
</style></head><body><div class="case"><div class="glass"><div class="bar"><b>${bar[0]}</b><span>${bar[1]}</span></div><iframe id="phone" src="${src}"></iframe></div></div>
<script>
  // the drawn cursor listens to this page; a move over the telephone's glass is told to it
  const frame = document.getElementById("phone");
  frame.addEventListener("load", () => { try {
    const inside = frame.contentWindow;
    inside.addEventListener("mousemove", (e) => { const r = frame.getBoundingClientRect(); window.dispatchEvent(new MouseEvent("mousemove", { clientX: e.clientX + r.left, clientY: e.clientY + r.top })); }, { passive: true });
    const style = inside.document.createElement("style"); style.textContent = "::-webkit-scrollbar{width:0;height:0} html{scroll-behavior:smooth}"; inside.document.head.appendChild(style);
  } catch {} });
</script></body></html>`;
/** The letter the application really made for this address, in the telephone; what its button opens stays in it. */
async function givePhone(p, l) {
  // The lead's card is shown too: its «first time in this section» window would stand over it.
  await p.evaluate((seen) => fetch("/api/v1/users/me/preferences", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ helpVideoSeen: seen }) }).then(() => {}), ["events", "events-registration", "surveys", "surveys-send", "leads", "contacts"]).catch(() => {});
  const letters = join(process.env.FILM_DIR ?? "", "letters");
  await p.route(/\/film-phone\?to=/, (route) => {
    const to = new URL(route.request().url()).searchParams.get("to");
    const subject = existsSync(join(letters, `${to}.subject`)) ? readFileSync(join(letters, `${to}.subject`), "utf8") : "";
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: phoneCase(l, `/film-letter?to=${encodeURIComponent(to)}`, [COMPANY[l], subject]) });
  });
  await p.route(/\/film-letter\?to=/, (route) => {
    const file = join(letters, `${new URL(route.request().url()).searchParams.get("to")}.html`);
    if (!existsSync(file)) { missing(`the letter ${file}`); return route.fulfill({ status: 404, body: "no letter" }); }
    const html = readFileSync(file, "utf8").replace(/target="_blank"/g, "");
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html.includes("<meta name=\"viewport\"") ? html : `<meta name="viewport" content="width=device-width">${html}` });
  });
  // The pages refuse to stand inside another one; the drawn telephone is the one place they do.
  await p.route(/\/(events\/[^/?]+\/register|s\/[^/?]+)(\?|$)/, async (route) => {
    if (route.request().resourceType() !== "document") return route.continue();
    const response = await route.fetch();
    const headers = Object.fromEntries(Object.entries(response.headers()).filter(([name]) => !["x-frame-options", "content-security-policy"].includes(name)));
    return route.fulfill({ response, headers });
  });
}

const R = (id) => `main [data-testid='${id}']`;

export default {
  // ── Tədbirlər 1: an event and its guests ─────────────────────────────────
  events: {
    route: "/events", title: v("Tədbir qurmaq və qonaq çağırmaq", "Создать мероприятие и позвать гостей", "Create an Event and Invite Guests"),
    scenes: [
      {
        ready: "main h3",
        voice: v(
          "«Tədbirlər» bölməsində seminarlar, vebinarlar və görüşlər bir yerdədir. Hər kartda tarix, yer və neçə nəfərin yazıldığı görünür.",
          "В разделе «Мероприятия» собраны семинары, вебинары и встречи. На каждой карточке видны дата, место и сколько человек записалось.",
          "The «Events» section keeps your seminars, webinars and meetups in one place. Each card shows the date, the place and how many people signed up."),
        do: async (p, l, h) => {
          await h.holdUntil(0.4);
          await h.moveTo(["main h3 >> nth=0"]);
          await h.holdUntil(0.7);
          await h.moveTo(["main h3 >> nth=1"]);
        },
      },
      {
        voice: v(
          "Yenisini yaradaq. «Yeni tədbir» basın, adını yazın və növünü seçin.",
          "Создадим новое. Нажмите «Новое мероприятие», напишите название и выберите вид.",
          "Let's create a new one. Press «New Event», write the name and choose the type."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "events.newEvent"));
          await waitFor(p, "#event-name");
          await write(p, h, "#event-name", NEW_EVENT[l], 0.72);
          await press(p, h, button(l, "events.typeMeetup", DIALOG));
        },
      },
      {
        voice: v(
          "İkinci addımda vaxtı, yeri və yerlərin sayını yazın. Yerlər bitəndə qeydiyyat özü bağlanır.",
          "На втором шаге укажите время, место и сколько мест. Когда места закончатся, запись закроется сама.",
          "On the second step, set the time, the place and the number of seats. When the seats run out, sign-up closes by itself."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "events.stepLocationTime", DIALOG));
          await h.moveTo(["#event-start"]);
          await p.locator("#event-start").fill(inTwelveDays(19)).catch(() => missing("#event-start"));
          await h.moveTo(["#event-end"]);
          await p.locator("#event-end").fill(inTwelveDays(21)).catch(() => missing("#event-end"));
          await write(p, h, `${DIALOG} input[placeholder=${quoted(say(l, "events.locationPlaceholder"))}]`, PLACE[l], 0.68);
          await write(p, h, `${DIALOG} input[type='number']`, "50", 0.8);
        },
      },
      {
        voice: v(
          "Üçüncü addımda büdcəni yazın və «Yarat» basın. Tədbir siyahıya düşür.",
          "На третьем шаге впишите бюджет и нажмите «Создать». Мероприятие появится в списке.",
          "On the third step, write the budget, so that you can compare it later, and press «Create». The new event appears in the list."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "events.stepBudgetTags", DIALOG));
          await write(p, h, `${DIALOG} input[type='number'] >> nth=0`, "800", 0.5);
          await press(p, h, button(l, "common.create", DIALOG));
          await waitFor(p, `main h3:has-text(${JSON.stringify(NEW_EVENT[l])})`);
          await h.moveTo([`main h3:has-text(${JSON.stringify(NEW_EVENT[l])})`]);
        },
      },
      {
        voice: v(
          "Tədbiri açın və «Qonaqlar» bölməsinə keçin.",
          "Откройте мероприятие и перейдите в раздел «Гости».",
          "Now open the event from the list and go to its last tab, «Guests»."),
        do: async (p, l, h) => {
          await press(p, h, `main h3:has-text(${JSON.stringify(NEW_EVENT[l])})`);
          await waitFor(p, TAB(l, "events.guests"));
          await press(p, h, TAB(l, "events.guests"));
        },
      },
      {
        voice: v(
          "«Qonaq əlavə et» basın. Adamları öz CRM kontaktlarınızdan seçirsiniz: adın əvvəlini yazmaq kifayətdir, e-poçtu CRM özü götürür.",
          "Нажмите «Добавить гостя». Людей выбираете из своих контактов: достаточно начать писать имя, адрес почты система возьмёт сама.",
          "Press «Add a guest». You pick people from your own contacts: start typing a name and choose the person from the list. You do not have to write the e-mail address: it is taken from the contact's card."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "events.addGuest"));
          for (const [typed, name] of [["Leyla", "Leyla Quliyeva"], ["Elçin", "Elçin Abbasov"]]) {
            const option = `[data-testid='contact-picker-option']:has-text(${JSON.stringify(name)})`;
            await h.click(["main .border-dashed input"]);
            await p.keyboard.insertText(typed);
            await waitFor(p, option, 5000);
            await h.click([option]);
            await waitFor(p, ROW(name), 5000);
          }
        },
      },
      {
        voice: v(
          "İndi «Dəvət göndər». Siyahıda olmayanların ünvanını da bura yaza bilərsiniz. Məktub şirkətinizin öz ünvanından gedir, tarixi və yeri CRM özü əlavə edir.",
          "Теперь «Отправить приглашения». Сюда можно вписать и адреса тех, кого нет в списке. Письмо уходит с адреса вашей компании, дату и место система добавит сама.",
          "Now «Send invitations». You can also write addresses of people who are not on the list. The letter leaves from your company's own address, and the date and the place are added for you."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "events.sendInvitations"));
          await waitFor(p, "#invite-addresses");
          await h.holdUntil(0.15);
          await write(p, h, "#invite-addresses", "nigar@poct.example, kamran@poct.example", 0.5);
          await h.holdUntil(0.6);
          await h.moveTo([`${DIALOG} p:has-text("salam@")`]);
          await h.holdUntil(0.8);
          await h.moveTo(["#invite-message"]);
        },
      },
      {
        voice: v(
          "Göndərin. CRM neçə məktubun getdiyini yazır. Məktublardan imtina edən müştəriyə dəvət getmir.",
          "Отправьте. Система напишет, сколько писем ушло. Клиенту, который отказался от писем, приглашение не уходит.",
          "Send them. You are told how many letters left. A client who refused e-mail gets no invitation."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "events.invite.send", DIALOG));
          await waitFor(p, `${DIALOG} [role='status']`);
          await h.moveTo([`${DIALOG} [role='status']`]);
          await h.holdUntil(0.78);
          await press(p, h, button(l, "common.close", DIALOG));
        },
      },
      {
        voice: v(
          "Dəvət olunan hələ yer tutmur: yer yalnız yazılan qonağındır. Qeydiyyat linkini kopyalayıb Instagram və WhatsApp-da da paylaşa bilərsiniz.",
          "Приглашённый ещё не занимает место: место только у того, кто записался. Ссылку для записи можно скопировать и отправить в Инстаграм и Вотсап.",
          "An invited person takes no seat yet: a seat belongs to whoever signs up. You can also copy the sign-up link and share it on Instagram and WhatsApp."),
        do: async (p, l, h) => {
          await show(p, h, ROW("Leyla Quliyeva"));
          await h.holdUntil(0.55);
          await press(p, h, button(l, "events.copyLink"));
        },
      },
    ],
  },

  // ── Tədbirlər 2: how a guest signs up ────────────────────────────────────
  "events-registration": {
    route: "/events/film-ev-seminar", title: v("Qonaq necə yazılır", "Как записывается гость", "How a Guest Signs Up"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: "main [role='tab'], main h1",
        voice: v(
          "Qonaqlar siyahısında hər kəsin dəvəti görünür. Məktub almayanın yanında «Dəvət et» yazılıb: basın və məktub gedir.",
          "В списке гостей видно, кому ушло приглашение. У кого письма ещё нет, рядом стоит «Пригласить»: нажмите, и оно уйдёт.",
          "The guest list shows who has got an invitation. Next to whoever has no letter yet stands «Invite»: press it, and the letter leaves."),
        do: async (p, l, h) => {
          await givePhone(p, l);
          await press(p, h, TAB(l, "events.guests"));
          await h.holdUntil(0.5);
          await press(p, h, `${ROW(film().guest.name)} button:has-text(${quoted(say(l, "events.sendInvite"))})`);
          await waitFor(p, "main [role='status']");
        },
      },
      {
        get route() { return `/film-phone?to=${encodeURIComponent(film().guest.email)}`; }, ready: "iframe#phone",
        voice: v(
          "Qonaq telefonunda belə məktub görür: nə vaxt, harada və bir düymə. Aşağıda məktublardan imtina linki də var.",
          "Гость видит в телефоне такое письмо: когда, где и одна кнопка. Внизу есть ссылка, чтобы отказаться от писем.",
          "This is the letter the guest sees on a phone: when, where and one button. At the bottom is a link to stop such letters."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await h.moveTo([`${PHONE}a[href*='/register']`]);
          await h.holdUntil(0.75);
          await h.moveTo([`${PHONE}a[href*='unsubscribe']`]);
        },
      },
      {
        voice: v(
          "Düymə qeydiyyat səhifəsini açır. Burada tədbir haqqında məlumat və neçə yerin qaldığı yazılıb.",
          "Кнопка открывает страницу записи. На ней рассказано о мероприятии и написано, сколько мест осталось.",
          "The button opens the sign-up page. It tells about the event and how many seats are left."),
        do: async (p, l, h) => {
          await press(p, h, `${PHONE}a[href*='/register']`);
          await waitFor(p, `${PHONE}form`);
          await h.moveTo([`${PHONE}h1`]);
        },
      },
      {
        voice: v(
          "Qonaq adını, e-poçtunu, telefonunu və şirkətini yazır.",
          "Гость пишет имя, почту, телефон и компанию.",
          "The guest writes a name, an e-mail, a phone number and a company."),
        do: async (p, l, h) => {
          const guest = film().guest;
          await centre(p, `${PHONE}form`);
          await write(p, h, `${PHONE}form input[type='text'] >> nth=0`, guest.name, 0.34);
          await write(p, h, `${PHONE}form input[type='email']`, guest.email, 0.56);
          await write(p, h, `${PHONE}form input[type='tel']`, "+994 50 555 12 12", 0.74);
          await write(p, h, `${PHONE}form input[type='text'] >> nth=1`, "Nur Tekstil", 0.92);
        },
      },
      {
        voice: v(
          "Göndərir və yeri saxlanılır. Təsdiq məktubu təqvim faylı ilə gəlir: qonaq onu açır, tədbir təqviminə düşür.",
          "Отправляет, и место за ним. Подтверждение приходит письмом с файлом календаря: гость открывает его, и мероприятие появляется в календаре.",
          "One press, and the seat is taken. The confirmation comes by e-mail with a calendar file: the guest opens it, and the event is in the calendar."),
        do: async (p, l, h) => {
          await press(p, h, `${PHONE}form button[type='submit']`);
          await waitFor(p, `${PHONE}h1:has-text(${quoted(say(l, "eventRegistration.confirmed"))})`);
          await h.holdUntil(0.45);
          await show(p, h, `${PHONE}p:has-text(${quoted(say(l, "eventRegistration.checkEmail"))})`);
        },
      },
      {
        route: "/events/film-ev-seminar?guests", ready: "main [role='tab'], main h1",
        voice: v(
          "Sizin siyahınızda o artıq təsdiqlənib, yazılanların sayı da artıb. CRM bu adamı tanımırdı, ona görə özü lid yaratdı.",
          "В вашем списке он уже подтверждён, и записавшихся стало больше. Система не знала этого человека и сама создала лид.",
          "On your list this guest is already confirmed, and the count has grown. The CRM did not know the person, so it made a lead by itself."),
        do: async (p, l, h) => {
          await press(p, h, TAB(l, "events.guests"));
          await show(p, h, ROW(film().guest.name));
          await h.holdUntil(0.7);
          await h.moveTo([`${ROW(film().guest.name)} a[href^='/leads/']`]);
        },
      },
      {
        voice: v(
          "Lidin kartını açın: ad, telefon, şirkət və mənbə yerindədir. Satıcı indi zəng edə bilər.",
          "Откройте карточку лида: имя, телефон, компания и источник на месте. Продавец может звонить.",
          "Open the lead's card: the name, the phone, the company and the source are there. A salesperson can call right away."),
        do: async (p, l, h) => {
          await press(p, h, `${ROW(film().guest.name)} a[href^='/leads/']`);
          await waitFor(p, `main h1:has-text(${JSON.stringify(film().guest.name)}), main :text(${JSON.stringify(film().guest.name)})`);
          await h.moveTo(["main h1"]);
        },
      },
    ],
  },

  // ── Tədbirlər 3: who came and what it brought ────────────────────────────
  "events-report": {
    route: "/events/film-ev-trial", title: v("Kim gəldi və nə qazandıq", "Кто пришёл и что это принесло", "Who Came and What It Brought"),
    posterAfterScene: 5,
    scenes: [
      {
        ready: "main [role='tab'], main h1",
        voice: v(
          "Tədbirdən sonra onun səhifəsini açın. «Qonaqlar» siyahısında hər kəsin yanında seçin: «Gəlib» və ya «Gəlməyib».",
          "После мероприятия откройте его страницу. В списке «Гости» отметьте каждого: «Пришёл» или «Не пришёл».",
          "After the event, open its page. In «Guests», mark each person: «Came» or «Did not come»."),
        do: async (p, l, h) => {
          await press(p, h, TAB(l, "events.guests"));
          const status = (name) => `${ROW(name)} select >> nth=1`;
          await choose(p, h, status("Aysel Məmmədova"), "attended");
          await h.holdUntil(0.6);
          await choose(p, h, status("Tural İsmayılov"), "attended");
          await h.holdUntil(0.82);
          await choose(p, h, status("Leyla Quliyeva"), "no_show");
        },
      },
      {
        voice: v(
          "Yuxarıda gələnlərin sayı və faizi özü hesablanır. Tədbiri «Tamamlandı» edin.",
          "Вверху сами считаются пришедшие и их процент. Переведите мероприятие в «Завершено».",
          "At the top, the number and the share of those who came are counted for you. Set the event to «Completed»."),
        do: async (p, l, h) => {
          await show(p, h, `main :text-is(${quoted(say(l, "events.attended"))})`);
          await h.holdUntil(0.6);
          await press(p, h, `main button[data-crm-color-role='status']:has-text(${quoted(say(l, "events.statusCompleted"))})`);
        },
      },
      {
        voice: v(
          "İndi pul. «Redaktə et» basın və üçüncü addımda yazın: nə qədər xərclənib və nə qədər gətirib.",
          "Теперь деньги. Нажмите «Редактировать» и на третьем шаге впишите, сколько потрачено и сколько мероприятие принесло.",
          "Now the money. Press «Edit» and go to the third step. Here you write two numbers: how much was spent, and how much the event brought in. Then save them."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "common.edit"));
          await press(p, h, button(l, "events.stepBudgetTags", DIALOG));
          await waitFor(p, "#event-actual-cost");
          await write(p, h, "#event-actual-cost", "380", 0.66);
          await write(p, h, "#event-actual-revenue", "1240", 0.8);
          await press(p, h, button(l, "common.save", DIALOG));
        },
      },
      {
        voice: v(
          "«Büdcə» bölməsi bir qonağın sizə neçəyə başa gəldiyini və nə qədər gətirdiyini göstərir.",
          "Раздел «Бюджет» показывает, во сколько обошёлся один гость и сколько он принёс.",
          "The «Budget» tab shows what one guest cost you and how much each one brought in."),
        do: async (p, l, h) => {
          await press(p, h, `main [role='tab']:has-text(${quoted(say(l, "common.budget"))})`);
          await show(p, h, `main :text-is(${quoted(say(l, "events.costPerAttendee"))})`);
          await h.holdUntil(0.75);
          await h.moveTo([`main :text-is(${quoted(say(l, "events.revenuePerAttendee"))})`]);
        },
      },
      {
        route: "/events", ready: "main h3",
        voice: v(
          "Bütün tədbirlərin hesabatı «Analitika» bölməsindədir: neçə tədbir keçib, neçə nəfər yazılıb, neçəsi gəlib və nəticə nədir.",
          "Отчёт по всем мероприятиям — в разделе «Аналитика»: сколько прошло, сколько человек записались, сколько пришли и каков результат.",
          "The report on all events is under «Analytics»: how many were held, how many people signed up, how many came and what the result is."),
        do: async (p, l, h) => {
          await press(p, h, `main [data-crm-tabs] button:has-text(${quoted(say(l, "common.analytics"))})`);
          await waitFor(p, "[data-testid='report-held']");
          await h.holdUntil(0.4);
          for (const [id, until] of [["report-held", 0.52], ["report-signed-up", 0.66], ["report-attended", 0.82], ["report-money", 0.95]]) { await h.moveTo([`[data-testid='${id}']`]); await h.holdUntil(until); }
        },
      },
      {
        voice: v(
          "«Qarşıda» sətirləri kimin hələ dəvət edilmədiyini xatırladır. Aşağıda keçirilən hər tədbirin öz nəticəsi var.",
          "Строки «Впереди» напоминают, кого ещё не пригласили. Ниже у каждого прошедшего мероприятия свой результат.",
          "The «Ahead» rows remind you who has not been invited yet. Below, every event you held has its own result."),
        do: async (p, l, h) => {
          await show(p, h, "[data-testid='report-upcoming'] li");
          await h.holdUntil(0.5);
          await show(p, h, "[data-testid='report-held-list'] tbody tr");
        },
      },
    ],
  },

  // ── Sorğular 1: a survey ─────────────────────────────────────────────────
  surveys: {
    route: "/surveys", title: v("Sorğu yaratmaq", "Создать опрос", "Create a Survey"),
    scenes: [
      {
        ready: "main h3",
        voice: v(
          "«Sorğular» müştərilərin sizdən razı olub-olmadığını göstərir. Hər kartda neçə nəfərin cavab verdiyi və nəticə yazılıb.",
          "«Опросы» показывают, довольны ли вами клиенты. На каждой карточке видно, сколько человек ответили и какой результат.",
          "«Surveys» show whether your clients are happy with you. Each card says how many people answered and what the result is."),
        do: async (p, l, h) => {
          await h.holdUntil(0.5);
          await h.moveTo([`main :text-is(${quoted(say(l, "surveys.avgScore"))})`]);
          await h.holdUntil(0.75);
          await h.moveTo([`main .border-y :text-is("NPS")`]);
        },
      },
      {
        voice: v(
          "«Yeni sorğu» basın, adını yazın və tipini seçin: müştəri sizi tövsiyə edərmi, xidmətdən razıdırmı, sizinlə işləmək asandırmı.",
          "Нажмите «Новый опрос», напишите название и выберите тип: порекомендует ли вас клиент, доволен ли обслуживанием, просто ли с вами работать.",
          "Press «New survey», write the name and choose the type: would the client recommend you, are they satisfied, was it easy to deal with you."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "surveys.newSurvey"));
          await waitFor(p, `${DIALOG} input`);
          await write(p, h, `${DIALOG} input`, NEW_SURVEY[l], 0.42);
          await h.holdUntil(0.5);
          await choose(p, h, `${DIALOG} select`, "csat");
          await h.holdUntil(0.9);
        },
      },
      {
        voice: v(
          "«Yarat» basın. Sorğu qaralama kimi yaranır və hələ heç kimə getmir. Onu açaq.",
          "Нажмите «Создать». Опрос появится черновиком и пока никому не уходит. Откроем его.",
          "Press «Create». The survey starts as a draft and goes to nobody yet. Let's open it."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "surveys.create", DIALOG));
          const card = `main h3:has-text(${JSON.stringify(NEW_SURVEY[l])})`;
          await waitFor(p, card);
          await h.moveTo([card]);
          await h.holdUntil(0.75);
          await pressLink(p, h, card);
        },
      },
      {
        get route() { return opened; }, ready: `main button:has(svg.lucide-save)`,
        voice: v(
          "Əsas sual artıq hazırdır, şirkətinizin dilində. Öz sualınızı da əlavə edin və yadda saxlayın.",
          "Главный вопрос уже готов, на языке вашей компании. Добавьте свой вопрос и сохраните.",
          "The main question is already there, in your company's language. Add your own question and save."),
        do: async (p, l, h) => {
          const add = button(l, "surveys.questions.yesno");
          await show(p, h, add);
          await h.holdUntil(0.42);
          await press(p, h, add);
          await write(p, h, `main input[placeholder=${quoted(say(l, "surveys.questions.label"))}] >> nth=-1`, v("Növbəti seminara gələrdiniz?", "Придёте на следующий семинар?", "Would you come to the next seminar?")[l], 0.86);
          await press(p, h, button(l, "surveys.saveQuestions"));
        },
      },
      {
        voice: v(
          "Sorğu özü də gedə bilər: müraciət həll olunanda, sövdələşmə qazanılanda və ya hesab tam ödəniləndə. Lazım olanı seçib yadda saxlayın.",
          "Опрос может уходить сам: когда обращение решено, сделка выиграна или счёт оплачен полностью. Отметьте нужное и сохраните.",
          "The survey can also leave by itself: when a request is resolved, a deal is won, or an invoice is paid in full. Tick what you need and save."),
        do: async (p, l, h) => {
          const box = (key) => `main label:has-text(${quoted(say(l, key))})`;
          await show(p, h, box("surveys.triggerTicketResolve"));
          await h.holdUntil(0.42);
          await h.moveTo([box("surveys.triggerDealWon")]);
          await h.holdUntil(0.58);
          await press(p, h, `${box("surveys.triggerInvoicePaid")} input`);
          await h.holdUntil(0.85);
          await press(p, h, `main div:has(> div h3 svg.lucide-zap) button:has-text(${quoted(say(l, "surveys.saveTriggers"))})`);
        },
      },
      {
        route: "/surveys?new", ready: "main h3",
        voice: v(
          "Sonda kartda «Başlat» basın: sorğu işə düşür. Bir adamdan doxsan gündə bir dəfədən çox soruşmuruq, müştərini yormursunuz.",
          "В конце нажмите на карточке «Запустить»: опрос заработал. Одного человека спрашиваем не чаще раза в девяносто дней, клиента вы не утомите.",
          "Finally, press «Start» on the card: the survey is on. The same person is asked no more than once in ninety days, so you never tire a client."),
        do: async (p, l, h) => {
          await press(p, h, `main div.rounded-lg:has(h3:has-text(${JSON.stringify(NEW_SURVEY[l])})) button:has-text(${quoted(say(l, "surveys.activate"))})`);
          await h.holdUntil(0.5);
          await h.moveTo([`main div.rounded-lg:has(h3:has-text(${JSON.stringify(NEW_SURVEY[l])})) h3`]);
        },
      },
    ],
  },

  // ── Sorğular 2: sending it, and what the client sees ─────────────────────
  "surveys-send": {
    route: "/surveys", title: v("Sorğunu müştərilərə göndərmək", "Отправить опрос клиентам", "Send a Survey to Clients"),
    posterAfterScene: 4,
    scenes: [
      {
        ready: "main h3",
        voice: v(
          "Aktiv sorğunun kartında «Dəvət göndər» basın. E-poçt və ya SMS seçin.",
          "На карточке активного опроса нажмите «Отправить приглашения». Выберите почту или СМС.",
          "On an active survey's card, press «Send invites». Choose e-mail or SMS."),
        do: async (p, l, h) => {
          await givePhone(p, l);
          await press(p, h, `main div.rounded-lg:has(h3:has-text(${JSON.stringify(film().survey)})) button:has-text(${quoted(say(l, "surveys.sendInvites"))})`);
          await waitFor(p, `${DIALOG} fieldset`);
          await h.moveTo([button(l, "surveys.send.email", DIALOG)]);
        },
      },
      {
        voice: v(
          "Kimə göndərək? Seqmenti seçin. CRM dərhal sayır: neçəsi alacaq, kimdən son doxsan gündə soruşulub və kim mesajlardan imtina edib.",
          "Кому отправить? Выберите сегмент. Система сразу посчитает: сколько получат, кого уже спрашивали за девяносто дней и кто отказался от сообщений.",
          "Who gets it? Choose a segment. The count comes at once: how many will get it, who was asked in the last ninety days, and who refused messages."),
        do: async (p, l, h) => {
          await choose(p, h, `${DIALOG} select`, { label: film().segment });
          await waitFor(p, "[data-testid='survey-send-preview']");
          for (const [line, until] of [[0, 0.5], [1, 0.72], [3, 0.95]]) { await h.moveTo([`[data-testid='survey-send-preview'] p >> nth=${line}`]); await h.holdUntil(until); }
        },
      },
      {
        voice: v(
          "Bir düymə ilə göndərin. Məktublar şirkətinizin öz ünvanından gedir.",
          "Отправьте одной кнопкой. Письма уходят с адреса вашей компании.",
          "Send with one button. The letters leave from your company's own address."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "surveys.send.submit", DIALOG));
          await waitFor(p, `${DIALOG} [role='status']`);
          await h.moveTo([`${DIALOG} [role='status'] p`]);
        },
      },
      {
        get route() { return `/film-phone?to=${encodeURIComponent(film().client.email)}`; }, ready: "iframe#phone",
        voice: v(
          "Müştəri belə məktub alır. Link onun öz linkidir, ona görə nə adını, nə də e-poçtunu soruşuruq.",
          "Клиент получает такое письмо. Ссылка у него личная, поэтому ни имя, ни почту мы не спрашиваем.",
          "This is the letter the client gets. The link is their own, so neither the name nor the e-mail is asked."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await press(p, h, `${PHONE}a[href*='/s/']`);
          await waitFor(p, `${PHONE}#survey-comment`);
          await h.moveTo([`${PHONE}h1`]);
        },
      },
      {
        voice: v(
          "Balı seçir, istəsə bir neçə söz yazır və göndərir. Bu, bir dəqiqə də çəkmir.",
          "Он выбирает оценку, при желании пишет пару слов и отправляет. Это меньше минуты.",
          "They pick a score, write a few words if they like, and send. It takes less than a minute."),
        do: async (p, l, h) => {
          await press(p, h, `${PHONE}button:text-is("9")`);
          await write(p, h, `${PHONE}#survey-comment`, v("Təşəkkür edirəm, müəllim çox səbirlidir.", "Отлично, преподаватель очень терпеливый.", "Great, the teacher is very patient.")[l], 0.7);
          await press(p, h, `${PHONE}button:has-text(${quoted(say(l, "surveyPage.submit"))})`);
          await waitFor(p, `${PHONE}svg.lucide-check`);
        },
      },
      {
        route: "/surveys/film-ev-nps", ready: "main h1",
        voice: v(
          "Cavab o andaca CRM-də görünür: kim yazıb, neçə bal verib və nə deyib. Fikrini dəyişsə, həmin linkdən düzəldir, ikinci cavab yaranmır.",
          "Ответ сразу виден у вас: кто написал, сколько поставил и что сказал. Передумает — исправит по той же ссылке, второго ответа не появится.",
          "The answer is in your CRM at once: who wrote, what score and what words. If they change their mind, the same link corrects it, and no second answer appears."),
        do: async (p, l, h) => {
          const answer = `main .divide-y > div:has-text(${JSON.stringify(film().client.name)})`;
          await waitFor(p, answer);
          await lift(p, h, "main div:has(> .divide-y)");
          await h.moveTo([answer]);
        },
      },
    ],
  },

  // ── Sorğular 3: reading the answers ──────────────────────────────────────
  // Re-filmed the same day: the answers screen was rebuilt around whom to call (src/components/surveys/survey-results.tsx).
  "survey-answers": {
    route: "/surveys", title: v("Cavabları oxumaq və zəng etmək", "Читать ответы и звонить недовольным", "Read the Answers and Call the Unhappy"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: "main h3",
        voice: v(
          "Müştəri aşağı bal verəndə CRM dərhal xəbər verir. Zəng işarəsində balı və kimin verdiyi görünür. Bildirişə basın.",
          "Когда клиент ставит низкую оценку, система сразу сообщает. В колокольчике видно оценку и кто её поставил. Нажмите на уведомление.",
          "When a client gives a low score, you are told at once. The bell shows the score and who gave it. Press the notification."),
        do: async (p, l, h) => {
          await h.holdUntil(0.28);
          await h.click(["[data-testid='global-header-actions'] button:has(svg.lucide-bell)"]);
          const notice = `:text(${JSON.stringify(film().low.title)})`;
          await waitFor(p, notice, 6000);
          await h.moveTo([notice]);
          await h.holdUntil(0.88);
          await h.click([notice]);
        },
      },
      {
        ready: R("card-step"),
        voice: v(
          "Sorğunun səhifəsi sizə ilk işi göstərir: narazı müştəriyə hələ zəng edilməyib. Yanında bütün müştərilərin əhvalı var: razılar nə qədər çoxdursa, ox bir o qədər sağdadır.",
          "Страница опроса сразу показывает первое дело: недовольному клиенту ещё не звонили. Рядом настроение всех клиентов: чем больше довольных, тем правее стрелка.",
          "The survey's page shows the first thing to do: an unhappy client has not been called yet. Next to it is the mood of all clients: the more happy ones, the further right the hand."),
        do: async (p, l, h) => {
          await h.holdUntil(0.15);
          await h.moveTo([`${R("card-step")} h2`]);
          await h.holdUntil(0.55);
          await h.moveTo([R("survey-mood")]);
        },
      },
      {
        voice: v(
          "«Birincidən başla» basın, zəng edin, sonra «Danışdıq» və nəticəni seçin.",
          "Нажмите «Начать с первого», позвоните, потом выберите «Поговорили» и итог.",
          "Press «Start with the first», make the call, then choose «We talked» and the result."),
        do: async (p, l, h) => {
          await press(p, h, R("card-step-go"));
          await h.holdUntil(0.45);
          await press(p, h, R("card-talked"));
          await press(p, h, R("card-out-sorry"));
        },
      },
      {
        voice: v(
          "Yadda saxlayın. Söhbət müştərinin öz kartına da yazılır, cavabı isə «danışılıb» olur.",
          "Сохраните. Разговор попадёт и в карточку клиента, а у ответа появится отметка «поговорили».",
          "Save it. The talk is written on the client's own card too, and the answer is marked as talked."),
        do: async (p, l, h) => {
          await press(p, h, R("card-talk-save"));
          await waitFor(p, `main article[data-call='done']`);
          await h.holdUntil(0.6);
          await show(p, h, `main article[data-call='done']`);
        },
      },
      {
        voice: v(
          "Sütunlar kimin neçə bal verdiyini göstərir. Sütuna basın: aşağıda yalnız həmin cavablar qalır.",
          "Столбики показывают, кто сколько поставил. Нажмите на столбик: ниже останутся только эти ответы.",
          "The columns show who gave which score. Press a column, and only those answers stay below."),
        do: async (p, l, h) => {
          await lift(p, h, R("card-scores"));
          await h.moveTo([R("card-scores")]);
          await h.holdUntil(0.45);
          await press(p, h, R("survey-score-9"));
          await h.holdUntil(0.7);
          await show(p, h, `${R("survey-answers")} article >> nth=0`);
        },
      },
      {
        voice: v(
          "«Nədən danışırlar» rəylərdə təkrarlanan sözlərdir. Yaşıl razılar, qırmızı narazılardır. Sözə basın və onu yazanları oxuyun.",
          "«О чём говорят» — слова, которые повторяются в отзывах. Зелёное — довольные, красное — недовольные. Нажмите на слово и прочитайте, кто его написал.",
          "«What they speak about» are the words repeated in the reviews. Green is happy, red is unhappy. Press a word to read who wrote it."),
        do: async (p, l, h) => {
          await lift(p, h, R("card-topics"));
          await h.moveTo([R("card-topics")]);
          await h.holdUntil(0.6);
          await press(p, h, `${R("card-topics")} [data-testid^='survey-topic-'] >> nth=0`);
          await h.holdUntil(0.82);
          await show(p, h, `${R("survey-answers")} article >> nth=0`);
        },
      },
      {
        voice: v(
          "Cavab verməyənlərə bir dəfə xatırlada bilərsiniz. Eyni link e-poçtla gedir, artıq cavab verənlərə isə heç nə getmir.",
          "Тем, кто не ответил, можно один раз напомнить. Та же ссылка уйдёт на почту, а ответившим ничего не придёт.",
          "You can remind those who have not answered, once. The same link goes by e-mail, and those who have answered get nothing."),
        do: async (p, l, h) => {
          await show(p, h, R("card-sent"));
          await h.holdUntil(0.4);
          await press(p, h, R("survey-remind"));
          await h.holdUntil(0.72);
          await press(p, h, R("survey-remind-yes"));
        },
      },
    ],
  },
};
