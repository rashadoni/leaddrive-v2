"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function ComplaintsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Сотрудник, который разбирает жалобы, или ответственный за качество" goal="Первой решать самую опасную жалобу и ни одной не потерять">
        <p>У каждой жалобы свой номер и риск. Если задан срок, он тоже виден на карточке.</p>
      </HelpScenario>
      <HelpSection title="Карточки">
        <HelpStep n={1}><p>Жалобы с высоким риском стоят наверху. Нажмите на полку, чтобы видеть только этот риск; нажмите ещё раз, и вернутся все.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Решено</HelpKey> завершает дело. <HelpKey>Передать руководителю</HelpKey> ставит жалобе статус «Эскалирована». Письмо никому не уходит.</p></HelpStep>
        <HelpStep n={3}><p>Нажмите на название жалобы: ответ, ответственный и история на её странице.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Таблица и Excel">
        <HelpStep n={1}><p>В виде <HelpKey>Таблица</HelpKey> есть фильтры по бренду, товару, риску и статусу.</p></HelpStep>
        <HelpStep n={2}><p>Кнопка других действий выгружает реестр в Excel и загружает прежний реестр из Excel.</p></HelpStep>
      </HelpSection>
      <HelpCallout kind="tip"><p>Жалоба может появиться и из обращения: на его странице нажмите <HelpKey>Записать как жалобу</HelpKey>.</p></HelpCallout>
    </div>
  )
}
