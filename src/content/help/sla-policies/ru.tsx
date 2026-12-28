"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SlaPoliciesHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Руководитель поддержки или администратор" goal="Определить, когда клиент получит ответ">
        <p>Сроки меняет администратор, остальные их только видят.</p>
      </HelpScenario>
      <HelpSection title="Задать срок">
        <HelpStep n={1}><p>У каждого приоритета своя плитка. <HelpKey>−</HelpKey> и <HelpKey>+</HelpKey> меняют срок первого ответа и решения.</p></HelpStep>
        <HelpStep n={2}><p>Линия внизу это пример: клиент написал в 10:00, во сколько он получит ответ и решение.</p></HelpStep>
        <HelpStep n={3}><p>Новый срок работает только после <HelpKey>Сохранить</HelpKey> и действует для новых обращений.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Что будет при опоздании?">
        <HelpStep n={1}><p>Правила ниже: кому сообщить или когда поднять приоритет. Переключатель включает или останавливает правило.</p></HelpStep>
        <HelpStep n={2}><p>Чтобы добавить правило, нажмите <HelpKey>Изменить правила</HelpKey>.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Только рабочие часы">
        <p>Обычно время идёт и ночью, и в выходные. В виде <HelpKey>Таблица</HelpKey> откройте правило и выберите рабочий календарь, тогда считаются только рабочие часы.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p>Ставьте срок, который сможете выдержать. Короткое, но нарушенное обещание хуже длинного.</p></HelpCallout>
    </div>
  )
}
