/**
 * Events — help article (Azerbaijani). The names of buttons and fields are the screen's own words (messages, the module's namespace).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function EventsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Konfrans, vebinar və ya müştəri görüşləri təşkil edirsiniz"
        goal="Tədbir yaratmaq, qonaqları toplamaq və necə keçdiyini görmək"
      >
        Səhifə «Marketinq» menyusundan açılır. İki bölmə var: <HelpKey>Siyahı</HelpKey> və <HelpKey>Analitika</HelpKey>.
      </HelpScenario>

      <HelpSection title="Tədbir yaratmaq">
        <HelpStep n={1}><HelpKey>Yeni tədbir</HelpKey> düyməsini basın. Pəncərədə üç addım var.</HelpStep>
        <HelpStep n={2}><HelpKey>Əsas məlumat</HelpKey>: ad, təsvir, növ və status. Təsviri qonaqlar görür: o, dəvətdə və qeydiyyat səhifəsində yazılır.</HelpStep>
        <HelpStep n={3}><HelpKey>Yer və vaxt</HelpKey>: başlama və bitmə vaxtı, ünvan və ya onlayn görüşün linki, <HelpKey>Neçə yer var</HelpKey>. Yer sayı boşdursa, məhdudiyyət yoxdur.</HelpStep>
        <HelpStep n={4}><HelpKey>Büdcə və teqlər</HelpKey>: büdcə, gözlənilən gəlir və teqlər. <HelpKey>Yarat</HelpKey> düyməsini basın.</HelpStep>
        <HelpCallout kind="tip">Vaxtı öz saatınızla yazırsınız. Qonaqlar onu məktubda və qeydiyyat səhifəsində şirkətinizin saatı ilə görür.</HelpCallout>
      </HelpSection>

      <HelpSection title="Tədbiri tapmaq">
        <p>Status düymələri və ada görə axtarış siyahıda lazım olanı saxlayır. Tədbiri açmaq üçün kartına basın: qonaqlar, dəvətlər və pul oradadır.</p>
      </HelpSection>

      <HelpSection title="Tədbirlər necə keçib">
        <p><HelpKey>Analitika</HelpKey> bölməsi yalnız sizin məlumatlarınızı hesablayır: 90 gün, il və ya bütün dövr üçün.</p>
        <p><HelpKey>Yazılıb</HelpKey> — kim yazılıb. <HelpKey>Gəlib</HelpKey> — kimi gəlmiş kimi qeyd etmisiniz. Heç kim qeyd olunmayıbsa, rəqəm əvəzinə tire durur.</p>
        <p><HelpKey>Nəticə</HelpKey> — tədbirin gətirdiyi məbləğdən xərclənən çıxılır. Hər iki məbləği tədbir keçəndən sonra onun özündə yazırsınız.</p>
      </HelpSection>

      <HelpSection title="Kim nə edə bilər">
        <p>Tədbirləri administrator və menecer yaradır və dəyişir, administrator silir. Qalanlar onları görür, amma icazəsi olmayan düymələri görmür.</p>
      </HelpSection>
    </div>
  )
}
