"use client"

/**
 * Contracts (Müqavilələr) — help article (Azerbaijani), video-script format.
 * REAL UI mənbəyi: src/app/(dashboard)/contracts/page.tsx + messages/az.json → "contracts".
 * Yalnız siyahı səhifəsini əhatə edir: statistika kartları, status filtrləri,
 * çeşidləmə, teqlər, ətraflı filtrlər, AI (semantik) axtarış, yeni müqavilə
 * (boşdan və şablondan), tez baxış paneli (faktura/tarixçə/fayllar/PDF/razılaşma),
 * XLSX ixrac. Müqavilə detal səhifəsi (/contracts/[id]) ayrı mövzudur.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function ContractsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Satış, hüquq və ya əməliyyat üzrə işləyirsiniz"
        goal="Müştəri müqavilələrini bir yerdə toplamaq, statuslarına və bitmə tarixlərinə görə izləmək, yeni müqavilə yaratmaq və hər birinə hesab-faktura, fayl və tarixçə ilə tez baxmaq"
      >
        Səhifəyə <HelpKey>Müqavilələr</HelpKey> bölməsindən çatırsınız. Bütün müqavilələr, teqlər və
        fayllar yalnız sizin təşkilatınıza aiddir. Səhifədə görünən hər şey — statistika kartları,
        status filtrləri və siyahı — eyni siyahıdan oxunur, ona görə müqavilə əlavə edib və ya
        statusunu dəyişdikcə yuxarıdakı saylar dərhal yenilənir.
      </HelpScenario>

      <HelpSection title="Sadə görünüş">
        <p>
          Administrator söndürməyənə qədər təşkilatda müqavilələrin <strong>sadə görünüşü</strong> yanılıdır. Bu
          görünüşdə səhifədə yaratmaq üçün bir düymə var — <HelpKey>Yeni müqavilə</HelpKey>, o, dörd addımlı pəncərə açır.
          Siyahının üstündə dörd rəqəm durur: <strong>Qüvvədədir</strong>, <strong>İmza gözləyir</strong>,{" "}
          <strong>90 gün ərzində bitir</strong> və <strong>Müştərilərin borcu</strong> (hər valyuta ayrıca; onu
          hesab-fakturaları görənlər görür). Saxlanmış görünüşlər, teqlər və ətraflı filtrlər sadə görünüşdə gizlidir.
        </p>
        <p>
          Bölmənin menyusunda bunlar qalır: <strong>Müqavilələr</strong>, <strong>Qarşı tərəflər</strong>,{" "}
          <strong>Şablonlar və bəndlər</strong>, <strong>Müddətlər və öhdəliklər</strong> və <strong>Analitika</strong>;
          administrator <strong>Bizim rekvizitlər</strong>i də görür. Qalan səhifələr tam görünüşdə açılır.
        </p>
        <HelpCallout kind="tip" label="Tam görünüşü necə yandırmalı">
          Administrator siyahının altındakı <HelpKey>Bölmənin görünüşü</HelpKey> düyməsini basır və «Sadə görünüş»ü
          söndürür. Kartın bütün blokları, bütün menyu və mərhələli razılaşdırma zənciri qayıdır. Dəyişəndə heç
          bir məlumat silinmir.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Səhifədə nə var">
        <p>
          Başlıqda <HelpKey>Müqavilələr</HelpKey> adı və altında «Müştəri müqavilələrini idarə et»
          izahı durur. Sağ yuxarıda dörd idarəetmə var: <HelpKey>XLSX İxrac</HelpKey>,{" "}
          <HelpKey>Şablondan yeni</HelpKey> və <HelpKey>Yeni müqavilə</HelpKey> düymələri, üstəlik
          yardım («?») düyməsi. Altda altı statistika kartı sıralanır: <strong>Cəmi</strong>,{" "}
          <strong>Qüvvədədir</strong>, <strong>Ümumi məbləğ</strong>, <strong>Aylıq gəlir</strong>,{" "}
          <strong>Orta məbləğ</strong> və <strong>Tezliklə bitəcək</strong>.
        </p>
        <p>
          Kartların altında status filtr düymələri (yalnız mövcud statuslar göstərilir, hər birində
          say), sağda çeşidləmə açılan siyahısı, «Saxlanmış görünüşlər» zolağı, teq filtri zolağı,{" "}
          <HelpKey>Ətraflı filtrlər</HelpKey> ilə <HelpKey>Teqləri idarə et</HelpKey> düymələri və{" "}
          <HelpKey>AI Axtarış</HelpKey> açarı durur. Ən altda müqavilələrin cədvəli gəlir.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Cəmi">Filtrlərə uyğun gələn bütün müqavilələrin sayı.</HelpDef>
          <HelpDef term="Qüvvədədir">Statusu «Qüvvədədir» və ya «İmzalanıb» olan müqavilələrin sayı.</HelpDef>
          <HelpDef term="Ümumi məbləğ">Qüvvədə olan və imzalanmış müqavilələrin məbləği — hər valyuta üzrə ayrıca: məzənnə yoxdur, valyutalar toplanmır.</HelpDef>
          <HelpDef term="Aylıq gəlir">Qüvvədə olan hər müqavilənin məbləği onun aylarla müddətinə bölünür; yekun hər valyuta üzrə ayrıca verilir.</HelpDef>
          <HelpDef term="Orta məbləğ">Qüvvədə olan müqavilələrin orta məbləği — hər valyuta üzrə ayrıca.</HelpDef>
          <HelpDef term="Tezliklə bitəcək">Yaxın 90 gün ərzində bitəcək (hələ bitməyən) müqavilələrin sayı.</HelpDef>
          <HelpDef term="Status">Müqavilənin dövrü: Qaralama → Razılaşdırılır → Razılaşdırılıb → imzadan sonra Qüvvədədir → Bitib və ya Uzadılıb. Rədd edilib, Ləğv edilib və Xitam verilib statusları da var.</HelpDef>
          <HelpDef term="Teq">Müqavilələri qruplaşdırmaq üçün öz adı və rəngi olan etiket (məs. NDA, Prioritet, Uzadılma).</HelpDef>
          <HelpDef term="Kənarlaşma">Müqavilə bəndinin standartdan fərqi — AI risk qiymətləndirməsi tərəfindən qaldırılan açıq işarə; siyahıda kiçik rəngli nişanla görünür.</HelpDef>
        </dl>
        <p>
          Cədvəldə sütunlar: <strong>Müqavilə №</strong>, <strong>Ad</strong>, <strong>Şirkət</strong>,{" "}
          <strong>Növ</strong>, <strong>Məbləğ</strong>, <strong>Status</strong>, kənarlaşma nişanı,{" "}
          <strong>Bitmə tarixi</strong> və sağda əməliyyat düymələri. Bitməyə 90 gün və az qalmış sətirlər
          narıncı, vaxtı keçmişlər qırmızı rənglə işarələnir. Sətrə klikləməklə tam müqavilə səhifəsinə
          keçirsiniz; sağdakı göz ikonası isə yan paneldə tez baxış açır.
        </p>
        <p>
          Başqa sütunlar — cədvəlin üstündəki <HelpKey>Sütunlar</HelpKey> düyməsi ilə (bölmənin tam görünüşündə): başlanğıc tarixi, imzalanma tarixi, kontakt, sövdələşmə, teqlər və yaradılma tarixi əlavə edilir, artıq olanlar götürülür, sıra dəyişdirilir. Nömrə və ad həmişə birincidir. Seçim itməsin deyə onu görünüş kimi saxlayın.
        </p>
      </HelpSection>

      <HelpSection title="Addım-addım: müqavilələri tap və filtrlə">
        <HelpStep n={1}>
          <p>
            Yalnız bir statusu görmək üçün yuxarıdakı status filtr düymələrindən birini basın (məs.{" "}
            <HelpKey>Qüvvədədir</HelpKey> və ya <HelpKey>İmzalanıb</HelpKey>). Hamısına qayıtmaq üçün{" "}
            <HelpKey>Hamısı</HelpKey> düyməsini seçin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Seçilmiş düymə dolu (vurğulanmış) görünür, cədvəl yalnız həmin statusdakı müqavilələri
            göstərir. Hər düymənin yanındakı mötərizədə həmin statusdakı müqavilə sayı yazılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Bitməyə az qalanları görmək üçün narıncı <HelpKey>90 gündə bitən</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Cədvəl yalnız yaxın 90 gün ərzində bitəcək (hələ bitməyən) müqavilələrə daralır. Bu
            sətirlərdə bitmə tarixi yanında üçbucaq xəbərdarlıq ikonası və qalan günlərin sayı («(12d)»
            kimi) görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Sıranı dəyişmək üçün sağdakı çeşidləmə açılan siyahısından seçim edin:{" "}
            <HelpKey>Ən yenilər</HelpKey>, <HelpKey>Ən köhnələr</HelpKey>, <HelpKey>Məbləğ ↓</HelpKey> / <HelpKey>Məbləğ ↑</HelpKey>,{" "}
            <HelpKey>Bitmə tarixinə görə</HelpKey> və ya <HelpKey>Şirkətə görə</HelpKey>.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Cədvəl seçilmiş qaydaya görə dərhal yenidən sıralanır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Müqavilə adı, nömrəsi, mətni və ya şirkətə görə axtarmaq üçün cədvəlin üstündəki axtarış
            sahəsindən (<HelpKey>Axtarış (ad, nömrə, mətn, şirkət)</HelpKey>) istifadə edin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Yazdıqca cədvəl yalnız uyğun gələn sətirləri saxlayır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: teqlər və ətraflı filtrlər">
        <HelpStep n={1}>
          <p>
            Teq yaratmaq üçün <HelpKey>Teqləri idarə et</HelpKey> düyməsini basın, açılan paneldə yeni
            teqin adını yazın, istəsəniz rəng seçin və <HelpKey>Teq yarat</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Teqləri idarə et» paneli açılır. Yeni teq yaradıldıqdan sonra mövcud teqlər siyahısında
            rəngli nöqtə ilə peyda olur; «Teq yaradıldı» bildirişi çıxır. Hər teqin yanındakı × ilə onu
            silə bilərsiniz.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Müqavilələri teqə görə süzmək üçün teq filtr zolağındakı teq düymələrindən birini basın
            (zolaq yalnız ən azı bir teq varsa görünür).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Seçilmiş teq vurğulanır və cədvəl yalnız həmin teqi daşıyan müqavilələrə daralır. Bir neçə
            teq seçə bilərsiniz; seçimi ləğv etmək üçün zolağın sonundakı <HelpKey>Sıfırla</HelpKey>{" "}
            düyməsini basın.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Daha dəqiq süzgəc üçün <HelpKey>Ətraflı filtrlər</HelpKey> düyməsini basın və açılan paneldə
            məbləğ aralığı (<HelpKey>Min məbləğ</HelpKey>, <HelpKey>Maks məbləğ</HelpKey>), başlama və
            bitmə tarix aralıqları, <HelpKey>Müqavilə növü</HelpKey> seçin, lazımdırsa{" "}
            <HelpKey>Açıq kənarlaşmalar var</HelpKey> qutusunu işarələyin, sonra <HelpKey>Tətbiq et</HelpKey>{" "}
            basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Panel bağlanır və cədvəl seçdiyiniz şərtlərə görə süzülür. Aktiv filtr varsa,{" "}
            <HelpKey>Ətraflı filtrlər</HelpKey> düyməsi vurğulanır və yanında aktiv filtr sayını göstərən
            balaca rəqəm görünür. Hamısını təmizləmək üçün <HelpKey>Sıfırla</HelpKey> basın.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: AI axtarış (mənaya görə axtarış)">
        <HelpStep n={1}>
          <p>
            Açar sözlər yerinə məna ilə axtarmaq üçün ulduz ikonalı <HelpKey>AI Axtarış</HelpKey>{" "}
            açarını basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Bir axtarış paneli açılır. İçində izah («müqavilələri yalnız açar sözlərə görə deyil, məna
            əsasında tapın»), axtarış sahəsi və <HelpKey>Axtar</HelpKey> düyməsi var.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Sahəyə adi dildə sorğu yazın (məs. «Almaniyada məhdudiyyətsiz məsuliyyətli müqavilələr»)
            və <HelpKey>Axtar</HelpKey> basın və ya Enter düyməsinə vurun.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Nəticələr siyahı şəklində gəlir; hər sətirdə müqavilə adı, nömrəsi, statusu və faiz olaraq
            uyğunluq dərəcəsi göstərilir. Sətrə kliklədikdə həmin müqavilənin tez baxış paneli açılır.
            Heç nə tapılmasa «Oxşarlıq həddinin üzərində heç bir müqavilə tapılmadı» yazısı çıxır.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning">
          <p>
            AI axtarışı administrator yandırır: <HelpKey>Parametrlər</HelpKey> → <HelpKey>AI Avtomatlaşdırma</HelpKey>{" "}
            → <strong>Kopaylot</strong> bloku → «Müqavilələr: mənaya görə axtarış». Söndürülü olanda
            panelin altında harada yandırıldığı yazılır. Yeni və ya dəyişdirilmiş müqavilə növbəti
            axtarışda və ya bir saat ərzində axtarışa düşür. Voyage açarı yoxdursa və ya aylıq AI limiti
            bitibsə, axtarış sözlərə görə gedir (adda, nömrədə, şirkətdə və mətndə) — nəticələrin
            üstündə bu yazılır və oxşarlıq faizi göstərilmir.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Addım-addım: VÖEN ilə yeni müqavilə">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı <HelpKey>Yeni müqavilə</HelpKey> düyməsini basın və ya sövdələşmənin «Satış → Müqavilələr»
            bölməsində <HelpKey>Müqavilə hazırla</HelpKey> basın — onda şirkət, məbləğ və valyuta sövdələşmədən gəlir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Dörd addımlı «Yeni müqavilə» pəncərəsi açılır: <strong>Şablon → Tərəflər → Şərtlər → Yoxlama</strong>. Birinci addımda öz
            şablonlarınızdan biri, <strong>hazır şablon</strong> (xidmət, alğı-satqı, mal göndərmə, icarə, podrat,
            borc, məxfilik) və ya <strong>Boş müqavilə</strong> seçilir. Hazır şablonlar Azərbaycan dilində nümunə
            mətnlərdir: yaradıldıqdan sonra istənilən bəndi redaktorda dəyişə bilərsiniz, imzalamazdan əvvəl isə
            mətni oxuyun.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Tərəflər</strong> addımında qarşı tərəfin VÖEN-ini yazıb <HelpKey>Doldur və yoxla</HelpKey> basın.
            Bizim tərəf «Müqavilələr → Bizim rekvizitlər»dən gəlir; doldurulmayıbsa, «Doldur» düyməsi onları elə bu pəncərənin içində açır. Bank hesabını siyahıdan seçin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Vergi reyestrindən ad, hüquqi ünvan və direktor gəlir, CRM isə şirkəti dərhal vergi orqanında yoxlayır: fəaliyyət, ƏDV, riskli siyahı, 12 ayda dəyişikliklər, borc. Bu, qadağa yox, xəbərdarlıqdır — istənilən cavabla müqaviləni davam etdirmək olar. Şirkət CRM-də artıq
            varsa, kartındakı bank rekvizitləri də dolur. Bankı bir dəfə yazıb «Şirkət kartında saxla» qeyd
            etsəniz, növbəti müqavilədə özü dolacaq. Kartın adı heç vaxt dəyişdirilmir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Şərtlər</strong> addımı «Müqavilə haqqında» bloku ilə başlayır: <strong>nömrə</strong> (sıra ilə
            təklif olunur, öz nömrənizi yaza bilərsiniz), <strong>müqavilənin tarixi</strong>,{" "}
            <strong>bitmə tarixi</strong> və <strong>məbləğ ilə valyuta</strong>. Məbləğ sövdələşmədən, müddət şablondan
            gəlir; hamısını dəyişə bilərsiniz. Aşağıda yalnız şablonun öz sahələri qalır (məsələn, predmet, təhvil
            müddəti). Tərəflərin rekvizitləri avtomatik dolur.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «N sahədən M-i doldu» yazısı və boş qalan sahələrin siyahısı. Boş məcburi sahə ilə müqavilə yaradılmır.
            Şablonun mətnində məbləğ göstərilirsə, məbləğ sahəsinin yanında ulduz durur. Qiymət protokolla müəyyən
            edilirsə, məbləği boş saxlamaq olar; müddətsiz müqavilədə bitmə tarixi boş qalır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            <strong>Yoxlama</strong> addımında müqavilənin mətnini oxuyun və <HelpKey>Qaralama kimi yadda saxla</HelpKey>{" "}
            və ya <HelpKey>Razılaşdırmaya göndər</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Mətnin sonunda «Tərəflərin rekvizitləri» bölməsi durur. Müqavilə qaralama kimi yaradılır və kartı
            açılır; «Razılaşdırmaya göndər» seçilibsə, kartda razılaşdırma zəncirini seçmək pəncərəsi özü açılır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: FİN ilə fiziki şəxslə müqavilə">
        <HelpStep n={1}>
          <p>
            «Yeni müqavilə»ni həmişəki kimi açın və ya şəxsin kartından: <HelpKey>Müqavilələr</HelpKey> tabı →{" "}
            <HelpKey>Yeni müqavilə</HelpKey>. Kontaktı olan, şirkəti olmayan sövdələşmə də bu pəncərəni birbaşa fiziki şəxsdə
            açır.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            <strong>Tərəflər</strong> addımında seçim var: <strong>Şirkət (VÖEN)</strong> və ya{" "}
            <strong>Fiziki şəxs (FİN)</strong>. Hazır «Tədarük» şablonu «yalnız şirkətlər üçün» qeydi ilədir: bu,
            şirkətlər arasında müqavilədir. Qalan altı hazır şablon şəxs üçün də yarayır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <HelpKey>Fiziki şəxs</HelpKey> seçin. «CRM-də tap» sahəsinə ad, telefon və ya FİN-i tam — yeddi işarənin
            hamısını — yazın və <HelpKey>Tap</HelpKey> düyməsini basın. Şəxsi seçin — sahələr onun kartından dolacaq.
            CRM-də yoxdursa, sənədə görə yazın: soyad və ad, sənədin növü, FİN, seriya və nömrə, nə vaxt və kim
            tərəfindən verilib, qeydiyyat ünvanı və mobil.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Aşağıda «Müqavilədə şəxs belə adlanacaq» sətri — mətn məhz belə başlayacaq: «fiziki şəxs … (FİN: …,
            şəxsiyyət vəsiqəsi: …, … tarixində … tərəfindən verilib)». Soyad-ad və yeddi latın hərfi və rəqəmdən ibarət
            FİN olmadan irəli keçmək olmur. Əcnəbi pasportunda FİN-i göstərməmək olar — onda nömrə və ölkə.
          </HelpCallout>
          <HelpCallout kind="security" label="Sənəd harada saxlanılır">
            «Kontakt kartında saxla» qeydi ilə sənəd şəxsin kartına şirkətinizin açarı ilə şifrələnmiş halda düşür və
            növbəti müqavilə onu özü doldurur. Siyahılarda və axtarışda FİN-in yalnız son üç işarəsi görünür.
            Müqavilənin mətni isə FİN-i göstərir — şirkətin VÖEN-ini göstərdiyi kimi.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Yoxlama</strong> addımında mətni oxuyun və qaralamanı saxlayın və ya razılaşdırmaya göndərin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Mətnin altında — kontakt kartı ilə nə olacaq və şəxs necə imzalayacaq: keçidlə, kod WhatsApp-da onun
            mobilinə gəlir, və ya kağız üzərində. Öz şablonunuz qarşı tərəfin direktorunu və VÖEN-ini adlandırırsa,
            CRM xəbərdarlıq edəcək: şablonun əvvəlinə <code>{"{{counterparty_intro}}"}</code> sahəsini, rekvizitlərə
            isə <code>{"{{counterparty_fin}}"}</code> qoyun.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: şablondan müqavilə yarat">
        <HelpStep n={1}>
          <p>
            Hazır mətnlə sürətli yaratmaq üçün <HelpKey>Şablondan yeni</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Şablondan yeni» pəncərəsi açılır və yuxarıda <HelpKey>Şablon seçin</HelpKey> açılan siyahısı
            yüklənir. Şablonlar gələnə qədər qısa «Yüklənir…» yazısı görünə bilər.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Açılan siyahıdan bir şablon seçin. Şablonda dəyişənlər varsa, onları doldurun; istəyə bağlı
            olaraq müqavilə nömrəsi, ad, şirkət, sövdələşmə, kontakt, tarixlər, məbləğ və valyuta əlavə
            edin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Şablon seçildikdə «Dəyişənlər» və «Əlavə sahələr» bölmələri görünür. Hər dəyişənin altında
            onun {"{{ad}}"} kodu göstərilir ki, hansını doldurduğunuzu biləsiniz.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Aşağıdakı <HelpKey>Müqavilə yarat</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Müqavilə uğurla yaradıldı» bildirişi çıxır, pəncərə bağlanır və yeni müqavilə siyahıda
            görünür. Tələb olunan dəyişən boş qalıbsa, pəncərənin altında çatışmayan dəyişənləri sadalayan
            qırmızı xəta görünür.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: tez baxış paneli (hesab-faktura, tarixçə, fayllar, PDF)">
        <HelpStep n={1}>
          <p>
            Cədvəldə müqavilə sətrinin sağındakı göz ikonalı (<HelpKey>Tez baxış</HelpKey>) düyməni basın.
            (Bütün sətrə kliklə isə tam müqavilə səhifəsinə keçirsiniz.)
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sağdan yan panel açılır. Yuxarıda müqavilə adı, şirkət, varsa əlaqəli sövdələşmə və kontakt,
            altında status, növ, məbləğ və tarix qutuları, sonra varsa qeydlər göstərilir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Aşağıya doğru sürüşdürün: <strong>Hesab-fakturalar</strong>, <strong>Tarixçə</strong> və{" "}
            fayllar bölmələrinə baxın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hesab-fakturalar bölməsində bu müqaviləyə bağlı hesab-fakturalar (nömrə, məbləğ, status) sıralanır; heç
            nə yoxdursa «Əlaqəli hesab-faktura yoxdur» yazısı görünür. Tarixçə bölməsi hər dəyişikliyi —
            köhnə dəyər üstündən xətlə, yeni dəyər yaşıl rənglə — göstərir. Fayllar bölməsində yükləmə
            düyməsi var; üzərinə gəldikdə hər faylın yanında yüklə və sil ikonaları görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Panelin altındakı düymələrdən istifadə edin: status qaralamadırsa{" "}
            <HelpKey>Razılaşdırmaya göndər</HelpKey>, <HelpKey>PDF yüklə</HelpKey>,{" "}
            <HelpKey>Müqaviləni redaktə et</HelpKey> və ya <HelpKey>Müqaviləni sil</HelpKey>.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            <HelpKey>Razılaşdırmaya göndər</HelpKey> mərhələ qurmaq üçün ayrıca pəncərə açır (hər mərhələnin
            adı mütləqdir, rol isə istəyə bağlı). <HelpKey>PDF yüklə</HelpKey> müqaviləni yeni
            vərəqdə hazırlayır. Redaktə formanı, silmə isə təsdiq pəncərəsini açır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: müqavilələri XLSX kimi ixrac et">
        <HelpStep n={1}>
          <p>
            Əvvəlcə istədiyiniz filtrləri (status, teq, ətraflı filtrlər) tətbiq edin, sonra sağ
            yuxarıdakı <HelpKey>XLSX İxrac</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Brauzer hazırkı filtrlərə uyğun müqavilələrlə bir XLSX faylını yükləyir. Yəni nə görürsünüzsə,
            onu da ixrac edirsiniz. Fayldakı başlıqlar, növlər və statuslar interfeysinizin dilindədir. Siyahını
            administrator və menecer ixrac edə bilər.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Cədvəldəki kiçik rəngli nişan (amber və ya qırmızı dairə içində rəqəm) müqavilədə açıq{" "}
          <strong>kənarlaşmalar</strong> olduğunu bildirir — qırmızı kritik, amber isə adi
          xəbərdarlıqdır. Yalnız belə müqavilələri görmək üçün <HelpKey>Ətraflı filtrlər</HelpKey>{" "}
          panelində <HelpKey>Açıq kənarlaşmalar var</HelpKey> qutusunu işarələyin.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Bütün müqavilələr, teqlər və yüklənmiş fayllar təşkilatınızla məhdudlaşır — başqa təşkilatın
          müqavilələrini görmürsünüz və axtarış, ixrac, hesab-fakturalar da yalnız sizin təşkilatınızın
          məlumatları üzərində işləyir.
        </p>
      </HelpCallout>
    </div>
  )
}
