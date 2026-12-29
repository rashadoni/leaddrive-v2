"use client"

/** «Бюджеты» (русский язык). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementBudgetsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Руководитель или финансы" goal="Задать, сколько отдел может потратить на закупки, и видеть, сколько осталось">Бюджет работает с отправки заказа на согласование: сумма вычитается, а если заказ отклонили или отменили — возвращается. Суммы с ƏDV, в валюте компании.</HelpScenario>

      <HelpSection title="Что на странице">
        <dl className="rounded-md border p-3">
          <HelpDef term="Товар пришёл">принятый товар; у заказа, который приходит частями, — только пришедшая часть.</HelpDef>
          <HelpDef term="Заказано">согласованные заказы, товар которых ещё не пришёл.</HelpDef>
          <HelpDef term="Ждёт согласования">заказы, отправленные на согласование.</HelpDef>
          <HelpDef term="Осталось">бюджет минус эти три суммы.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="По шагам">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Новый бюджет</HelpKey> и ответьте на три вопроса: кто покупает, на какой срок, сколько.</p>
          <HelpCallout kind="see" label="Что вы увидите">Рядом карточка «Вот что получится» сразу показывает ваши ответы.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>В заявке на закупку в вопросе <HelpKey>Для кого покупаем?</HelpKey> выберите отдел.</p>
          <HelpCallout kind="see" label="Что вы увидите">Сразу видно «В бюджете осталось …». Заказ из этой заявки возьмёт отдел сам.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Отправьте заказ на согласование.</p>
          <HelpCallout kind="see" label="Что вы увидите">Не хватает бюджета — спросим причину. Её увидит тот, кто согласует, а потом все — в истории бюджета.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Когда период кончится, откройте бюджет и нажмите <HelpKey>Перенести остаток дальше</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Остаток приходит в бюджет следующего периода, прежний закрывается.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">При смене суммы нужна причина; прежняя сумма остаётся в истории. Если у отдела есть бюджет на этот вид закупок, заказ берёт из него, если нет — из бюджета «Все закупки».</HelpCallout>

      <HelpCallout kind="tip">Много бюджетов сразу загружают из Excel: <HelpKey>Загрузить из Excel</HelpKey>. Сначала проверяется каждая строка, строки с ошибкой не пишутся.</HelpCallout>

      <HelpCallout kind="security">Бюджеты меняют руководитель, финансы и администратор. Сотрудник, которому не видны закупочные цены, видит в заявке не сумму, а только есть ли деньги. Заказ без отдела не берёт денег ни из какого бюджета.</HelpCallout>
    </div>
  )
}
