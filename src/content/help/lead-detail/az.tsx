"use client"

/** The lead's card (/leads/[id], src/components/person-card/lead-card.tsx) — help article, Azerbaijani. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LeadDetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Yeni müraciətlərlə işləyən satıcı" goal="Kartı açan kimi görmək: indi nə etmək lazımdır, lid nə istəyir və nə vaxt sövdələşməyə çevrilməlidir">Kart «Lidlər» siyahısından açılır. Sizə açıq olmayan bölmənin məlumatı (məsələn, yazışma və ya görüşlər) kartda görünmür.</HelpScenario>

      <HelpSection title="Kart nədən ibarətdir">
        <dl className="rounded-md border p-3">
          <HelpDef term="Lidin mərhələsi">Adın altındakı xətt: Yeni, Danışılıb, Uyğundur, Sövdələşmə. Mərhələnin üstünə basanda dəyişir.</HelpDef>
          <HelpDef term="Əsas addım">Kart lidin öz yolunu izləyir: cavab yaz, zəng et, görüş təyin et, sövdələşməyə çevir, sövdələşməni aç. Qalan işlər «Sonra» sırasında durur.</HelpDef>
          <HelpDef term="Bal">Lid almağa nə qədər yaxındır. Yanında balı ən çox qaldıran və endirən tərəflər yazılıb. Bal hələ hesablanmayıbsa, rəqəm yoxdur.</HelpDef>
          <HelpDef term="Nə istəyir">Müraciətdə yazılan maraq, gözlənilən məbləğ, prioritet və sizin qeydiniz.</HelpDef>
          <HelpDef term="Tarixçə">Forma, zənglər, mesajlar, qeydlər və tapşırıqlar bir siyahıda. Lid sövdələşməyə çevriləndə tarixçə kontakta da keçir.</HelpDef>
          <HelpDef term="Əlavə">Aşağıda: zənglərin təhlili, balın tərkibi, Da Vinci-nin mətni, tapşırıqları və əhval təhlili.</HelpDef>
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
          <p>Yazışmada cavabınızı yazın və <HelpKey>Göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Cavab lidin yazdığı kanala gedir. Kanal qəbul etməsə, mətn yerində qalır və səbəbi yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>«Nə istəyir» blokunda qeydi dəyişin və <HelpKey>Yadda saxla</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Qeyd lidin özündə saxlanılır, onu bütün komanda görür.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Görüş üçün günün üstünə basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Həmin günün boş vaxtları ilə «Görüşlər» pəncərəsi açılır, lid artıq seçilib.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip"><p>İşə yaramayan lidi silməyin: <HelpKey>Daha çox</HelpKey> → <HelpKey>İtirilmiş kimi işarələ</HelpKey>. Lid siyahıda qalır, amma iş təklif olunmur; mərhələsini dəyişsəniz, qayıdacaq.</p></HelpCallout>
      <HelpCallout kind="tip"><p>Kartı ilk dəfə açmısınızsa, <HelpKey>Necə işləyir?</HelpKey> basın: hissələri növbə ilə göstərəcək.</p></HelpCallout>
      <HelpCallout kind="security"><p>Lidi başqa satıcıya yalnız menecer və administrator verə bilər. Əməkdaşın yazılmış zəngində nə deyildiyini yalnız rəhbər və həmin əməkdaş görür.</p></HelpCallout>
    </div>
  )
}
