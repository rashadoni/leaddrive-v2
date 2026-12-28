"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SkillRoutingHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Руководитель поддержки" goal="Сделать так, чтобы обращение попадало к тому, кто разбирается">
        <p>Изменения вносят менеджер и администратор.</p>
      </HelpScenario>
      <HelpSection title="Сначала проверьте">
        <HelpStep n={1}><p>Вверху выберите вид обращения. Страница сразу скажет, кто его получит.</p></HelpStep>
        <HelpStep n={2}><p>Если имён несколько, получит кто-то из них: у кого есть время и кто чаще решал такое.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Кто что знает">
        <HelpStep n={1}><p>В карточке человека нажмите на то, чем он занимается. Каждое нажатие сразу сохраняется.</p></HelpStep>
        <HelpStep n={2}><p>Если человек на перерыве, выключите переключатель: новых обращений он не получит. Уже взятые остаются у него.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Очереди">
        <p>В разделе внизу лежат очереди: какое обращение в какую попадает и раздаётся ли само или вручную.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p>Если этого не знает никто, обращение не пропадёт: уйдёт самому свободному из тех, кто на месте.</p></HelpCallout>
    </div>
  )
}
