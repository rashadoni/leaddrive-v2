"use client"

/** «Тендеры» (русский язык). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementTendersHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Закупки" goal="Провести крупную закупку честно: до срока цен не видит никто, а причина решения остаётся на бумаге">Тендер делается из заявки на закупку. Поставщики открывают ссылку и вписывают цену, регистрация не нужна. Цена запечатывается, и до срока её не показывают никому.</HelpScenario>

      <HelpSection title="Слова">
        <dl className="rounded-md border p-3">
          <HelpDef term="Конверт">запечатанный ответ поставщика. Номер печати уходит ему письмом, и в протоколе стоит тот же номер.</HelpDef>
          <HelpDef term="Часть">позиции, у которых может быть свой победитель.</HelpDef>
          <HelpDef term="Балл">цену и срок считает программа, качеству вы ставите звёзды.</HelpDef>
          <HelpDef term="Пауза">дни после решения: участники могут возразить, заказ не делается.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="По шагам">
        <HelpStep n={1}>
          <p>Откройте заявку и нажмите <HelpKey>Провести тендер</HelpKey>. Ответьте на четыре вопроса: что, как выбираем, кто и когда, проверка.</p>
          <HelpCallout kind="see" label="Что вы увидите">В конце написано, что будет: сколько писем уйдёт и когда вскроют конверты.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Придёт вопрос — нажмите <HelpKey>Ответить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Ответ увидят все участники, кто спросил — не написано.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>После срока нажмите <HelpKey>Вскрыть конверты</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Все конверты вскрываются вместе, цены и баллы стоят рядом.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Поставьте звёзды, выберите победителя, нажмите <HelpKey>Принять решение</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Всем уходят письма. Выбрали не лучшее — спросим причину.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>Когда пауза закончится, нажмите <HelpKey>Создать заказы</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">На каждого победителя — один заказ, дальше он согласуется как обычно.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">Срок можно только продлить. Вскрыть конверт раньше срока нельзя: этого не даёт сама база.</HelpCallout>

      <HelpCallout kind="tip">Всё дело тендера сохраняется в PDF кнопкой «Протокол»: кого звали, печати, баллы, причины.</HelpCallout>

      <HelpCallout kind="security">Цены видят только те, кому видны закупочные цены. Пока идёт тендер, заказ по этой заявке другим путём не сделать. С какой суммы нужен тендер, пишет администратор в «Лимитах согласования».</HelpCallout>
    </div>
  )
}
