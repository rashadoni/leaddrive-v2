/**
 * The KPI Arena (owner 2026-12-29: «Снять урок»): who goes to the target, who has grown and who needs help. Recorded on a stand
 * with a made-up furniture workshop (scripts/help-video/kpi-arena-film-seed.ts); every percent is counted by the application.
 */
import { lift, press, quoted, say, v, waitFor } from "./events-surveys.mjs";

const T = (id) => `main [data-testid='${id}']`;
const LANE = (id) => `main [data-person='film-ka-${id}']`;
const CARD = "[data-testid='arena-person']";
const VIEW = (l, key) => `main button:text-is(${quoted(say(l, `leaderboard.view.${key}`))})`;

/** A ball taken by the mouse: the others make room for it. The drawn cursor is led by hand while the button is down. */
const pull = async (p, h, selector, dx, dy) => {
  await h.moveTo([selector]);
  const box = await p.locator(selector).first().boundingBox().catch(() => null);
  if (!box) return;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await p.mouse.move(x, y);
  await p.mouse.down();
  for (let step = 1; step <= 40; step += 1) {
    const [cx, cy] = [x + (dx * step) / 40, y + (dy * step) / 40];
    await p.mouse.move(cx, cy);
    await p.evaluate(([a, b]) => { const cursor = document.getElementById("ld-pilot-cursor"); if (cursor) cursor.style.transform = `translate(${a}px, ${b}px)`; }, [cx, cy]).catch(() => {});
    await h.sleep(26);
  }
  await h.sleep(250);
  await p.mouse.up();
};

export default {
  "kpi-arena": {
    route: "/leaderboard", title: v("KPI Arena", "KPI-арена", "The KPI Arena"),
    posterAfterScene: 6,
    scenes: [
      {
        ready: T("arena-hero"),
        voice: v(
          "KPI Arena göstərir ki, kim hədəfə çatır, kimə kömək lazımdır. Hər şöbənin öz düyməsi var və üstündə kimin öndə olduğu yazılıb.",
          "Эта страница показывает, кто идёт к цели и кому нужна помощь. У каждого отдела своя кнопка, и на ней сразу написано, кто впереди.",
          "This page shows who is reaching the target and who needs help. Each department has its own button, and it already says who is ahead."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await h.moveTo(["main [data-group='sales']"]); await h.holdUntil(0.7); await h.moveTo(["main [data-group='tickets']"]); },
      },
      {
        voice: v(
          "Yuxarıda ilk üç yer durur. Yanında kimin ən çox irəlilədiyi və kimin geri qaldığı yazılıb. Adın üstünə basmaq olar.",
          "Наверху стоят первые три места. Рядом написано, кто больше всех прибавил и кто отстаёт. На имя можно нажать.",
          "The first three places stand at the top. Next to them you read who has grown the most and who is falling behind. You can press a name."),
        do: async (p, l, h) => { await h.moveTo([`${T("arena-hero")} ol li:first-child button`]); await h.holdUntil(0.45); await h.moveTo([`${T("arena-hero")} div > button >> nth=0`]); await h.holdUntil(0.72); await h.moveTo([`${T("arena-hero")} div > button >> nth=1`]); },
      },
      {
        voice: v(
          "Aşağıda yarışdır. Hamı damalı xəttə doğru gedir, bu, yüz faizdir. Qırıq xətt isə adamın keçən aydakı yeridir: kimin irəlilədiyi, kimin geri düşdüyü dərhal görünür.",
          "Ниже — гонка. Все идут к клетчатой черте, это сто процентов. А пунктир показывает, где человек был в прошлом месяце: сразу видно, кто прибавил, а кто сдал.",
          "Below is the race. Everybody moves to the chequered line, which is one hundred percent. The dashed line is where the person stood last month, so you see at once who has grown and who has slipped."),
        do: async (p, l, h) => { await lift(p, h, "main section:has([data-person])"); await h.holdUntil(0.25); await h.moveTo([`${LANE("aysel")} > span:nth-child(3)`]); await h.holdUntil(0.6); await h.moveTo([`${LANE("gunel")} [data-testid='stood']`]); await h.holdUntil(0.82); await h.moveTo([`${LANE("rauf")} [data-testid='stood']`]); },
      },
      {
        voice: v(
          "Adama basın. Sağda faizin haradan gəldiyi açılır: plan nə qədərdir, nə qədəri satılıb və plana nə qədər qalıb.",
          "Нажмите на человека. Справа откроется, откуда взялся процент: какой план, сколько продано и сколько ещё осталось.",
          "Press a person. On the right you see where the percent comes from: the plan, how much is sold, and how much is left."),
        do: async (p, l, h) => { await press(p, h, LANE("gunel")); await waitFor(p, `${CARD} [data-part='plan']`); await h.holdUntil(0.5); await h.moveTo([`${CARD} [data-part='plan']`]); },
      },
      {
        voice: v(
          "Həmin kartda son altı ayın nəticəsi də var, hesaba düşən bütün satışlar da. Satışın adına basın, sövdələşmənin özü açılacaq.",
          "Ниже — последние полгода и каждая продажа, которая посчитана. Нажмите на строку, и откроется сама сделка.",
          "Below are the last six months and every sale that was counted. Press a line, and the deal itself opens."),
        do: async (p, l, h) => { await h.moveTo([`${CARD} [data-testid='half-year']`]); await h.holdUntil(0.5); await h.moveTo([`${CARD} ul li >> nth=0`]); await h.holdUntil(0.93); await p.keyboard.press("Escape"); },
      },
      {
        voice: v(
          "Görünüşü dəyişmək olar. Canlı qabarcıqlarda hədəfə yaxın olan daha böyük və daha yuxarıdadır. Qabarcığı siçanla çəkin, qalanları ona yer verir.",
          "Вид можно поменять. В живых пузырях тот, кто ближе к цели, больше и выше. Потяните пузырь мышкой, и остальные расступятся.",
          "You can change the view. Among the live bubbles, whoever is closer to the target is bigger and higher. Drag a bubble with the mouse, and the others make room."),
        do: async (p, l, h) => { await press(p, h, VIEW(l, "live")); await waitFor(p, T("arena-live-bubbles")); await lift(p, h, "main section:has([data-person])"); await h.holdUntil(0.48); await pull(p, h, LANE("nigar"), 230, -40); },
      },
      {
        voice: v(
          "Bəzi adamlara yer vermək hələ tezdir. Bu, sıfır deyil: məsələn, ona satış planı qoyulmayıb. Səbəb adın yanında yazılır.",
          "Некоторые пока стоят без места. Это не ноль: например, человеку не задали план продаж. Причина написана рядом с именем.",
          "Some people have no place yet. It is not a zero: for example, nobody has set a sales plan for them. The reason is written next to the name."),
        do: async (p, l, h) => { await lift(p, h, T("arena-waiting")); await h.holdUntil(0.4); await h.moveTo([`${T("arena-waiting")} li`]); },
      },
      {
        voice: v(
          "Dövrü yuxarıda seçin: həftə, ay, rüb və ya il. Faiz məhz həmin günlərin planı ilə hesablanır.",
          "Период выбирайте наверху: неделя, месяц, квартал или год. Процент считается по плану именно на эти дни.",
          "Choose the period at the top: a week, a month, a quarter or a year. The percent is counted against the plan for exactly those days."),
        do: async (p, l, h) => { await lift(p, h, "main h1"); await h.holdUntil(0.25); await press(p, h, `main button:text-is(${quoted(say(l, "leaderboard.periods.quarter"))})`); await waitFor(p, T("arena-hero")); await h.holdUntil(0.85); await press(p, h, `main button:text-is(${quoted(say(l, "leaderboard.periods.month"))})`); },
      },
      {
        voice: v(
          "Dəstək şöbəsində vaxtında həll olunan müraciətlər sayılır, tapşırıqlarda isə vaxtında bitən işlər. Gecikən və hələ açıq olan iş faizi azaldır.",
          "В поддержке считаются обращения, решённые в срок, а в задачах — работа, законченная вовремя. Просроченное и ещё открытое снижает процент.",
          "In support, the tickets solved on time are counted, and in tasks, the work finished on time. Whatever is overdue and still open lowers the percent."),
        do: async (p, l, h) => { await press(p, h, "main [data-group='tickets']"); await waitFor(p, T("arena-hero")); await h.holdUntil(0.42); await press(p, h, "main [data-group='tasks']"); await waitFor(p, T("arena-hero")); await h.holdUntil(0.75); await h.moveTo([`${T("arena-hero")} ol li:first-child button`]); },
      },
    ],
  },
};
