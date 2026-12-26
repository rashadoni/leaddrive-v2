"use client"

/** «Материалы» (/inbox/materials) — help article, written with the page on 2026-12-23. */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function InboxMaterialsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Müştərilərlə yazışmaya cavabdehsiniz" goal="Plan, kataloq və ya video hər dəfə axtarılmasın, müştəriyə bir basışla getsin">
        <HelpKey>Materiallar</HelpKey> — şirkətin müştərilərə göndərdiyi fayllar və linklərdir. Onları yazışmada əməkdaşlar və avtomatik cavab qaydaları götürür.
      </HelpScenario>

      <HelpSection title="Faylı necə əlavə etmək olar (administrator)">
        <HelpStep n={1}><p><HelpKey>Material əlavə et</HelpKey> düyməsini basın və ya faylı üstəgəl işarəli xanaya atın. 50 MB-dək şəkil, video, PDF, Word, Excel, PowerPoint uyğundur. Çox ağır şəkli CRM özü kiçildir.</p></HelpStep>
        <HelpStep n={2}><p>50 MB-dan böyük videonu YouTube-a qoyun və linkini yapışdırın: müştəri adı və ünvanı alacaq.</p></HelpStep>
        <HelpStep n={3}><p>Ad yazın — müştəri onu faylın adı kimi görür, və «Nə vaxt göndərilsin?» cümləsini yazın — əməkdaşlar faylı bu sözlərlə tapır.</p></HelpStep>
        <HelpStep n={4}><p>«Hansı kanallara gedir» hissəsinə baxın və <HelpKey>Yadda saxla</HelpKey> basın.</p></HelpStep>
        <HelpCallout kind="tip">Köhnə kataloqun yerinə yenisi lazımdırsa, materialı açıb «Faylı dəyiş» basın: onu göndərən qaydalar dərhal yenisini götürəcək.</HelpCallout>
      </HelpSection>

      <HelpSection title="Fayl niyə kanala getmir">
        <dl className="rounded-md border p-3">
          <HelpDef term="WhatsApp">Şəkil 5 MB-dək, MP4 (H.264) video 16 MB-dək, sənəd 100 MB-dək.</HelpDef>
          <HelpDef term="Instagram">Şəkil 8 MB-dək, video və PDF 25 MB-dək. Başqa sənədləri Instagram qəbul etmir.</HelpDef>
          <HelpDef term="Messenger">Şəkil 8 MB-dək, qalanları 25 MB-dək.</HelpDef>
          <HelpDef term="Telegram">Şəkil 10 MB-dək, qalanları 50 MB-dək.</HelpDef>
          <HelpDef term="Link">İstənilən kanala gedir: bu, adi mətndir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Müştəriyə necə göndərmək olar">
        <HelpStep n={1}><p>Yazışmada cavab xanasının altındakı <HelpKey>Materiallar</HelpKey> düyməsini basıb faylı seçin. Bir neçəsini götürmək olar: hər biri ayrıca mesaj kimi gedir, mətn sonuncu ilə.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Avtomatik cavablar</HelpKey> bölməsində qaydanı açın və «Cavabla gedən fayllar» hissəsinə üçədək fayl əlavə edin: onlar mətndən sonra gedir.</p></HelpStep>
        <HelpStep n={3}><p>Faylı AI-ın göndərməsi üçün <HelpKey>AI agent</HelpKey> bölməsində <HelpKey>AI fayl göndərir</HelpKey> açarını yandırın.</p></HelpStep>
        <HelpCallout kind="warning">Buradakı hər fayl müştəriyə gedə bilər: daxili qiymətləri və müqavilələri qoymayın. Avtomatik cavabın faylı çatmasa, yazışmada qırmızı görünür və komandaya bildiriş gəlir.</HelpCallout>
      </HelpSection>
    </div>
  )
}
