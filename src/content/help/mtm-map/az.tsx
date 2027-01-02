"use client"

/** MTM Canlı Xəritə — komanda monitorinqi səhifəsi üçün qısa bələdçi. */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function MtmmapHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Sahə əməliyyatları meneceri və ya rəhbərsiniz"
        goal="Komandanın indi harada olduğunu anlamaq və lazım gəldikdə GPS tarixçəsinə ayrıca baxmaq"
      >
        <HelpKey>MTM</HelpKey> → <HelpKey>Canlı xəritə</HelpKey> bölməsini açın. Bu, yalnız izləmə
        səhifəsidir: təşkilatınız üçün serverin qəbul etdiyi koordinatları və marşrut məlumatını göstərir.
      </HelpScenario>

      <HelpSection title="Səhifəni bir baxışda anlayın">
        <p>
          Solda əməkdaşların siyahısı, sağda xəritədir. Hər sətirdə heç nə basmadan görünür: əməkdaş nə edir, kimə gedir, orada saat
          neçədə olacaq və neçə vizit edib. Vaxt yollarla hesablanır. Siyahının üstündə <HelpKey>İndi</HelpKey> və{" "}
          <HelpKey>Tarixçə</HelpKey>, axtarış və sayı ilə birlikdə vəziyyətlər var. Vəziyyətə basın, yalnız onlar qalacaq.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Aktual">Yalnız serverin qəbul etdiyi yeni koordinat. Cari yer kimi göstərilir.</HelpDef>
          <HelpDef term="Son məlum">Real yaşı göstərilən gecikmiş koordinat. Heç vaxt aktual kimi təqdim edilmir.</HelpDef>
          <HelpDef term="GPS yoxdur">Əməkdaş siyahıda qalır, amma xəritə üçün qəbul edilən koordinat yoxdur.</HelpDef>
          <HelpDef term="Tarixçə">Açıq şəkildə tələb etdiyiniz, seçilmiş tarixə aid GPS izi.</HelpDef>
          <HelpDef term="Gecikir">Marşrut ayarlardakı saata qədər başlanmayıb və ya növbəti müştəriyə plandan 15 dəqiqədən çox gec çatacaq. Planda vaxtı olmayan nöqtə gecikmiş sayılmır.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım: «İndi» rejimi">
        <HelpStep n={1}>
          <p>
            <HelpKey>İndi</HelpKey> rejimini saxlayın və status filtri və ya axtarışla əməkdaşı tapın.
            Serverdən ən yeni nəticəni dərhal almaq üçün <HelpKey>Yenilə</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Xülasə, yığcam əməkdaş siyahısı və xəritə birlikdə yenilənir. Hər sətirdə koordinatın aktual,
            son məlum və ya mövcud olmadığı aydın yazılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Əməkdaşa siyahıda və ya xəritədə basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Xəritənin altında onun günü açılır: növbəti müştəriyə nə vaxt çatacaq, nə qədər yol qalıb, neçə vizit edilib və bütün
            nöqtələr ardıcıllıqla. Xəritədə tünd xətt qalan yoldur, solğun xətt keçdiyi yol.{" "}
            <HelpKey>Daha çox</HelpKey> günün hadisələrini, telefonunu və keçidləri açır, <HelpKey>Zəng et</HelpKey> ona zəng edir. Fasilədə
            yeri və çatma vaxtı göstərilmir.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: GPS izinə baxın">
        <HelpStep n={1}>
          <p><HelpKey>İndi</HelpKey> rejimindən <HelpKey>Tarixçə</HelpKey> rejiminə keçin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Tarixçə seçimləri canlı monitorinqdən ayrıca açılır. Əməkdaşı və tarixi seçin, sonra izi
            açıq şəkildə tələb edin.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Qeydə alınmış nöqtələrə və təkrara baxmaq üçün nəticəni açın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Tam günlük iz yalnız Tarixçə rejimindədir. <HelpKey>İndi</HelpKey> rejiminə qayıdanda köhnə
            iz daşınmadan komandanın cari görünüşü bərpa olunur.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Xəritədəki düymələr">
        <p>
          <HelpKey>Laylar</HelpKey> müştəriləri, öz zonalarınızı, adları və izi açır. <HelpKey>Ünvan və ya nöqtə</HelpKey> kimin daha yaxın
          olduğunu göstərir, <HelpKey>Xətkeş</HelpKey> məsafəni ölçür, <HelpKey>Tam ekran</HelpKey> xəritəni böyüdür. Siyahının üstündəki{" "}
          <HelpKey>Cədvəl</HelpKey> onu bütün sütunları olan geniş cədvələ çevirir.
        </p>
      </HelpSection>

      <HelpCallout kind="warning">
        <p>
          Xəritə fonunun xətası GPS xətası deyil. CARTO/OSM təbəqələri yüklənmədikdə səhifə{" "}
          <strong>xəritə fonunun</strong> açılmadığını bildirir və təkrar düyməsi göstərir. Əməkdaşın
          adı, GPS vəziyyəti, koordinatın yaşı və seçim siyahıda işləməyə davam edir. Əksinə,{" "}
          <strong>GPS yoxdur</strong> yazısı fon görünsə belə həmin əməkdaş üçün qəbul edilən koordinatın
          olmadığını bildirir.
        </p>
      </HelpCallout>

      <HelpCallout kind="tip">
        <p>
          Yalnız nişana deyil, vaxta və GPS yazısına baxın. Köhnə koordinat «son məlum» olaraq qalır və
          əməkdaş onlayn olsa da aktual sayılmır.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Koordinatlar, statuslar, marşrutlar və hadisələr təşkilatınızla məhdudlaşır. Bu səhifədən
          əməkdaşın yerini və ya marşrutunu dəyişmək mümkün deyil.
        </p>
      </HelpCallout>
    </div>
  )
}
