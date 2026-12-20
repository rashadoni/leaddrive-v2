"use client"

/**
 * Söhbət analitikası — help article (Azerbaijani). Covers ONLY /voip/insights and the call's card
 * /voip/insights/[id]: the queue of calls that need attention, the signals with their quotes, the course of the
 * conversation and the three shelves. The call journal and the provider's setup are other articles.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function voipinsightsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Komanda rəhbəri və ya keyfiyyətə nəzarət edən əməkdaşsınız"
        goal="Hansı zənglərə baxmaq lazım olduğunu və niyə — hər siqnalın sitatı ilə — görmək, siqnalın düz olub-olmadığına özünüz qərar vermək"
      >
        Bu səhifə zəngləri <strong>özü təhlil edir</strong> və nəticəni sayğaclarla yox, <strong>növbə</strong> ilə göstərir: hansı zəng diqqətinizi tələb edir, orada nə baş verib və hansı sözlər deyilib. Burada zəng edilmir və provayder qurulmur. <strong>AI operatorun qəbul etdiyi zənglər</strong> və <strong>işçilərinizin CRM brauzerindəki zəngləri</strong> təhlil olunur — administrator onların yazılmasını yandırdıqda (aşağıda «İşçilərinizin zəngləri» bölməsi). Bölmə <strong>istənilən şirkət üçündür</strong> — mağaza, klinika, salon, distribütor, bank: müştəri ilə telefonla danışan hər kəs üçün siqnallar eynidir.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>
          Yuxarıda dövr düymələri var: <HelpKey>Bu gün</HelpKey>, <HelpKey>Son 7 gün</HelpKey>, <HelpKey>Son 30 gün</HelpKey>, <HelpKey>Son 90 gün</HelpKey>. Altında iki tab: <HelpKey>Diqqət tələb edənlər</HelpKey> (səhifə bununla açılır) və <HelpKey>Bütün zənglər</HelpKey>. Birinci tabda salamlama — neçə zəng təhlil edilib, neçəsinə baxmaq yaxşı olar və nə yaxşı gedib — və altı rəngli göstərici durur. Göstəriciyə klik <strong>məhz onun saydığı zəngləri</strong> açır: siyahının üstündə nəyin göstərildiyi və neçə zəng olduğu yazılır (məsələn, «Şikayət niyyəti · 1 zəng»), telefonda səhifə özü siyahıya enir:
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Təhlil edilib">Mətni olan zənglərin neçə faizi təhlil olunub. Zəng bitəndən bir neçə dəqiqə sonra təhlil özü başlayır.</HelpDef>
          <HelpDef term="Diqqət tələb edir">Hələ qərar verilməmiş «Təcili» və ya «Diqqət» siqnalı olan zənglərin sayı; altında — neçəsi təcilidir.</HelpDef>
          <HelpDef term="Müştəri narazı ayrıldı">Müştərinin söhbəti narazı bitirdiyi zənglər.</HelpDef>
          <HelpDef term="Xilas edilən zənglər">Müştəri narazı başlayıb, razı bitirib — öyrənmək üçün nümunə.</HelpDef>
          <HelpDef term="Şikayət niyyəti">Müştəri şikayət edəcəyini deyib (tənzimləyiciyə, rəhbərliyə, sosial şəbəkədə).</HelpDef>
          <HelpDef term="Operatorun davranışı">Operatorun <strong>sözlərinə görə</strong> qeyd edilən zənglər: kobud ifadə, məsuliyyəti ötürmə, həllsiz bitən söhbət.</HelpDef>
        </dl>
        <p>
          Sağda iki kart var. <strong>AI nə qədər düz tapır</strong> — hər siqnal növü üzrə sizin təsdiqlədiyiniz pay (bir növ üzrə 5 yoxlamadan sonra görünür). <strong>Necə işləyir?</strong> — təhlilin əməl etdiyi qaydalar.
        </p>
      </HelpSection>

      <HelpSection title="Addım-addım: növbəni işləyin">
        <HelpStep n={1}>
          <p>
            Süzgəc seçin: <HelpKey>Baxılmalı</HelpKey>, <HelpKey>Müştərilər</HelpKey>, <HelpKey>Operatorlar</HelpKey>, <HelpKey>Yaxşı nümunələr</HelpKey> və ya <HelpKey>Hamısı</HelpKey>.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər zəng bir kartdır: solda müştərinin sonda necə qaldığını göstərən üz, nişan (Təcili, Diqqət, Məlumat üçün, Yaxşı nümunə), müştərinin əhvalı «əvvəl → son», siqnalın adı, müştəri, müddət, vaxt, operator və <strong>sitat</strong> — mesajlaşmadakı kimi, kimin dediyi və neçənci replika olduğu ilə. Zəngdə başqa siqnallar da varsa, altında kiçik nişanlarla göstərilir. Təcili zənglər yuxarıdadır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Sitatı oxuyun və «AI düz tapıb?» sualına cavab verin: <HelpKey>Düzdür</HelpKey> və ya <HelpKey>Səhvdir</HelpKey>.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Düymələrin yerində «Təsdiqlənib» və ya «Səhv kimi qeyd edilib» yazısı və <HelpKey>Geri qaytar</HelpKey> görünür. «Səhvdir» kimi qeyd edilən siqnal bütün saylardan çıxır. Bu düymələri yalnız rəhbər (menecer və administrator) görür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Təfərrüat üçün <HelpKey>Zəngi aç</HelpKey> basın və ya siqnalın adına klikləyin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Zəngin kartı açılır — aşağıdakı bölməyə baxın.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Siyahıya qayıtmadan davam edin: kartın yuxarısında və söhbətin altında <HelpKey>Növbəti zəng</HelpKey> var.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Yanında siyahıdakı yeriniz yazılır — «Siyahıda 3 / 12»; <HelpKey>Əvvəlki</HelpKey> bir zəng geri aparır. Sonuncu zəngdə <HelpKey>Siyahıya qayıt</HelpKey> görünür. Geri qayıdanda siyahı seçdiyiniz dövr və süzgəclə açılır və baxdığınız zəng bir anlıq çərçivə ilə seçilir.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Zəngin kartı">
        <p>
          Kartın yuxarısında müştəri, istiqamət, vaxt, müddət, operator, söhbətin necə bitdiyi və qısa məzmun durur; səs yazısı varsa, onu dinləmək olar. «Niyə buradadır» zolağı zəngin növbəyə nə üçün düşdüyünü bir sətirdə deyir. Sonra:
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Söhbətin gedişi">Xətt müştərinin <strong>sözlərinə görə</strong> əhvalını göstərir, en — nə qədər danışıldığını. Nömrəli nöqtələr dönüş nöqtələridir: əhval harada dəyişib və <strong>bundan əvvəl operator nə deyib</strong>. Nöqtəyə klik söhbətin həmin yerinə aparır. Bu, baş verəndir — sübut olunmuş səbəb deyil.</HelpDef>
          <HelpDef term="Ölçülüb">Hesablanıb, fikir deyil: danışıq payı, söz və replika sayı, operatorun ən uzun replikası. İki cığırla yazılmış işçi zəngində yazının özündən də: hər kəsin danışıq vaxtı, birinin digəri danışarkən neçə dəfə sözə başlaması, ən uzun sükut və operatorun cavaba nə qədər sonra başlaması.</HelpDef>
          <HelpDef term="Deyilib">Söhbətdə səslənənlər, hər biri sitatı ilə: şikayət niyyəti, rəhbəri istəmə, getmək istəyi, təkrar müraciət, kobud ifadə və s.</HelpDef>
          <HelpDef term="AI-nin qiyməti">Fikirdir və siz dəyişə bilərsiniz: müştərinin əhvalı, söhbətin necə bitdiyi, operatorun yaxşı etdikləri (anlayış, məsuliyyət, konkret növbəti addım) və əminlik səviyyəsi.</HelpDef>
          <HelpDef term="Söhbət">Mesajlaşma kimi: müştəri solda, operator sağda, hər replika nömrə ilə; siqnalın sitatı mətndə rənglə seçilir. İki cığırla yazılmış zəngdə nömrənin yanında replikanın vaxtı durur: üstünə basın — yazı həmin yerdən səslənəcək.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Siqnallar nə deməkdir">
        <dl className="rounded-md border p-3">
          <HelpDef term="Müştəri şikayət edəcəyini dedi">Təcili. Müştəri tənzimləyiciyə, məhkəməyə, rəhbərliyə və ya sosial şəbəkədə şikayət edəcəyini deyib.</HelpDef>
          <HelpDef term="Müştəri söhbəti narazı bitirdi">Söhbətin sonunda müştərinin əhvalı mənfidir; çox narazıdırsa — təcili.</HelpDef>
          <HelpDef term="Müştəri rəhbəri və ya başqa əməkdaşı istədi">Müştəri danışdığı şəxsin əvəzinə başqasını tələb edib.</HelpDef>
          <HelpDef term="Müştəri getmək istədiyini dedi">Sifarişdən və ya xidmətdən imtina, rəqibə keçmək, hesabı bağlamaq.</HelpDef>
          <HelpDef term="Təkrar müraciət">Müştəri bu məsələ ilə əvvəl də müraciət etdiyini deyib.</HelpDef>
          <HelpDef term="Müştəri operatoru təhqir etdi və ya hədələdi">Bu, operatora qarşı qeyd deyil — onu dəstəkləmək üçün səbəbdir.</HelpDef>
          <HelpDef term="Operator kobud və ya kəskin danışdı">Təcili. Yalnız deyilən sözlərə görə — səsin tonuna görə yox.</HelpDef>
          <HelpDef term="Operator müştərinin problemini başqasının üstünə atdı">«Bu bizlik deyil», «başqa yerə zəng edin» kimi ifadələr.</HelpDef>
          <HelpDef term="Söhbət həllsiz və növbəti addımsız bitdi">Müştərinin xahişi olub, amma nə həll, nə də növbəti addım deyilib.</HelpDef>
          <HelpDef term="Operator tez-tez müştərinin sözünü kəsib">Diqqət. Yazıdan ölçülüb: operator dörd dəfə və daha çox, həm də iki dəqiqədə bir dəfədən tez-tez, müştəri hələ danışarkən sözə başlayıb. Qısa «hə», «bəli» söz kəsmə sayılmır. Sitat əvəzinə — say və yazıdakı yer.</HelpDef>
          <HelpDef term="Söhbətdə uzun sükut olub">Məlumat üçün. İyirmi saniyə və daha çox heç kim danışmayıb. Bu qiymət deyil, baxmaq üçün səbəbdir: operator nəyisə yoxlaya bilərdi.</HelpDef>
          <HelpDef term="Narazı başladı — razı bitdi">Yaxşı nümunə: komandaya göstərmək üçün.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="İşçilərinizin zəngləri">
        <p>
          İşçilərin <strong>CRM brauzerində</strong> qəbul etdiyi və etdiyi zənglər AI operatorun zəngləri kimi təhlil olunur — administrator <strong>Ayarlar → VoIP</strong> bölməsində <HelpKey>Operatorların danışıqlarını yaz və təhlil et</HelpKey> açarını yandırdıqda. Standart olaraq o söndürülüb və heç bir söhbət yazılmır.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Nə yazılır">Söhbət — iki cığırla: müştəri ayrı, operator ayrı. Buna görə kimin nə dediyi, kimin digəri danışarkən sözə başladığı və harada susulduğu görünür. Söhbətin bir saata qədəri yazılır.</HelpDef>
          <HelpDef term="Zəngdən sonra nə olur">Bir neçə dəqiqəyə yazı replikalarla mətnə çevrilir, daha bir neçə dəqiqəyə zəng təhlil olunur. İş gedərkən kartda «Yazı mətnə çevrilir» yazılır.</HelpDef>
          <HelpDef term="Nə saxlanılır">Dinləmək olan yazı — 90 gün. İki ayrı cığır onlardan mətn alınan kimi silinir.</HelpDef>
          <HelpDef term="Hansı zənglər bura düşmür">CRM brauzerində qəbul edilməyən (masaüstü telefonda və ya başqa provayderdə) zənglər və açar yandırılmazdan əvvəl edilən zənglər.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="warning">
        <p>
          CRM zəngin yazıldığını zəng zamanı özü bildirmir. Müştəriləri və işçiləri yazı barədə xəbərdar etmək şirkətinizin öhdəliyidir: açarı yandırmazdan əvvəl bunu edin.
        </p>
      </HelpCallout>

      <HelpCallout kind="tip">
        <p>
          Müştəri cəmi bir neçə söz deyibsə, zəng «Qiymətləndirmək üçün az danışılıb» kimi qeyd olunur. Bu aşağı qiymət deyil — belə söhbətə görə nəticə çıxarılmır. Boş növbə də normaldır: «Hər şey qaydasındadır» — seçilmiş dövrdə baxılmalı zəng yoxdur. Səhifə açıq olanda yeni təhlil edilmiş zəngləri özü yoxlayır: saylar yenilənir, siyahı isə əlinizin altında yerindən tərpənmir — üstündə <HelpKey>1 yeni zəng — göstər</HelpKey> düyməsi görünür.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Sükut və söz kəsmələr yalnız iki cığırla yazılmış işçi zənglərində ölçülür; AI operatorun zənglərində bu rəqəmlər yoxdur və ekran onları göstərmir. Danışıq sürəti hələ ölçülmür. İşçi zənginin mətnini nitq tanıma hazırlayır və o, səhv eşidə bilər — buna görə yanında həmişə yazı var. Təhlil süni intellektin oxumasıdır və səhv edə bilər — buna görə hər siqnalın sitatı var və son qərar sizindir. Sitatı zəngin mətnində tapılmayan siqnal sizə göstərilmir.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Menecer və administrator komandanın bütün zənglərini, digər əməkdaşlar yalnız öz zənglərini görür. Siqnala «Düzdür / Səhvdir» qərarını yalnız rəhbər verir və kimin qərar verdiyi saxlanılır. Hər şey yalnız sizin təşkilatınızın zəngləri üçündür.
        </p>
      </HelpCallout>
    </div>
  )
}
