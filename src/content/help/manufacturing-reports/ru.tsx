"use client"

/** «Отчёт по производству» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpDef } from "@/components/help/help-content"

export default function ManufacturingReportsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Руководитель или финансы" goal="Видеть, держит ли цех сроки и что зарабатывает">
        В отчёт входят заказы, чей срок попадает в выбранный период.
      </HelpScenario>

      <HelpSection title="Что на странице">
        <dl className="rounded-md border p-3">
          <HelpDef term="Вовремя">сколько из готовых или просроченных заказов были готовы в свой день.</HelpDef>
          <HelpDef term="Опаздывает сейчас">срок прошёл, а заказ ещё не готов.</HelpDef>
          <HelpDef term="Прибыль по плану">цена продажи минус плановые материалы и работа. Каждая валюта отдельно; заказ без цены не считается.</HelpDef>
          <HelpDef term="Время этапов">план и факт по законченным этапам. Факт больше плана — цвет меняется.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="По шагам">
        <HelpStep n={1}>
          <p>Выберите период сверху.</p>
          <HelpCallout kind="see" label="На экране">Цифры и список обновятся сразу.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Выгрузите отчёт в Excel кнопкой рядом.</p>
          <HelpCallout kind="see" label="На экране">В файле каждый заказ — отдельной строкой.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Если факт всё время больше плана, поправьте минуты в составе изделия новой версией.</HelpCallout>

      <HelpCallout kind="warning">Фактического расхода материалов в этом отчёте нет. Если компания ведёт «Склад», он стоит в карточке заказа, во вкладке «Себестоимость».</HelpCallout>

      <HelpCallout kind="security">Прибыль видят только те, кому открыты затраты.</HelpCallout>
    </div>
  )
}
