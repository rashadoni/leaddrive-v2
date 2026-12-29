/**
 * «Kadr uçotu → Əməkdaşlar → Şəxsi işlər» (owner 2026-12-29): the employee fills in the personal file, HR only compare. From
 * «who lacks what» to a full file, with the employee's own phone beside the page: the photographs, the wrong FİN the program
 * names at once, one answer sent back and given again.
 *
 * Recorded on the invented company of scripts/help-video/personnel-film-seed.mjs. Zaur has a name and the last day of his old
 * card in the file and nothing else; the card in his photographs is drawn (time-phone/id-card.mjs) and says «NÜMUNƏ» across it.
 * Seed again before every language: a take asks half the company and fills Zaur's file.
 *
 * A scene shows what its voice names; the other presses of the same form are made between the scenes — in the next scene's
 * `route`, whose time is not in the film. All of them on the screen took three to seven seconds longer than the voice on the
 * machine that films (2026-12-29), and the film stood silent.
 */
import { signIn } from "../../scripts/help-video/time-phone/phone.mjs";
import { phoneOf, press, show, tid, top, v, waitFor } from "./personnel-kit.mjs";

const PAGE = "/mtm/attendance/people?tab=files";
/** Who has used Time for months: they hear of the request on the phone, the others are sent a link. */
const WITH_TIME = ["zaur", "rauf", "aynur", "nigar", "orxan", "sevda", "elchin", "vusal", "kamran"];
/** An invented account whose check digits hold, as in the seed. */
const ACCOUNT = (() => { const own = `FILM${"1010".padStart(20, "0")}`, digits = [...`${own}AZ00`].map((c) => parseInt(c, 36)).join(""); return `AZ${String(98n - (BigInt(digits) % 97n)).padStart(2, "0")}${own}`; })();
const FIN = "7NMN2ZA", NUMBER = "AA 0000010";
/** The application's own words where a button has no other name. */
const SHUTTER = v("Foto çək", "Сделать фото", "Take photo"), KEEP = v("Fotonu saxla", "Сохранить фото", "Save photo");
const NEXT = "kabinet-file-next";
let phone;

/** The camera over one side of the card: the shutter, a look, «save». */
const shoot = async (h, l, side, picture, look) => {
  await phone.photo(picture); await phone.press(`kabinet-file-photo-${side}`);
  if (look) await h.holdUntil(look);
  await phone.press(`[aria-label='${SHUTTER[l]}'] >> nth=-1`); await phone.press(`text="${KEEP[l]}"`);
  await phone.waitFor("kabinet-file-photos");
};

export default {
  "personnel-files": {
    route: PAGE, title: v("Şəxsi işlər", "Личные дела", "Personal files"),
    scenes: [
      { voice: v(
        "Əməkdaşın sənədi, ünvanı, bank hesabı lazımdır. Hamıdan tək-tək soruşub özünüz yazmayın. «Əməkdaşlar» bölməsində «Şəxsi işlər» kimin nəyi çatmadığını göstərir, doldurmağı isə əməkdaşın özünə tapşırır.",
        "Нужны документ, адрес и банковский счёт сотрудника. Не спрашивайте каждого и не переписывайте сами. В разделе «Сотрудники» вкладка «Личные дела» показывает, у кого чего не хватает, а заполнить просит самого сотрудника.",
        "You need an employee's document, address and bank account. Do not ask everybody one by one and type it in yourself. In «Employees», the «Personal files» tab shows who lacks what, and asks the employees to fill it in."),
        ready: [tid("files-title")], do: async (p, l, h) => { for (const one of WITH_TIME) await signIn(p, one, l); await h.holdUntil(0.42); await h.hover([tid("files-title")]); await h.holdUntil(0.7); await show(p, h, tid("files-not-asked")); } },
      { voice: v(
        "Hamıdan birdən soruşuruq. Çatmayanları proqram özü seçib. Hazırda sənəd, ünvan və bank hesabı lazımdır, qalanlarını söndürürük: sual az olanda cavab tez gəlir. Müddət — bir həftə.",
        "Спрашиваем сразу всех. Недостающее программа отметила сама. Сейчас нужны документ, адрес и банковский счёт, остальное снимаем: чем меньше вопросов, тем быстрее ответ. Срок — неделя.",
        "We ask everybody at once. The program has marked what is missing. For now we need the document, the address and the bank account, so we switch the rest off: the fewer the questions, the sooner the answer. The deadline is a week."),
        do: async (p, l, h) => {
          await top(p); await press(p, h, tid("files-ask-all")); await waitFor(p, tid("files-topic-document")); await h.holdUntil(0.3);
          await h.hover([tid("files-topic-document")]); await h.holdUntil(0.48);
          for (const topic of ["emergency", "family", "education", "military"]) if (await p.locator(tid(`files-topic-${topic}`)).first().getAttribute("aria-pressed").catch(() => null) === "true") await press(p, h, tid(`files-topic-${topic}`));
          await h.holdUntil(0.86); await show(p, h, tid("files-days-7"));
        } },
      { voice: v(
        "«Göndər» basırıq. Time tətbiqi olanların telefonuna bildiriş gedir. Tətbiqi olmayana linki özünüz göndərirsiniz: WhatsApp mətni hazırdır, suallar isə telefonun brauzerində açılır.",
        "Нажимаем «Отправить». У кого есть приложение Time, тем уходит уведомление на телефон. Кому приложение не ставили, отправляете ссылку сами: текст для WhatsApp готов, а вопросы откроются в браузере телефона.",
        "We press «Send». Those who have the Time app get a notification on the phone. To those without it you send the link yourself: the WhatsApp text is ready, and the questions open in the phone's browser."),
        do: async (p, l, h) => { await show(p, h, tid("files-send")); await h.holdUntil(0.1); phone = await phoneOf(p, h, l, "zaur", { place: "middle", home: true }); await press(p, h, tid("files-send")); await waitFor(p, tid("files-sent"), 20000); await top(p); await h.holdUntil(0.4); await show(p, h, tid("files-sent-push")); await h.holdUntil(0.58); await show(p, h, tid("files-sent-whatsapp")); } },
      { voice: v(
        "Zaurun telefonu. Bildirişə toxunur və görür: nə üçün soruşulur, nə vaxta qədər və əlinin altında nə olmalıdır. Cavabları yalnız kadrlar və administrator görəcək. Suallar bir-bir gəlir, yarımçıq qoyub sonra davam etmək olar.",
        "Телефон Заура. Он нажимает на уведомление и видит, зачем спрашивают, до какого дня ответить и что держать под рукой. Ответы увидят только кадры и администратор. Вопросы идут по одному, можно прерваться и продолжить позже.",
        "Zaur's phone. He taps the notification and sees why he is asked, by which day to answer and what to keep at hand. Only HR and the administrator will see the answers. The questions come one by one, and he can stop and go on later."),
        do: async (p, l, h) => { await phone.come(); await phone.push(); await h.holdUntil(0.16); await phone.tapPush(); await phone.waitFor("kabinet-file-intro", 15000); await h.holdUntil(0.62); await phone.see("kabinet-file-start"); await h.holdUntil(0.9); await phone.press("kabinet-file-start"); } },
      { voice: v(
        "Birinci sual — vəsiqənin şəkli. Üz tərəfini çəkir, baxır və saxlayır. Sonra arxa tərəfini. Tələsib, şəkil bulanıq alınıb. Görək bundan sonra nə olacaq.",
        "Первый вопрос — фото удостоверения. Снимает лицевую сторону, смотрит и сохраняет. Потом обратную. Поторопился, и фото вышло смазанным. Посмотрим, что будет дальше.",
        "The first question is a photo of the identity card. He takes the front, looks at it and saves it. Then the back. He was in a hurry, and the photo came out blurred. Let us see what happens."),
        do: async (p, l, h) => { await phone.waitFor("kabinet-file-photos"); await h.holdUntil(0.14); await shoot(h, l, "front", "id-front", 0.3); await h.holdUntil(0.5); await shoot(h, l, "back", "id-back-blurred", 0.66); } },
      { voice: v(
        "Adı artıq yazılıb, doğum tarixini əlavə edir. FİN-in vəsiqədə harada olduğunu şəkil göstərir. Bir işarə çatmasa, proqram dərhal sahənin altında deyir. Vəsiqə təzədir, son gününü də yazır.",
        "Имя уже записано, он добавляет дату рождения. Где на удостоверении FİN, показывает рисунок. Не хватает одного знака — программа сразу говорит об этом под полем. Удостоверение новое, и он пишет его последний день.",
        "The name is already there, he adds his date of birth. A drawing shows where the FİN is on the card. If one character is missing, the program says so at once under the field. The card is new, so he writes its last day too."),
        route: async () => { await phone.press(NEXT); await phone.waitFor("kabinet-file-name"); await phone.type("kabinet-file-birthDate-day", "12"); await phone.press("kabinet-file-birthDate-month"); await phone.press("kabinet-file-birthDate-month-08"); },
        do: async (p, l, h) => {
          await h.holdUntil(0.1); await phone.type("kabinet-file-birthDate-year", "1991", 60); await h.holdUntil(0.24); await phone.press(NEXT);
          await phone.waitFor("kabinet-file-numbers"); await h.holdUntil(0.4); await phone.type("kabinet-file-fin", FIN.slice(0, 6), 60); await phone.type("kabinet-file-docNumber", NUMBER, 40); await h.holdUntil(0.58); await phone.press(NEXT);
          await phone.waitFor("kabinet-file-fin-problem"); await phone.see("kabinet-file-fin-problem"); await h.holdUntil(0.76); await phone.type("kabinet-file-fin", FIN, 60);
          await phone.type("kabinet-file-docExpiresOn-day", "19", 50); await phone.type("kabinet-file-docExpiresOn-year", "2035", 50);
        } },
      { voice: v(
        "Ünvan. Elə orada yaşayırsa, ikinci dəfə yazmır. Sonra bank hesabı: proqram onun yoxlama rəqəmlərini hesablayır, bir rəqəm səhv olsa, qəbul etmir. Axırda hamısına bir də baxır və kadrlara göndərir.",
        "Адрес. Если живёт там же, второй раз не пишет. Потом банковский счёт: программа пересчитывает его контрольные цифры и с одной ошибкой не примет. В конце он ещё раз смотрит на всё и отправляет кадрам.",
        "The address. If he lives at the same place, he does not write it twice. Then the bank account: the program works out its check digits and will not take it with one digit wrong. At the end he looks through everything and sends it to HR."),
        route: async () => { await phone.press("kabinet-file-docExpiresOn-month"); await phone.press("kabinet-file-docExpiresOn-month-01"); await phone.press(NEXT); await phone.waitFor("kabinet-file-address"); },
        do: async (p, l, h) => {
          await phone.type("kabinet-file-registered", "Bakı şəh., Nümunə küç. 7, m. 21", 34); await h.holdUntil(0.2); await phone.see("kabinet-file-same"); await h.holdUntil(0.3); await phone.press(NEXT);
          await phone.waitFor("kabinet-file-account"); await phone.type("kabinet-file-iban", ACCOUNT, 26); await phone.type("kabinet-file-bank", "Nümunə Bank", 40); await h.holdUntil(0.74); await phone.press(NEXT);
          await phone.waitFor("kabinet-file-summary"); await h.holdUntil(0.9); await phone.press("kabinet-file-send"); await phone.waitFor("kabinet-file-sent");
        } },
      { voice: v(
        "İndi növbə sizindir. «Bir cavab yoxlama gözləyir» plitəsinə basırıq. Bir tərəfdə Zaurun yazdıqları, o biri tərəfdə vəsiqəsinin şəkilləri: adı, FİN-i və nömrəni tutuşdururuq. Hələ şəxsi işə heç nə yazılmayıb.",
        "Теперь ваша очередь. Нажимаем плитку «Один ответ ждёт проверки». С одной стороны то, что написал Заур, с другой — фото его удостоверения: сверяем имя, FİN и номер. В личное дело пока ничего не записано.",
        "Now it is your turn. We press the tile «One answer waits for a check». On one side is what Zaur wrote, on the other the photos of his card: we compare the name, the FİN and the number. Nothing has gone into the personal file yet."),
        route: `${PAGE}&check=`, ready: [tid("files-tile-check")],
        do: async (p, l, h) => { await phone.away().catch(() => {}); await h.holdUntil(0.12); await press(p, h, tid("files-tile-check")); await waitFor(p, tid("files-photo-front"), 20000); await h.holdUntil(0.36); await h.hover([tid("files-photos")]); await h.holdUntil(0.6); await show(p, h, tid("files-answer-numbers")); } },
      { voice: v(
        "Arxa tərəfin şəkli bulanıqdır. Həmin cavabda «Geri qaytar» basırıq və səbəbi seçirik. Bank hesabı yenidirsə, proqram xatırladır: pul getməzdən əvvəl zəng edin, hesabı doğrudan Zaur yazıb?",
        "Фото обратной стороны смазано. У этого ответа нажимаем «Вернуть» и выбираем причину. А если счёт новый, программа напоминает: прежде чем платить, позвоните и спросите, сам ли Заур его вписал.",
        "The photo of the back is blurred. At this answer we press «Send back» and choose the reason. And when the account is new, the program reminds you: before you pay, call and ask whether it was really Zaur who wrote it."),
        do: async (p, l, h) => { await show(p, h, tid("files-photo-back")); await h.holdUntil(0.2); await press(p, h, tid("files-wrong-photos")); await waitFor(p, tid("files-reason-blurred")); await h.holdUntil(0.42); await press(p, h, tid("files-reason-blurred")); await h.holdUntil(0.58); await show(p, h, tid("files-call")); } },
      { voice: v(
        "Düz olanları yazırıq, bir sual isə qayıdır. Zaura bildiriş gəlir: yalnız həmin sual, yanında da səbəb. Şəkli yenidən çəkir və göndərir. Qalanını təkrar yazmır.",
        "Верное записываем, а один вопрос возвращается. Зауру приходит уведомление: только этот вопрос и причина рядом. Он снимает заново и отправляет. Остальное второй раз не пишет.",
        "We write in what is right, and one question goes back. Zaur gets a notification: only that question, with the reason beside it. He takes the photo again and sends it. He does not write the rest a second time."),
        route: async (p, l) => { phone = await phoneOf(p, null, l, "zaur"); },
        do: async (p, l, h) => {
          await press(p, h, tid("files-decide")); await waitFor(p, tid("files-said"), 20000); await h.holdUntil(0.2); await phone.come(); await phone.push(); await h.holdUntil(0.34); await phone.tapPush();
          if (await phone.waitFor("kabinet-file-start, [data-testid='kabinet-file-photos']", 15000) && await phone.inside("kabinet-file-start").isVisible().catch(() => false)) await phone.press("kabinet-file-start");
          await phone.waitFor("kabinet-file-photos"); await phone.see("kabinet-file-why"); await h.holdUntil(0.56); await shoot(h, l, "back", "id-back");
        } },
      { voice: v(
        "Yoxlayırıq, hər şey düzdür. «Düzdür, şəxsi işə yaz» basırıq. Zaurun kartında sənəd və ünvan artıq dolub, şəkillər sənədlərinin arasındadır, bank hesabı isə maaş üçün hazırdır. Siz bir hərf də köçürməmisiniz.",
        "Проверяем: всё верно. Нажимаем «Верно, записать в личное дело». В карточке Заура документ и адрес уже заполнены, фото лежат среди его документов, а счёт готов для зарплаты. Вы не переписали ни одной буквы.",
        "We check: everything is right. We press «Right, write it to the file». In Zaur's card the document and the address are already filled in, the photos are among his documents, and the account is ready for the salary. You have not copied a single letter."),
        route: async () => { await phone.press(NEXT); await phone.waitFor("kabinet-file-summary"); await phone.press("kabinet-file-send"); await phone.waitFor("kabinet-file-sent"); return `${PAGE}&check=2`; }, ready: [tid("files-tile-check")],
        do: async (p, l, h) => {
          await press(p, h, tid("files-tile-check")); await waitFor(p, tid("files-decide"), 20000); await h.hover([tid("files-photos")]); await h.holdUntil(0.2); await press(p, h, tid("files-decide")); await waitFor(p, tid("files-said"), 20000); await h.holdUntil(0.38);
          await p.evaluate(() => window.next.router.push("/mtm/attendance/people?tab=employees")); await waitFor(p, tid("employee-row"), 20000);
          await press(p, h, `${tid("employee-row")}:has-text('Zaur Nəbiyev') a`); await waitFor(p, tid("employee-tile-person"), 20000); await h.hover([tid("employee-tile-person")]); await h.holdUntil(0.66); await h.hover([tid("employee-tile-address")]);
        } },
      { voice: v(
        "Cavab gözlədikləriniz aşağıdadır. Son gündən bir gün əvvəl proqram özü xatırladır, istəsəniz, «Xatırlat» basın. Kimsə köçsə və ya kartını dəyişsə, soruşmağa ehtiyac yoxdur: telefonunda özü yazır, siz yalnız təsdiq edirsiniz.",
        "Кого вы ждёте, стоят ниже. За день до срока программа напомнит сама, а если нужно раньше, нажмите «Напомнить». Кто-то переехал или сменил карту — спрашивать не придётся: он пишет об этом в телефоне сам, вы только подтверждаете.",
        "Those you are waiting for are below. A day before the deadline the program reminds them itself; if you need it sooner, press «Remind». If somebody moves or changes a card, you do not have to ask: they write it on the phone themselves, and you only confirm."),
        route: `${PAGE}&check=3`, ready: [tid("files-waiting")],
        do: async (p, l, h) => {
          await show(p, h, tid("files-waiting-row")); await h.holdUntil(0.34); await show(p, h, tid("files-remind")); await h.holdUntil(0.46);
          phone = await phoneOf(p, h, l, "zaur"); await phone.come(); // nothing is asked of him any more: he may say what has changed
          await phone.press("kabinet-tile-me"); await phone.waitFor("kabinet-my-data-file", 15000); await h.holdUntil(0.7); await phone.press("kabinet-my-data-file"); await phone.waitFor("kabinet-file-changes", 15000); await h.holdUntil(0.84); await phone.see("kabinet-file-change-address"); await h.holdUntil(0.97); await phone.away();
        } },
    ],
  },
};
