"use client"

/** «Панель закупок» (русский язык). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementPanelHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Закупки" goal="С одного взгляда понять, с чего начать день">Панель отвечает на три вопроса: чего ждут от меня, что в пути и сколько уходит на закупки.</HelpScenario>

      <HelpSection title="Слова">
        <dl className="rounded-md border p-3">
          <HelpDef term="Вас ждут">только то, что можете сделать вы. Заказ, который ждёт согласия другого человека, здесь не стоит.</HelpDef>
          <HelpDef term="Сэкономлено">насколько заказ дешевле среднего предложения за тот же товар.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="По шагам">
        <HelpStep n={1}>
          <p>Нажмите кнопку в тёмной полосе.</p>
          <HelpCallout kind="see" label="Что вы увидите">Откроется самое важное дело. Если оно одно, сразу его карточка.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Посмотрите блок <HelpKey>Тоже ждут</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Каждая плитка — один вид дел, на ней написано, сколько их.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Ниже выберите 30 дней, 90 дней или 1 год.</p>
          <HelpCallout kind="see" label="Что вы увидите">За этот срок посчитаны расходы, экономия, месяцы, поставщики и бюджеты.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">Экономия считается только у заказов, где было хотя бы два полных предложения. Рядом написано, сколько заказов сравнили.</HelpCallout>

      <HelpCallout kind="tip">Если купили дороже среднего, панель говорит и об этом.</HelpCallout>

      <HelpCallout kind="security">Суммы видят только те, кому видны закупочные цены.</HelpCallout>
    </div>
  )
}
