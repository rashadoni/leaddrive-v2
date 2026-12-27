"use client"

/** Finance → Bank: the statement uploaded, its lines sorted out, a mistake undone (2026-12-15). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceBankHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы бухгалтер или владелец бизнеса" goal="Знать, сколько денег на счетах, и не отмечать оплаты руками">
        Откройте <HelpKey>Финансы</HelpKey> и вкладку <HelpKey>Банк</HelpKey>. Сюда загружается выписка из интернет-банка: CRM показывает остаток на каждом счёте и находит, какие счета клиентов и поставщиков оплачены.
      </HelpScenario>

      <HelpSection title="Как загрузить выписку">
        <HelpStep n={1}>
          <p>Если счетов ещё нет, добавьте счёт: название, банк, номер счёта (IBAN) и валюту.</p>
          <HelpCallout kind="see" label="Что вы увидите">Карточка счёта с надписью «Остаток появится после первой выписки».</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>В интернет-банке выгрузите выписку за нужные дни в Excel (.xlsx), CSV, MT940 или файлом для 1С. PDF не подойдёт.</p>
          <HelpCallout kind="see" label="Что вы увидите">Файл на вашем компьютере.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Нажмите <HelpKey>Загрузить выписку</HelpKey>, выберите счёт и файл, затем <HelpKey>Прочитать</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Сообщение, сколько строк прочитано и сколько новых. В карточке счёта — остаток на последний день выписки.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Если CRM не узнала столбцы, она покажет таблицу. Над каждым столбцом выберите, что в нём: дата, поступление, списание, назначение. Нажмите <HelpKey>Прочитать выписку</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">CRM запомнит ответ: следующую выписку этого банка она прочитает сама.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как разобрать строки">
        <HelpStep n={1}>
          <p>Откройте <HelpKey>Разобрать</HelpKey>. Под каждой строкой CRM пишет, на что она похожа и почему: номер в назначении, тот же VÖEN, та же сумма.</p>
          <HelpCallout kind="see" label="Что вы увидите">Если CRM уверена, сверху появляется кнопка «Подтвердить все».</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите <HelpKey>Да, это оно</HelpKey>, если подсказка верна. Если нет — <HelpKey>Выбрать счёт клиента</HelpKey> или <HelpKey>Выбрать счёт поставщика</HelpKey> и найдите нужный.</p>
          <HelpCallout kind="see" label="Что вы увидите">Оплата записывается в счёт тем днём, который указан в выписке. Счёт становится оплаченным или частично оплаченным.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Комиссию банка, зарплату, налоги или перевод между своими счетами отметьте через <HelpKey>Другое…</HelpKey>. То, что учитывать не нужно, — <HelpKey>Пропустить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Строка переходит в «Разобрано». Перевод между своими счетами не считается ни доходом, ни расходом.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как проверить расходы">
        <HelpStep n={1}>
          <p>Откройте вверху вкладку <HelpKey>Проверка расходов</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">CRM показывает расходы из выписок за 12 месяцев, на которые стоит посмотреть: один платёж ушёл дважды, ежемесячный платёж подорожал, сумма без документа уходит каждый месяц.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>На каждой карточке выберите ответ: что вы сделаете или что расход верный.</p>
          <HelpCallout kind="see" label="Что вы увидите">Ответ запоминается, карточка уходит вниз. <HelpKey>Вернуть</HelpKey> возвращает её. Сама CRM ничего не отменяет и денег обратно не просит.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как исправить ошибку">
        <HelpStep n={1}>
          <p>Откройте <HelpKey>Разобрано</HelpKey> и нажмите <HelpKey>Отменить</HelpKey> у строки.</p>
          <HelpCallout kind="see" label="Что вы увидите">Строка снова ждёт решения. Оплата, которую она записала, удаляется из счёта.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Выписку, загруженную по ошибке, можно удалить в списке «Загруженные выписки», пока ни одна её строка не разобрана.</p>
          <HelpCallout kind="see" label="Что вы увидите">Выписка и её строки исчезают.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>Повторная загрузка той же выписки или выписки за пересекающиеся дни не создаёт дублей: строки, которые уже были, CRM узнаёт.</li>
          <li>Если оплату уже записали руками, CRM предложит связать строку с ней, а не записать второй раз.</li>
          <li>Остаток на «Обзоре» — сумма остатков всех счетов в выбранной валюте по последним выпискам.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">Выписку и её файл видят те, кому открыты «Финансы». Файл хранится зашифрованным. Разбирать строки могут те, кто может записывать оплаты.</HelpCallout>
    </div>
  )
}
