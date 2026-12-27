"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function ComplaintNewHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Сотрудник, который принимает жалобу" goal="Записать жалобу, ответив на три вопроса">
        <p>Написанное хранится в этом браузере: закроете страницу, и оно не пропадёт.</p>
      </HelpScenario>
      <HelpSection title="Три вопроса">
        <HelpStep n={1}><p><HelpKey>Что случилось?</HelpKey> Запишите слова клиента как есть. Здесь же имя, телефон и откуда пришла жалоба. Вопросы о товаре раскрываются отдельно и необязательны.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Насколько это серьёзно?</HelpKey> Здоровье, пожар и закон это высокий риск.</p></HelpStep>
        <HelpStep n={3}><p><HelpKey>Кто разберётся?</HelpKey> Выберите отдел или впишите его. Можно оставить пустым.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Подсказка ИИ">
        <p>Если текст длиннее 20 знаков, ИИ сам предложит риск, отдел и вид. Решаете вы, всё можно изменить.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p>Кнопка <HelpKey>Назад</HelpKey> не стирает ответы, а возвращает к прежнему вопросу.</p></HelpCallout>
    </div>
  )
}
