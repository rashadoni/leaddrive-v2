/**
 * Surveys — help article (Azerbaijani). The names of buttons and fields are the screen's own words (messages, the module's namespace).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SurveysHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Müştərilərin razı olub-olmadığını bilmək istəyirsiniz"
        goal="Sorğu yaratmaq, lazım olan adamlara göndərmək və balı görmək"
      >
        Səhifə «Marketinq» menyusundan açılır. Hər sorğunun öz kartı var: neçə cavab gəlib və bal nə qədərdir.
      </HelpScenario>

      <HelpSection title="Sorğu yaratmaq">
        <HelpStep n={1}><HelpKey>Yeni sorğu</HelpKey> düyməsini basın, adını yazın və növünü seçin. Adı müştəri məktubda və sorğu səhifəsində görəcək.</HelpStep>
        <HelpStep n={2}>NPS sizi tövsiyə edib-etməyəcəklərini 0–10 şkalası ilə soruşur. CSAT müştərinin razılığını 1–5 şkalası ilə soruşur. CES asan olub-olmadığını 1–7 şkalası ilə soruşur.</HelpStep>
        <HelpStep n={3}><HelpKey>Yarat</HelpKey>, sonra kartda <HelpKey>Başlat</HelpKey> düyməsini basın: sorğu başlamayıbsa, linki açılmır.</HelpStep>
        <HelpCallout kind="tip">Hazır sual və «təşəkkür» şirkətinizin dilində yazılır. Sözləri dəyişmək və sual əlavə etmək üçün sorğunun öz səhifəsini açın.</HelpCallout>
      </HelpSection>

      <HelpSection title="Göndərmək">
        <HelpStep n={1}><HelpKey>Dəvət göndər</HelpKey> düyməsini basın və kimə göndərəcəyinizi seçin: seqmentə, bütün aktiv kontaktlara və ya yazacağınız ünvanlara.</HelpStep>
        <HelpStep n={2}>Pəncərə neçə nəfərin alacağını və kimə göndərmədiyimizi dərhal göstərir: son 90 gündə soruşduqlarımız, cavab verənlər və mesajlardan imtina edənlər.</HelpStep>
        <HelpStep n={3}><HelpKey>Göndər</HelpKey> düyməsini basın. Göndərmə bitənə qədər pəncərəni bağlamayın: sonda neçə dəvət getdiyini deyəcək.</HelpStep>
        <HelpCallout kind="warning">Məktublar yalnız şirkətinizin poçtundan gedir. O qoşulmayıbsa, pəncərə onu qoşmağı təklif edəcək. Hər SMS ödənişlidir.</HelpCallout>
      </HelpSection>

      <HelpSection title="Cavab kimindir">
        <p>Dəvətdə şəxsi link var. Ona görə CRM kimin və hansı müraciət barədə cavab verdiyini bilir, müştəri özü haqqında heç nə yazmır. Linki yenidən açsa, ikinci cavab yaranmır, öz cavabını dəyişir.</p>
        <p><HelpKey>Linki kopyala</HelpKey> ümumi link verir: onu sayta və ya QR koda qoymaq olar. Onunla kimin cavab verdiyi yalnız adam e-poçtunu özü yazıbsa görünür.</p>
      </HelpSection>

      <HelpSection title="Kart nə göstərir">
        <p>NPS-də −100-dən 100-ə qədər indeks durur: tövsiyə edənlərin payından tövsiyə etməyənlərin payı çıxılır. Qalan sorğularda orta bal göstərilir.</p>
      </HelpSection>
    </div>
  )
}
