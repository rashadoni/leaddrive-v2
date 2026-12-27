"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function TicketDetailHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Сотрудник, который отвечает клиенту" goal="Прочитать обращение, ответить и довести дело до конца">
        <p>Переписка обновляется сама, обновлять страницу не нужно.</p>
      </HelpScenario>
      <HelpSection title="Путь обращения">
        <HelpStep n={1}><p>Вверху четыре шага: <HelpKey>Пришло</HelpKey>, <HelpKey>Взяли</HelpKey>, <HelpKey>Ответили</HelpKey>, <HelpKey>Решено</HelpKey>. Цветной шаг показывает, где вы сейчас.</p></HelpStep>
        <HelpStep n={2}><p>Когда дело закончено, нажмите <HelpKey>Решено</HelpKey>. Если клиент не согласен, <HelpKey>Открыть снова</HelpKey>.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Ответить">
        <HelpStep n={1}><p>Если выбрано <HelpKey>Клиенту</HelpKey>, клиент увидит написанное. <HelpKey>Заметка команде</HelpKey> жёлтая, её видят только сотрудники.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Пусть напишет Da Vinci</HelpKey> готовит черновик ответа. Прочитайте, поправьте и отправьте сами.</p></HelpStep>
        <HelpStep n={3}><p>Можно приложить файл: фото, PDF, Word и Excel, каждый до 10 МБ.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Одной кнопкой">
        <HelpStep n={1}><p>Частые шаги собраны плитками. После нажатия сначала видно, что изменится, потом вы подтверждаете.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Записать как жалобу</HelpKey> переносит обращение в реестр жалоб. Вернуть это нельзя.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Блоки справа">
        <HelpStep n={1}><p><HelpKey>Срок</HelpKey> показывает, сколько осталось. <HelpKey>Кто занимается</HelpKey> передаёт обращение другому одним нажатием, а <HelpKey>Подобрать подходящего</HelpKey> сам выбирает того, кто разбирается.</p></HelpStep>
        <HelpStep n={2}><p>Под <HelpKey>Ещё</HelpKey> лежит прежняя подробная форма: тема, приоритет, категория, звонки и база знаний.</p></HelpStep>
      </HelpSection>
      <HelpCallout kind="tip"><p>В закрытое обращение написать нельзя. Сначала откройте его снова.</p></HelpCallout>
    </div>
  )
}
