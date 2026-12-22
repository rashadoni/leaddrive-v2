"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/tiers/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyTiersHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Loyallıq proqramına cavabdehsiniz" goal="Müştərilərin qalxdığı səviyyələri qurmaq">
        Bölmə: <HelpKey>Loyallıq</HelpKey> → <HelpKey>Səviyyələr</HelpKey>. Müştəri xal topladıqca yuxarı qalxır və hər alışa daha çox xal qazanır.
      </HelpScenario>

      <HelpSection title="Səviyyələri qurmaq">
        <HelpStep n={1}>
          <strong>Hazır beş səviyyə.</strong> Siyahı boşdursa, bir düymə Bürüncdən Brilyanta qədər səviyyələri yaradır. Sonra adlarını və xallarını dəyişin.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Öz səviyyəniz.</strong> <HelpKey>Yeni səviyyə</HelpKey> düyməsini basın və üç suala cavab verin: adı nədir, müştəri bura neçə xaldan çatır, hər alışa nə qədər çox xal qazanır.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Yerini yoxlamaq.</strong> Yandakı pilləkəndə səviyyənin yeri çərçivəyə alınıb. Sağdakı rəqəm: adi müştərinin 100 xal aldığı alışa bu səviyyə neçə xal qazanır.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Sonra">
        <HelpStep n={1}>
          <strong>Xal sayını dəyişmək.</strong> Bəzi müştərilər başqa səviyyəyə keçə bilər — forma bunu xatırladır.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Söndürmək və silmək.</strong> Söndürülmüş səviyyəyə heç kim keçmir. Silinən səviyyənin müştəriləri xallarına uyğun başqa səviyyəyə keçir, xalları azalmır.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Məsləhət">
        Üç səviyyə çox vaxt bəsdir: müştəri növbəti pilləni yaxında görməlidir.
      </HelpCallout>
    </div>
  )
}
