"use client"

/** The lead's card (/leads/[id], src/components/person-card/lead-card.tsx) — help article, Azerbaijani. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LeadDetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Yeni müraciətlərlə işləyən satıcı" goal="Kartı açan kimi görmək: indi nə etmək lazımdır, lid nə istəyir və nə vaxt sövdələşməyə çevrilməlidir">Kart «Lidlər» siyahısından açılır. Sizə açıq olmayan bölmənin məlumatı (məsələn, yazışma və ya görüşlər) kartda görünmür.</HelpScenario>

      <HelpSection title="Kart nədən ibarətdir">
        <dl className="rounded-md border p-3">
          <HelpDef term="Tünd zolaq">Lid kimdir, nə qədər gözləyir və öz sözləri ilə nə yazıb. Bir əsas düymə var: cavab yaz, zəng et, görüş təyin et, sövdələşməyə çevir və ya sövdələşməni aç.</HelpDef>
          <HelpDef term="Lidin mərhələsi">Zolağın altındakı oxlar: Yeni, Danışılıb, Uyğundur, Sövdələşmə. Oxun üstünə basanda mərhələ dəyişir.</HelpDef>
          <HelpDef term="Bal">Lid almağa nə qədər yaxındır. «Niyə?» düyməsi səbəbləri göstərir: hər lidə 30 bal verilir, telefon, söhbət, pul və müraciətin təzəliyi bu bala əlavə edir və ya ondan çıxır. Bal hələ hesablanmayıbsa, rəqəm yoxdur.</HelpDef>
          <HelpDef term="Altı blok">Nə istəyir, balın səbəbləri, tapşırıqlar, yazışma, görüş və Da Vinci-nin köməyi. Sizə açıq olmayan bölmənin bloku görünmür.</HelpDef>
          <HelpDef term="Məlumat zolağı">Məsul, şirkət, haradan gəlib, nə vaxtdan bazadadır və satış zəngi icazəsi.</HelpDef>
          <HelpDef term="Tarixçə">Forma, zənglər, mesajlar, qeydlər və tapşırıqlar bir siyahıda. Lid sövdələşməyə çevriləndə tarixçə kontakta da keçir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Zəng etmək və nəticəni yazmaq">
        <HelpStep n={1}>
          <p><HelpKey>Zəng et</HelpKey> basın və necə zəng edəcəyinizi seçin.</p>
          <HelpCallout kind="see" label="Nə olacaq">Zəng telefonunuzdan gedir. Şirkətdə telefoniya qoşulubsa, brauzerdən, stansiyadan və ya AI ilə də zəng etmək olur.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Söhbətdən sonra <HelpKey>Danışdıq</HelpKey> basın, nəticəni seçin və <HelpKey>Yadda saxla</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Söhbət tarixçəyə yazılır, yeni lid «Danışılıb» mərhələsinə keçir. Nəticəni məsul satıcı və ya menecer seçibsə, satış hesabatına da düşür.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Götürmədisə, <HelpKey>Götürmədi</HelpKey> basın və nə vaxt yenidən zəng edəcəyinizi seçin.</p>
          <HelpCallout kind="see" label="Nə olacaq">Tapşırıq yaranır və vaxtı çatanda xatırladılır. Mərhələ dəyişmir: kart zəngi yenə təklif edəcək.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Sövdələşməyə çevirmək">
        <HelpStep n={1}>
          <p>«Sövdələşmə» mərhələsinə və ya <HelpKey>Sövdələşməyə çevir</HelpKey> düyməsinə basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Pəncərə açılır: sövdələşmənin adı, məbləği və şirkəti artıq doldurulub. Şirkət yoxdursa, elə orada yaradılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Yoxlayın və təsdiqləyin.</p>
          <HelpCallout kind="see" label="Nə olacaq">Kontakt və sövdələşmə yaranır, sövdələşmə açılır. Lidin zəngləri, mesajları və qeydləri kontaktın kartında da görünür.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Kartdan çıxmadan işləmək">
        <HelpStep n={1}>
          <p>«Nə istəyir» blokunda məbləği yazın, prioriteti seçin, qeydinizi əlavə edin və <HelpKey>Yadda saxla</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Məbləğ xanadan çıxanda, prioritet basanda özü yadda qalır. Qeyd lidin özündə saxlanılır, onu bütün komanda görür.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Yazışma yoxdursa, hazır mətni seçin və <HelpKey>WhatsApp-da aç</HelpKey> və ya <HelpKey>E-poçt yaz</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Mətn sizin WhatsApp-da və ya poçtunuzda açılır, göndər düyməsini özünüz basırsınız. Lid özü yazıbsa, cavab elə blokdan onun yazdığı kanala gedir; kanal qəbul etməsə, mətn yerində qalır və səbəbi yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Görüş üçün günü, sonra boş saatı seçin və <HelpKey>təyin et</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Görüş lidin adına yazılır və «Görüşlər» bölməsində də görünür. Aparıcını, əlavələri və qeydi seçmək üçün <HelpKey>Ətraflı seçim</HelpKey> basın.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Balı Da Vinci-yə yoxlatmaq üçün <HelpKey>Da Vinci ilə yenidən hesabla</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Da Vinci müraciəti oxuyur, balı, satış ehtimalını və səbəbini yazır. Lid dəyişməyincə bu bal qalır.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>«Da Vinci kömək etsin» blokunda birini seçin: məktub, tapşırıqlar, zənglərin təhlili, əhval və ya rəy.</p>
          <HelpCallout kind="see" label="Nə olacaq">Seçdiyiniz aşağıda açılır. Siz göndərməsəniz və ya yaratmasanız, heç nə özü getmir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip"><p>İşə yaramayan lidi silməyin: <HelpKey>Daha çox</HelpKey> → <HelpKey>İtirilmiş kimi işarələ</HelpKey>. Lid siyahıda qalır, amma iş təklif olunmur; mərhələsini dəyişsəniz, qayıdacaq.</p></HelpCallout>
      <HelpCallout kind="tip"><p>Kartı ilk dəfə açmısınızsa, <HelpKey>Daha çox</HelpKey> → <HelpKey>Necə işləyir?</HelpKey> basın: hissələri növbə ilə göstərəcək.</p></HelpCallout>
      <HelpCallout kind="security"><p>Lidi başqa satıcıya yalnız menecer və administrator verə bilər. Əməkdaşın yazılmış zəngində nə deyildiyini yalnız rəhbər və həmin əməkdaş görür.</p></HelpCallout>
    </div>
  )
}
