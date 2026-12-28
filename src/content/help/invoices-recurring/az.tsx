"use client"

/** Invoices that write themselves — the list, the card, a new one (Azerbaijani; rewritten 2026-12-28 with the screens). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoicesRecurringHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Hər ay eyni müştərilərə eyni hesabı yazırsınız" goal="Hesabı bir dəfə qurmaq, sonra o özü yaransın">
        <HelpKey>Hesab-fakturalar</HelpKey> bölməsini açın və <HelpKey>Hər ay</HelpKey> görünüşünü seçin. Yuxarıda bu və ya növbəti ay özü yaranacaq hesabların məbləği və günləri durur. Aşağıda isə müştərilər.
      </HelpScenario>

      <HelpSection title="Yenisini necə qurmaq olar">
        <HelpStep n={1}>
          <p><HelpKey>Yeni aylıq hesab</HelpKey> düyməsini basın, müştərini və kataloqdan xidməti seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Yanda hesabın özü dərhal çəkilir: müştəri onu belə alacaq.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Hansı gün lazım olduğunu deyin: ayın 1-i, <HelpKey>Ayın son günü</HelpKey>, <HelpKey>Başqa gün</HelpKey> və ya başqa dövr.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz"><HelpKey>Belə gedəcək</HelpKey> blokunda yaxın tarixlər və ilin məbləği durur.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Necə göndərilsin: <HelpKey>Özü getsin</HelpKey> və ya <HelpKey>Əvvəl mən baxım</HelpKey>. Seçin və <HelpKey>Yarat</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">İlk hesab bu günə düşürsə, dərhal yaranacaq. «Əvvəl mən baxım» qaralama və sizə bildirişdir: siz baxmadan müştəriyə heç nə getmir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Qiymətləri çoxuna birdən necə qaldırmaq olar">
        <HelpStep n={1}>
          <p><HelpKey>Qiymətləri qaldır</HelpKey> basın, faizi və yeni qiymətin başladığı ayı seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər müştərinin əvvəlki və yeni məbləği görünür. Qaldırmaq istəmədiyinizin işarəsini götürün.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Müştərilər əvvəlcədən bilsin deyə <HelpKey>Müştəriyə məktub getsin: yeni qiymət və hansı aydan</HelpKey> işarəsini saxlayın. Mətni <HelpKey>Məktuba bax</HelpKey> açır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Məktub şirkətinizin poçtundan gedir. Yazmağa ünvan yoxdursa, yanında «e-poçtu yoxdur» durur. Əvvəl yaranmış hesablar dəyişmir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Müştərinin kartı: hesablar bir-bir">
        <HelpStep n={1}>
          <p>Müştərinin sətrində <HelpKey>Aç</HelpKey> basın. Hər ay bir xanadır: ödənilib, gecikir, qaralamadır və ya hələ qabaqdadır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Xanaya basın, altında nömrə, günlər və düymə çıxacaq: gecikəndə <HelpKey>Xatırlat</HelpKey>, qaralamada <HelpKey>Bax və göndər</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Qiyməti dəyiş</HelpKey> düyməsi hesabın yeni məbləğini və hansı aydan işlədiyini soruşur.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">O aya qədər hesablar əvvəlki qiymətlə gedir. Fikrinizi dəyişsəniz, yeni qiymətin yanında <HelpKey>Ləğv et</HelpKey> basın.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>«Yanvarı burax» düyməsi yalnız ən yaxın hesabı götürür, növbətisi öz günündə gələcək.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Gün çatana qədər buraxılanı qaytarmaq olar.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Dayandır</HelpKey> yeni hesabları dayandırır, <HelpKey>Davam et</HelpKey> ən yaxın gündən davam etdirir.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Dayandığı aylar yığılmır. Artıq yaranmış hesablar qalır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Nə qədər davam edəcək">
        <HelpStep n={1}>
          <p><HelpKey>Nə vaxta qədər?</HelpKey> sualında seçin: <HelpKey>Dayandırana qədər</HelpKey>, <HelpKey>Tarixə qədər</HelpKey> və ya <HelpKey>Hesab sayı</HelpKey>.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Müqavilə üzrə hesablar da bu siyahıdadır. Onların qiymətini və müddətini müqavilə dəyişir, ona görə burada yalnız baxmaq olar, <HelpKey>Müqaviləni aç</HelpKey> düyməsi isə ora aparır.</HelpCallout>
      <HelpCallout kind="security">Siyahını «Maliyyə» açıq olanlar görür. Hesab yazan şəxs qura, dəyişə və dayandıra bilər, silməyi isə administrator edir.</HelpCallout>
    </div>
  )
}
