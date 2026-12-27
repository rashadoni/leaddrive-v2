"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function TicketsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Сотрудник, который отвечает клиентам, или его руководитель" goal="Видеть, кто ждёт ответа, и отвечать вовремя">
        <p>Страница обновляется сама: новое обращение появляется в течение 20 секунд.</p>
      </HelpScenario>
      <HelpSection title="Всё одним взглядом">
        <HelpStep n={1}><p><HelpKey>Главное сейчас</HelpKey> показывает клиента, который ждёт дольше всех: что он написал и сколько осталось. <HelpKey>Ответить</HelpKey> открывает обращение, <HelpKey>Беру себе</HelpKey> отдаёт его вам, <HelpKey>Следующее</HelpKey> переходит к следующему клиенту.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Обещанный срок</HelpKey> считает, сколько открытых обращений идут в срок.</p></HelpStep>
        <HelpStep n={3}><p>Четыре полки делят обращения: <HelpKey>Сначала эти</HelpKey>, <HelpKey>Ждут нашего ответа</HelpKey>, <HelpKey>Ждём ответа клиента</HelpKey>, <HelpKey>Решены</HelpKey>. Нажмите на полку, и внизу останутся ровно эти обращения.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Что говорит полоса времени?">
        <p>Зелёная: время есть. Оранжевая: осталось меньше двух часов. Красная: обещанный срок прошёл. Сроки задаются в разделе <HelpKey>Сроки ответа</HelpKey>.</p>
      </HelpSection>
      <HelpSection title="Записать новое обращение">
        <HelpStep n={1}><p>Если клиент позвонил, нажмите <HelpKey>Новое обращение</HelpKey>, впишите тему, категорию и клиента.</p></HelpStep>
        <HelpStep n={2}><p>Обязательна только тема. Остальное можно дописать потом.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Доска и список">
        <p>Кнопки рядом с поиском меняют вид. На доске карточку можно перетащить из столбца в столбец, в списке есть фильтры и все столбцы.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p>Удаление стирает обращение насовсем. Если дело закончено, не удаляйте, а нажмите <HelpKey>Решено</HelpKey>: история останется.</p></HelpCallout>
    </div>
  )
}
