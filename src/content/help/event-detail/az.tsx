/**
 * Event card — help article (Azerbaijani). The names of buttons and fields are the screen's own words (messages, the module's namespace).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function EventDetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Bir tədbiri aparırsınız"
        goal="Qonaqları dəvət etmək, qeydiyyatı toplamaq, gələnləri qeyd etmək və pulu hesablamaq"
      >
        Tədbiri siyahıdan açın. Yuxarıda status zolağı, altında dörd xana və detallar, pul, qonaqlar bölmələri var.
      </HelpScenario>

      <HelpSection title="Qonaqları dəvət etmək">
        <HelpStep n={1}>Qonaqlar bölməsində <HelpKey>Qonaq əlavə et</HelpKey> düyməsini basın, adamları kontaktlardan seçin və ya əl ilə yazın. Siyahıdakı qonaq <HelpKey>Dəvət olunub</HelpKey> statusu alır və yer tutmur.</HelpStep>
        <HelpStep n={2}><HelpKey>Dəvət göndər</HelpKey> düyməsini basın. Pəncərədə məktubun neçə nəfərə və hansı ünvandan gedəcəyi görünür. Əlavə ünvanları da burada yaza bilərsiniz.</HelpStep>
        <HelpStep n={3}>Mövzunu yoxlayın, istəsəniz öz mətninizi yazın. Tarixi, yeri və qeydiyyat düyməsini məktub özü əlavə edir.</HelpStep>
        <HelpStep n={4}>Göndərəndən sonra pəncərə neçə məktub getdiyini, kimin məktublardan imtina etdiyini və kimin ünvanı olmadığını deyir.</HelpStep>
        <HelpCallout kind="warning">Dəvətlər yalnız şirkətinizin poçtundan gedir. O qoşulmayıbsa, məktub göndərilmir və heç kim dəvət olunmuş kimi qeyd edilmir. Onu administrator qoşur: «Parametrlər → Şirkət poçtu».</HelpCallout>
      </HelpSection>

      <HelpSection title="Qonaq necə yazılır">
        <p>Qonaq məktubdakı düyməni basır və ya linki açır: onu <HelpKey>Qeydiyyat linki</HelpKey> düyməsi kopyalayır. Səhifə şirkətinizin dilində açılır.</p>
        <p>Yazılandan sonra qonaq <HelpKey>Təsdiqlənib</HelpKey> statusu və təqvim faylı ilə məktub alır. Yer həmin anda tutulur. Yerlər bitəndə qeydiyyat özü bağlanır.</p>
        <p>Belə adam nə kontaktlarda, nə də lidlərdə varsa, mənbəyi «tədbir» olan lid yaranır. Adın yanındakı işarə onun kartına aparır.</p>
      </HelpSection>

      <HelpSection title="Kimin gəldiyini qeyd etmək">
        <p>Qonağın sətrində <HelpKey>Gəlib</HelpKey> və ya <HelpKey>Gəlməyib</HelpKey> seçin. İştirak bu qeydlərlə hesablanır.</p>
        <p>Kimisə özünüz <HelpKey>Yazılıb</HelpKey> kimi qeyd etmisinizsə, <HelpKey>Yazılanları təsdiqlə</HelpKey> düyməsi belələrinin hamısını birdən təsdiqləyir və hər birinə təqvim faylı ilə məktub göndərir.</p>
      </HelpSection>

      <HelpSection title="Pulu hesablamaq">
        <p>Tədbirdən sonra <HelpKey>Redaktə et</HelpKey> düyməsini basın və <HelpKey>Büdcə və teqlər</HelpKey> addımında <HelpKey>Xərclənib</HelpKey> və <HelpKey>Gətirib</HelpKey> sahələrini doldurun. O vaxta qədər nəticə yerində tire durur.</p>
      </HelpSection>

      <HelpSection title="Səhifə nə etmir">
        <p>Bir gün əvvəl qonaqlara xatırlatma göndərmir və Google Calendar ilə özü sinxronlaşmır: tədbir təqvimə məktubdakı fayldan və ya <HelpKey>Təqvim faylı</HelpKey> düyməsi ilə düşür.</p>
      </HelpSection>
    </div>
  )
}
