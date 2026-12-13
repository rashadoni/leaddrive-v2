"use client"

/** «Мои работы» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ManufacturingMyWorkHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Рабочий цеха" goal="Видеть, что делать сейчас, и отмечать сделанное">
        Страница сделана для телефона. Здесь только этапы, порученные вам; цен и клиента нет.
      </HelpScenario>

      <HelpSection title="По шагам">
        <HelpStep n={1}>
          <p>Посмотрите на работу сверху: что, сколько штук, какого размера, к какому дню. Чертёж открывается нажатием.</p>
          <HelpCallout kind="see" label="На экране">Размеры и примечания — под чертежом.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Начали — нажмите <HelpKey>Начал</HelpKey>, закончили — <HelpKey>Готово</HelpKey>.</p>
          <HelpCallout kind="see" label="На экране">Следующий этап открывается у следующего рабочего, время запишется само.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Что-то мешает — нажмите <HelpKey>Есть проблема</HelpKey> и выберите причину.</p>
          <HelpCallout kind="see" label="На экране">Мастер получает уведомление, заказ на доске становится красным.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Ниже">
        <dl className="rounded-md border p-3">
          <HelpDef term="Дальше">ваши следующие работы. Написано, какой этап ещё не закончен до вас.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip">Если работу начали давно, при <HelpKey>Готово</HelpKey> спросят, сколько она заняла: пишите только рабочее время.</HelpCallout>

      <HelpCallout kind="security">Чужой этап закончить нельзя; это может менеджер.</HelpCallout>
    </div>
  )
}
