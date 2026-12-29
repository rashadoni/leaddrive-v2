"use client"

/** The «Finance» panel: the money now, what waits today, the months and the sections (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function FinanceoverviewHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы владелец бизнеса, руководитель или бухгалтер" goal="Одним взглядом увидеть, сколько денег, кто кому должен и что нужно сделать сегодня">
        Откройте в меню <HelpKey>Панель финансов</HelpKey>. Панель только показывает: здесь ничего не меняется, а каждая цифра открывает платежи, из которых она сложена.
      </HelpScenario>

      <HelpSection title="Наверху — ваши деньги">
        <HelpStep n={1}>
          <p>Нажмите на строку долга.</p>
          <HelpCallout kind="see" label="Что вы увидите">Открывается список должников или платежей.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Если остаток неизвестен, нажмите <HelpKey>Загрузить выписку</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Открывается <HelpKey>Банк</HelpKey>. CRM не придумывает остаток: нет выписки — она так и пишет.</HelpCallout>
        </HelpStep>
        <dl className="rounded-md border p-3">
          <HelpDef term="В банке и в кассе">Остаток по последним выпискам, оплаты, записанные после них, и касса.</HelpDef>
          <HelpDef term="Дебиторская задолженность">Неоплаченные счета клиентов. Полосатая часть — деньги, которые ещё не пришли.</HelpDef>
          <HelpDef term="Кредиторская задолженность">Неоплаченные счета поставщиков и платёжные поручения.</HelpDef>
          <HelpDef term="Останется">Сколько останется, если все заплатят вам и вы заплатите всем.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Что ждёт вас сегодня">
        <HelpStep n={1}>
          <p>В списке <HelpKey>Сегодня ждут вас</HelpKey> у каждого вида дел одна строка и одна кнопка.</p>
          <HelpCallout kind="see" label="Что вы увидите">Написано, сколько дел, на какую сумму и у кого самое большое. Дел станет больше — список не вырастет.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите кнопку: <HelpKey>Проверить</HelpKey>, <HelpKey>Напомнить</HelpKey>, <HelpKey>Оплатить</HelpKey> или <HelpKey>Ответить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Открывается страница этого дела, сразу с нужным списком.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Деньги по месяцам">
        <HelpStep n={1}>
          <p>На графике <HelpKey>Деньги по месяцам</HelpKey> нажмите на месяц.</p>
          <HelpCallout kind="see" label="Что вы увидите">Под ним — сколько пришло, сколько ушло и <HelpKey>На что ушло</HelpKey>. <HelpKey>Показать весь год</HelpKey> показывает год целиком.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите на цифру, на строку расхода или на <HelpKey>Показать сами платежи</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">В разделе <HelpKey>Банк</HelpKey> открываются ровно те платежи, из которых сложена цифра.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Посмотрите на строку <HelpKey>Ещё не проверено</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Это деньги, которые банк показал, а что это — ещё не сказали. В сумму они входят и уменьшаются, когда вы отвечаете на вопросы.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Разделы и Excel">
        <HelpStep n={1}>
          <p>Нажмите на один из разделов внизу.</p>
          <HelpCallout kind="see" label="Что вы увидите">Под каждым написано, что в нём сейчас: сколько неоплаченных счетов, сколько непроверенных накладных.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите наверху <HelpKey>Excel</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Скачивается отчёт за показанный год. В нём все валюты, каждая своей строкой.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Если работает и «Бухгалтерия»">
        <HelpStep n={1}>
          <p>Деньги, записанные в учёте, входят в эти цифры один раз, повторять ничего не нужно. Строка <HelpKey>Что осталось в «Бухгалтерии»</HelpKey> говорит, что там ждёт ответа и какие долги видны только там.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Кнопка <HelpKey>Открыть выписку</HelpKey> ведёт к операциям, которые ждут ответа, <HelpKey>Открыть долги</HelpKey> — к долгам.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>Курсов в CRM нет, поэтому разные валюты не складываются: другая валюта написана рядом, нажмите на неё — панель перейдёт к ней.</li>
          <li>Деньги стоят в месяце оплаты, а не в месяце счёта.</li>
          <li>Если заполнен прогноз продаж, пунктир на графике — план продаж.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">Панель видят сотрудники, которым открыты «Финансы». Цифры — только вашей компании.</HelpCallout>
    </div>
  )
}
