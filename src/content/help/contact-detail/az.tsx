"use client"

/** The contact's card (/contacts/[id], src/components/person-card) — help article, Azerbaijani. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function ContactdetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Müştəri ilə danışan menecer" goal="Kartı açan kimi bilmək: bu adamla indi nə etmək lazımdır, münasibət necədir və əvvəl nə olub">Kart «Kontaktlar» siyahısından açılır. Burada nə görünürsə, sizin icazələrinizdən asılıdır: başqa bölmənin məlumatı (məsələn, hesablar və ya yazışma) yalnız həmin bölmə sizə açıqdırsa görünür.</HelpScenario>

      <HelpSection title="Kart nədən ibarətdir">
        <dl className="rounded-md border p-3">
          <HelpDef term="Müştərinin yolu">Tünd zolağın aşağısındakı xətt: ilk müraciətdən bu günə qədər əsas dönüşlər. Sonuncu nöqtə bu gün harada olduğunuzu göstərir.</HelpDef>
          <HelpDef term="Əsas addım">Tünd zolaqdakı iri sətir və açıq rəngli düymə: kartın özü seçdiyi ən vacib iş və səbəbi. Növbə belədir: narazı rəy, cavabsız sual, gecikən müraciət, borc, cavabsız təklif, tapşırıq, ad günü. Qalanları altında «Sonra» sırasında durur, onları gözləmədən də basmaq olar.</HelpDef>
          <HelpDef term="0-dan 100-ə bal">Münasibətin necə olduğu. Səbəblər balın yanında yazılıb: səbəb aradan qalxanda bal da qalxır. Müştəri ilə hələ heç nə olmayıbsa, bal yoxdur.</HelpDef>
          <HelpDef term="Zolağın altındakı bloklar">Yazışma, rəylər, pul, təklif, sövdələşmələr, tapşırıqlar, görüşlər, müqavilə, loyallıq. Boş olan göstərilmir, onu «Hələ yoxdur, əlavə edin» sırasından əlavə etmək olar.</HelpDef>
          <HelpDef term="Tarixçə">Zəng, mesaj, satış, ödəniş, görüş və rəylər bir siyahıda. Adam əvvəl lid olubsa, o vaxtın qeydləri də buradadır.</HelpDef>
          <HelpDef term="Əlavə">Aşağıda: müqavilələr, şəxsiyyət sənədi, saytdakı hərəkətlər, son 3 ayın fəallığı, nə təklif etmək olar.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Zəng edin və nəticəni yazın">
        <HelpStep n={1}>
          <p><HelpKey>Zəng et</HelpKey> basın və nömrəni seçin.</p>
          <HelpCallout kind="see" label="Nə olacaq">Zəng telefonunuzdan, şirkətin telefoniyası qoşulubsa brauzerdən və ya stansiyadan gedir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Söhbət bitəndə <HelpKey>Danışdıq</HelpKey> basın, nə razılaşdığınızı seçin və <HelpKey>Yadda saxla</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Söhbət tarixçəyə yazılır, bal yenilənir və kart növbəti işi göstərir. Qeyd yazmaq məcburi deyil.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Götürmədisə, <HelpKey>Götürmədi</HelpKey> basın və nə vaxt yenidən zəng edəcəyinizi seçin.</p>
          <HelpCallout kind="see" label="Nə olacaq">Sizə tapşırıq yaranır və vaxtı çatanda xatırladılır. Bu, söhbət sayılmır: kart zəngi yenə xatırladacaq.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="İşi elə kartda görün">
        <HelpStep n={1}>
          <p>Yazışmada hazır cümləni basın və ya özünüz yazın, sonra <HelpKey>Göndər</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə olacaq">Cavab müştərinin yazdığı kanala gedir. Kanal qəbul etməsə, mətn yerində qalır və səbəbi yazılır. WhatsApp-da 24 saatdan sonra yalnız şablon getdiyi üçün onu «Bütün yazışma»dan göndərin.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sövdələşmənin zolağına basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Mərhələ dəyişir. Satışı bağlayan mərhələ əvvəlcə soruşur. Mərhələnin öz qaydası varsa, nə çatmadığı yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Tapşırığın dairəsinə basın, yaxud yenisini yazıb gününü seçin.</p>
          <HelpCallout kind="see" label="Nə olacaq">Edilmiş tapşırığın üstündən xətt çəkilir, yenidən bassanız geri qayıdır.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Pul blokunda <HelpKey>Ödəniş yaz</HelpKey> və ya <HelpKey>Xatırlat</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Ödəniş hesaba yazılır. «Xatırlat» hesabı müştərinin e-poçtuna yenidən göndərir: ünvanı göndərməzdən əvvəl görürsünüz.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>Görüş üçün günü basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">«Görüşlər»in pəncərəsi həmin günün boş vaxtları ilə açılır, müştəri artıq yazılıb.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Məlumatları düzəldin"><p>Sağ yuxarıda <HelpKey>Redaktə et</HelpKey> basın. Şirkəti axtarıb seçin; belə şirkət yoxdursa, elə orada yaradın. Boş sahələrin yanında, məsələn <HelpKey>Doğum gününü yaz</HelpKey>, həmin pəncərəni açan düymə var.</p></HelpSection>

      <HelpCallout kind="tip"><p>Kartı ilk dəfə açırsınızsa, yuxarıda sağda <HelpKey>Daha çox</HelpKey>, sonra <HelpKey>Necə işləyir?</HelpKey> basın: hissələri bir-bir göstərəcək. Hər blokun adının yanındakı sual işarəsi bu blokun nə olduğunu deyir.</p></HelpCallout>
      <HelpCallout kind="warning"><p>Bal yalnız kartda görünən faktlardan yığılır: rəylər, cavabsız suallar, borc, açıq müraciətlər və son əlaqə. O, süni intellektin rəyi deyil və müştəriyə göndərilmir.</p></HelpCallout>
      <HelpCallout kind="security"><p>Hansı sahəni görəcəyiniz və dəyişəcəyiniz rolunuzdan asılıdır. Şəxsiyyət sənədini tam halda yalnız kontaktları dəyişə bilən görür, qalanlar FİN-in son üç işarəsini görür. Əməkdaşın yazılmış zəngində nə danışıldığını yalnız rəhbər və həmin əməkdaş görür.</p></HelpCallout>
    </div>
  )
}
