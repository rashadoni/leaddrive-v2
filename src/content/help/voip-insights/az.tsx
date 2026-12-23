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
          Yuxarıda dövr düymələri var: <HelpKey>Bu gün</HelpKey>, <HelpKey>Son 7 gün</HelpKey>, <HelpKey>Son 30 gün</HelpKey>, <HelpKey>Son 90 gün</HelpKey>. Altında dörd tab: <HelpKey>Diqqət tələb edənlər</HelpKey> (səhifə bununla açılır), <HelpKey>Operatorlar</HelpKey>, <HelpKey>Bütün zənglər</HelpKey> və <HelpKey>Keyfiyyət siyahısı</HelpKey>. Birinci tabda salamlama — neçə zəng təhlil edilib, neçəsinə baxmaq yaxşı olar və nə yaxşı gedib — və altı rəngli göstərici durur. Göstəriciyə klik <strong>məhz onun saydığı zəngləri</strong> açır: siyahının üstündə nəyin göstərildiyi və neçə zəng olduğu yazılır (məsələn, «Şikayət niyyəti · 1 zəng»), telefonda səhifə özü siyahıya enir:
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
            Süzgəc seçin: <HelpKey>Baxılmalı</HelpKey>, <HelpKey>Müştəri haqqında</HelpKey>, <HelpKey>Operator haqqında</HelpKey>, <HelpKey>Yaxşı nümunələr</HelpKey> və ya <HelpKey>Hamısı</HelpKey>.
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
          <HelpDef term="Keyfiyyət siyahısı">Şirkətinizin sualları və hər birinin cavabı — aşağıdakı «Keyfiyyət siyahısı» bölməsinə baxın.</HelpDef>
          <HelpDef term="Söhbət">Mesajlaşma kimi: müştəri solda, operator sağda, hər replika nömrə ilə; siqnalın sitatı mətndə rənglə seçilir. İki cığırla yazılmış zəngdə nömrənin yanında replikanın vaxtı durur: üstünə basın — yazı həmin yerdən səslənəcək.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Keyfiyyət siyahısı">
        <p>
          Hər təhlil olunan zəng şirkətinizin sualları ilə yoxlanır. Cavablar zəngin kartında, «AI-nin qiyməti» ilə söhbətin arasında durur; başlığın yanında nəticə yazılır — məsələn, «5 / 6».
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Bəli">Operator bunu edib. Altında <strong>operatorun öz sözləri</strong> — sitat, kimin dediyi və neçənci replika olduğu. AI-nin sitat göstərə bilmədiyi «bəli» sayılmır.</HelpDef>
          <HelpDef term="Xeyr">Söhbətdə bunun üçün səbəb olub, amma operator etməyib.</HelpDef>
          <HelpDef term="Səbəb olmayıb">Sual bu zəngə aid deyil — məsələn, müştəri narazı olmayıbsa, «Narazılığa anlayışla yanaşdı». Nə xeyrə, nə də ziyana sayılır.</HelpDef>
          <HelpDef term="Cavab yoxdur">AI cavab üçün söz tapmayıb. Rəhbər özü cavablaya bilər; bala təsir etmir. Çox uzun zəngi (160 replikadan çox) AI bütöv oxumur: orada onun «xeyr»i sayılmır və «cavab yoxdur» kimi qalır — görmədiyi hissədə operator bunu edə bilərdi.</HelpDef>
          <HelpDef term="ölçülür">«Müştərinin sözünü kəsmədi» sualına AI yox, səs yazısı cavab verir. Yalnız iki cığırla yazılmış işçi zənglərində; qalanlarında — «Bu zəng üçün ölçülməyib».</HelpDef>
        </dl>
        <HelpStep n={1}>
          <p>
            Rəhbərsinizsə, səhv cavabın yanında <HelpKey>Dəyiş</HelpKey> basın və düzgün cavabı seçin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Cavabın yanında «rəhbər dəyişib» və altında «AI-nin cavabı belə idi: …» yazılır. AI-nin ilkin cavabı silinmir — ona görə AI-nin nə qədər düz cavab verdiyi hesablanır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Bütün cavablara baxdınızsa, siyahının altında <HelpKey>Siyahıya baxdım</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Yoxlayıb: adınız» yazılır. Dəyişmədiyiniz cavablar təsdiqlənmiş sayılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Zəng komandaya göstərməyə dəyərsə, kartın yuxarısında <HelpKey>Nümunə kimi saxla</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Nümunə zəng» nişanı görünür. Belə zəngi bu bölməni açan hər kəs dinləyə bilər və o, «Operatorlar» tabında «Dinləmək üçün» siyahısında çıxır. <HelpKey>Nümunələrdən çıxar</HelpKey> geri qaytarır.
          </HelpCallout>
        </HelpStep>
        <p>
          <strong>Operator razı deyilsə.</strong> Operator öz zənginin cavablarını görür. Səhv saydığı cavabın altında <HelpKey>Razı deyiləm</HelpKey> basır və səbəbini yazır — bir cavaba bir dəfə. Rəhbərə və administratora dərhal bildiriş gəlir — zəng işarəsində və brauzer bildirişi ilə; bildiriş zəngin kartını açır. Etiraz həm də «Operatorlar» tabının yuxarısındakı zolaqda və zəngin kartında görünür. Rəhbər <HelpKey>Qərar ver</HelpKey> basır və ya qəbul edir (düzgün cavabı seçir), ya da rədd edir; operatora bir-iki söz yaza bilər. Etiraz gözlədiyi müddətdə həmin cavabın yanında <HelpKey>Dəyiş</HelpKey> olmur — cavab yalnız qərarla dəyişir. Operator nəticəni həmin cavabın altında görür: «qəbul olunub» və ya «rədd olunub».
        </p>
      </HelpSection>

      <HelpSection title="Suallarınızı yazın">
        <p>
          <HelpKey>Keyfiyyət siyahısı</HelpKey> tabında hər zəng üçün suallarınız durur. Əvvəlcə yeddi sualdan ibarət <strong>hazır siyahı</strong> işləyir: salamlaşma, məsələnin aydınlaşdırılması, söz kəsməmək, narazılığa anlayış, gözlətməzdən əvvəl xəbərdarlıq, konkret növbəti addım, sağollaşma. Onu özünüzə uyğunlaşdırın:
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Sözləri dəyiş">Sualı öz sözlərinizlə yazın — məsələn, «Çatdırılma tarixini dedi». Ölçülən sualın sözləri dəyişmir.</HelpDef>
          <HelpDef term="Yuxarı / Aşağı">Sualların sırası — zəngin kartında da bu sıra ilə görünür.</HelpDef>
          <HelpDef term="Sil">Artıq sualı çıxarın. Silinmiş hazır sualı aşağıdakı düymə ilə geri əlavə etmək olar.</HelpDef>
          <HelpDef term="Sual əlavə et">Öz sualınız. Siyahıda ən çoxu 12 sual olur.</HelpDef>
          <HelpDef term="Yadda saxla">Dəyişikliklər yalnız bu düymədən sonra qüvvəyə minir; <HelpKey>Dəyişiklikləri geri al</HelpKey> yadda saxlanmamışları ləğv edir, <HelpKey>Hazır siyahını qaytar</HelpKey> — ilkin yeddi sualı qaytarır.</HelpDef>
        </dl>
        <p>
          Sağda <strong>AI-nin cavabları nə qədər düz çıxır</strong> kartı var: rəhbərlərin dəyişmədən saxladığı AI cavablarının payı, son 180 gün. 20 yoxlanmış cavabdan sonra görünür — buna görə zəngləri açıb «Siyahıya baxdım» basmaq vacibdir.
        </p>
        <HelpCallout kind="tip">
          <p>
            Yeni siyahı yalnız <strong>bundan sonra</strong> təhlil olunan zənglərə aiddir. Artıq təhlil olunmuş zənglər yoxlandıqları suallarla qalır — köhnə cavablar yeni suallara görə yenidən yazılmır. Siyahını yalnız menecer və administrator dəyişir; digər əməkdaşlar onu oxuya bilir.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Operatorlar: hər kəs öz komandası ilə">
        <p>
          <HelpKey>Operatorlar</HelpKey> tabında seçilmiş dövr üzrə cədvəl durur: hər operator bir sətir, sonda — <strong>Komanda üzrə</strong>. AI operator da ayrıca sətirdir. Sətirlər zəng sayına görə düzülür, bala görə yox. Rəhbər olmayan əməkdaş yalnız öz sətrini və komanda sətrini görür; komanda sətri yalnız ondan başqa ən azı iki operator olanda göstərilir — yoxsa bu, bir həmkarın rəqəmləri olardı.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Keyfiyyət siyahısı">«Bəli» cavablarının payı («bəli» və «xeyr» arasında) və komandadan fərq. Ən azı 5 yoxlanmış zəngdən sonra göstərilir — ondan əvvəl «zəng azdır».</HelpDef>
          <HelpDef term="Çətin zənglər">Müştərinin əvvəldən narazı gəldiyi zənglərin payı. Balın yanında durur ki, çətin növbə aşağı bal kimi oxunmasın.</HelpDef>
          <HelpDef term="Narazı ayrılan">Müştərinin söhbəti narazı bitirdiyi zənglərin payı.</HelpDef>
          <HelpDef term="Xilas edib">Narazı başlayıb razı bitən zənglərin sayı.</HelpDef>
          <HelpDef term="Söz kəsmə / zəng">Bir zəngə düşən söz kəsmələrin orta sayı — yalnız iki cığırla yazılmış zənglər üçün.</HelpDef>
        </dl>
        <p>
          Sətri seçin — sağda operatorun kartı açılır: <strong>Alınır</strong> (komandadan yaxşı olan suallar), <strong>Üzərində işləmək</strong> (ən çox «xeyr» alan suallar və neçə zəngdə), siqnallar (kobud ifadə, məsuliyyəti ötürmə, həllsiz bitən söhbət — neçə zəngdə) və <strong>Dinləmək üçün</strong>: ən çox sualı yerinə yetirilməmiş öz zəngi və rəhbərin saxladığı nümunə zənglər.
        </p>
        <HelpCallout kind="warning">
          <p>
            Müştərinin operatoru təhqir etdiyi zəng bala təsir etmir. Operator dediklərinə və ölçülənlərə görə qiymətləndirilir, səsinin tonuna görə yox. Cədvəl «ən pislərin reytinqi» deyil və heç bir cavabın avtomatik nəticəsi yoxdur: AI təklif edir, qərarı insan verir.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Siqnallar nə deməkdir">
        <dl className="rounded-md border p-3">
          <HelpDef term="Müştəri şikayət edəcəyini dedi">Təcili. Müştəri tənzimləyiciyə, məhkəməyə, rəhbərliyə və ya sosial şəbəkədə şikayət edəcəyini deyib. Zəngdən bir neçə dəqiqə sonra telefoniyası açıq olan menecerlərə və administratorlara bildiriş gəlir.</HelpDef>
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
          İşçilərin <strong>CRM brauzerində</strong> qəbul etdiyi və etdiyi zənglər AI operatorun zəngləri kimi təhlil olunur — administrator <strong>Parametrlər → VoIP</strong> bölməsində <HelpKey>Operatorların danışıqlarını yaz və təhlil et</HelpKey> açarını yandırdıqda. Standart olaraq o söndürülüb və heç bir söhbət yazılmır.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Nə yazılır">Söhbət — iki cığırla: müştəri ayrı, operator ayrı. Buna görə kimin nə dediyi, kimin digəri danışarkən sözə başladığı və harada susulduğu görünür. Söhbətin bir saata qədəri yazılır.</HelpDef>
          <HelpDef term="Zəngdən sonra nə olur">Bir neçə dəqiqəyə yazı replikalarla mətnə çevrilir, daha bir neçə dəqiqəyə zəng təhlil olunur. İş gedərkən kartda «Yazı mətnə çevrilir» yazılır.</HelpDef>
          <HelpDef term="Nə saxlanılır">Dinləmək olan yazı — 90 gün. İki ayrı cığır onlardan mətn alınan kimi silinir.</HelpDef>
          <HelpDef term="Kim dinləyir və oxuyur">Yazını və mətni — komanda rəhbəri, administrator və zəngi aparan əməkdaş. Həmkarlar zəngin olduğunu və ona yazılmış qeydi jurnalda, müştərinin və lidin kartında görür, yazını, mətni və xülasəni isə yox. Nümunə kimi saxlanmış zəngi bu bölməsi açıq olan hər kəs dinləyə bilər.</HelpDef>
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

      <HelpSection title="Həftəlik hesabat rəhbərlərə özü gedir">
        <p>
          <HelpKey>Həftəlik hesabat</HelpKey> bölməsində rəhbər və ya administrator hesabatı bir düymə ilə yandırır. Bundan sonra hər bazar ertəsi saat 9:00-da (şirkətin vaxtı ilə) keçən həftənin hesabatı rəhbərlərin e-poçtuna gəlir. Standart olaraq hesabat söndürülüb.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Məktubda nə var">Neçə zəng təhlil edilib, müştərilər söhbəti necə bitirib, neçəsi narazı ayrılıb, hansı zənglərə baxmaq lazımdır (hər birinin linki ilə), hər operatorun nəticəsi, komandada yaxşı alınan və üzərində işləmək lazım olan. Rəqəmlər bu bölmənin ekranındakı kimi sayılır, yanında əvvəlki həftə göstərilir.</HelpDef>
          <HelpDef term="Kimə gedir">Telefoniya bölməsi açıq olan bütün menecer və administratorlara, ya da yalnız seçdiklərinizə. Digər əməkdaşlara göndərmək olmur: hesabatda hamının nəticəsi var.</HelpDef>
          <HelpDef term="Məktub necə görünür">Sağda keçən həftənin məktubu olduğu kimi göstərilir. <HelpKey>İndi mənə göndər</HelpKey> onu yalnız sizin öz ünvanınıza göndərir.</HelpDef>
          <HelpDef term="Nə yoxdur">Məktubda müştərinin adı, nömrəsi və sözləri yoxdur: məktubu başqasına yönləndirmək asandır. Onları zəngin kartında görürsünüz. Zəng olmayan həftə üçün məktub göndərilmir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="security">
        <p>
          Menecer və administrator komandanın bütün zənglərini, digər əməkdaşlar yalnız öz zənglərini və rəhbərin <strong>nümunə</strong> kimi saxladığı zəngləri görür. «Operatorlar» cədvəlində əməkdaş yalnız öz sətrini və (komandada ondan başqa ən azı iki operator olanda) komandanın ümumi sətrini görür. Siqnala «Düzdür / Səhvdir» qərarını, keyfiyyət siyahısının suallarını və cavabların dəyişdirilməsini yalnız rəhbər edir; kimin qərar verdiyi saxlanılır. Hər şey yalnız sizin təşkilatınızın zəngləri üçündür.
        </p>
      </HelpCallout>
    </div>
  )
}
