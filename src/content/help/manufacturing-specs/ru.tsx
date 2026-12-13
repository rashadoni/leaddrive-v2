"use client"

/** «Состав изделий» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ManufacturingSpecsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Технолог, мастер или менеджер" goal="Записать один раз, чтобы каждый заказ сам брал материалы и этапы">
        Состав пишется на одну штуку. Заказ умножает его на количество.
      </HelpScenario>

      <HelpSection title="По шагам">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Новое изделие</HelpKey>, напишите название. Есть в каталоге — выберите его: в сделке изделие узнается само.</p>
          <HelpCallout kind="see" label="На экране">У строки сделки видно, что состав записан.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Запишите материалы: количество, единица, процент потерь. Материал, который уже писали, приносит единицу и цену сам.</p>
          <HelpCallout kind="see" label="На экране">Потери прибавляются к закупке: 2 м² и 10 % — это 2,2 м².</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Запишите этапы по порядку: сколько минут и кто делает.</p>
          <HelpCallout kind="see" label="На экране">Этапы открываются один за другим.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Добавьте чертёж или фото.</p>
          <HelpCallout kind="see" label="На экране">Рабочий видит его на телефоне.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Изменения">
        <dl className="rounded-md border p-3">
          <HelpDef term="Новая версия">состав меняется только новой версией с причиной. Заказы в работе остаются на прежнем составе.</HelpDef>
          <HelpDef term="Час работы">одна цена на весь цех; по ней считается себестоимость новых заказов.</HelpDef>
          <HelpDef term="Архив">изделие, которое больше не делаете. Старые заказы остаются.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="warning">В заказе одна валюта — та, в которой записаны цены изделия. Пересчёта по курсу нет.</HelpCallout>

      <HelpCallout kind="security">Цены материалов и себестоимость видят только те, кому открыты затраты.</HelpCallout>
    </div>
  )
}
