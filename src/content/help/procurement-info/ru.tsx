"use client"

/** «Məlumat sorğuları» (русский). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function ProcurementInfoHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Закупки" goal="Узнать, кто что умеет, раньше чем решать, что покупать">Это RFI: вопросы без цен. Поставщик открывает ссылку и пишет ответы, регистрация не нужна. Ответы стоят рядом на одной странице.</HelpScenario>
      <HelpSection title="По шагам">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Новый запрос</HelpKey>. Напишите тему, выберите готовые вопросы или добавьте свои.</p>
          <HelpCallout kind="see" label="На экране">Если горит «Ответ обязателен», без ответа на этот вопрос поставщик отправить не сможет.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Выберите поставщиков и последний день, затем нажмите <HelpKey>Отправить</HelpKey>.</p>
          <HelpCallout kind="see" label="На экране">У кого есть e-mail, тому уйдёт письмо; остальным ссылку отправляете сами в WhatsApp. Молчащим программа напоминает сама.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Прочитайте ответы и отметьте <HelpKey>Подходит</HelpKey>.</p>
          <HelpCallout kind="see" label="На экране">Под каждым вопросом ответы всех: «Да» зелёным, «Нет» красным.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Продолжите кнопкой <HelpKey>Тендер</HelpKey>.</p>
          <HelpCallout kind="see" label="На экране">Отмеченные поставщики в тендере уже выбраны.</HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpCallout kind="tip">Спросить можно и без заявки на закупку. Для тендера заявка нужна: её предложат выбрать.</HelpCallout>
      <HelpCallout kind="security">Поставщик не видит, кого ещё вы спросили. Цен здесь нет, поэтому нет и печати: ответ читается сразу, как пришёл.</HelpCallout>
    </div>
  )
}
