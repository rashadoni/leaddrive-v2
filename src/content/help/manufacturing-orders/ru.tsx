"use client"

/** «Производственные заказы» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ManufacturingOrdersHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Мастер цеха или руководитель" goal="Отдать заказ в цех и сделать его к сроку">
        Заказ создаётся из строки сделки или здесь. Состав он берёт у изделия сам: материалы и этапы.
      </HelpScenario>

      <HelpSection title="Что на странице">
        <dl className="rounded-md border p-3">
          <HelpDef term="Доска">три колонки: запланирован, в работе, готов. Карточки никто не двигает: статус меняется сам, когда этап начинают и заканчивают.</HelpDef>
          <HelpDef term="Карточка">изделие и количество, клиент, полоса этапов, кто работает сейчас, срок. Красным — остановленный или опаздывающий заказ.</HelpDef>
          <HelpDef term="Страница заказа">сверху один шаг, который нужен сейчас; ниже <HelpKey>Этапы</HelpKey>, <HelpKey>Материалы</HelpKey>, <HelpKey>Себестоимость</HelpKey> и <HelpKey>История</HelpKey>.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="По шагам">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Новый заказ</HelpKey>, выберите изделие, количество и день. Из сделки — кнопка <HelpKey>В производство</HelpKey> в её разделе «Производство».</p>
          <HelpCallout kind="see" label="На экране">Заказ получает номер (İS-0001), его этапы появляются на телефонах рабочих.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Во вкладке <HelpKey>Материалы</HelpKey> отметьте, чего не хватает, и наверху нажмите кнопку заявки в закупки.</p>
          <HelpCallout kind="see" label="На экране">Недостающее уходит одной заявкой. Когда материал пришёл, отметьте это в той же строке.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Выберите, кто делает каждый этап. Рабочий отмечает начало и конец на телефоне, вы можете сделать это отсюда.</p>
          <HelpCallout kind="see" label="На экране">Время по плану и по факту стоят рядом.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>После последнего этапа отметьте, что заказ передан клиенту.</p>
          <HelpCallout kind="see" label="На экране">Заказ уходит с доски в список переданных.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Если этап начали давно, система спросит, сколько заняла работа: ночь рабочим временем не считается.</HelpCallout>

      <HelpSection title="Если у компании есть «Склад»">
        <HelpStep n={1}>
          <p>Во вкладке <HelpKey>Материалы</HelpKey> стоит, сколько каждого материала на складе и сколько уйдёт. Лежит на складе — отмечать ничего не надо; в закупки уходит только недостающее.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Заказ готов — нажмите <HelpKey>Сдать на склад</HelpKey>. Материалы спишутся, готовое придёт на склад, продажу клиенту оформляют потом.</p>
          <HelpCallout kind="see" label="На экране">Готова только часть? Впишите, сколько готово: остальное подождёт в заказе.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">Без модуля «Склад» остатков CRM не считает: отметку «есть» ставит мастер.</HelpCallout>

      <HelpCallout kind="security">Продажи видят этап и срок заказа, но не себестоимость. Назначать людей, переносить срок и отменять могут администратор и менеджер.</HelpCallout>
    </div>
  )
}
