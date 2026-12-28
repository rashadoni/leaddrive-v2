"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SkillRoutingHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Dəstək komandasının rəhbəri" goal="Müraciətin bilən adama düşməsini təmin etmək">
        <p>Dəyişiklikləri menecer və administrator edir.</p>
      </HelpScenario>
      <HelpSection title="Əvvəlcə yoxlayın">
        <HelpStep n={1}><p>Yuxarıda müraciətin növünü seçin. Səhifə kimin götürəcəyini dərhal deyir.</p></HelpStep>
        <HelpStep n={2}><p>Bir neçə ad varsa, onlardan biri alacaq: boş vaxtı olan və belə işi çox həll edən.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Kim nəyi bilir">
        <HelpStep n={1}><p>Adamın kartında bildiyi işlərə basın. Hər basış dərhal yadda qalır.</p></HelpStep>
        <HelpStep n={2}><p>Kimsə fasilədədirsə, açarı söndürün: ona yeni müraciət düşməyəcək. Artıq götürdükləri onda qalır.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Növbələr">
        <p>Aşağıdakı bölmədə növbələr var: hansı müraciət hansı növbəyə düşür və özü paylansın, yoxsa əl ilə.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p>Heç kim bilmirsə, müraciət itmir: işdə olanlardan ən boşuna düşür.</p></HelpCallout>
    </div>
  )
}
