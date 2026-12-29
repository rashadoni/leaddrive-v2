"use client"

/** KPI Arena — help article (Azerbaijani): what the page shows and what a percent is made of (2026-12-29). */
import { HelpCallout, HelpDef, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LeaderboardHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona={"Siz insanlara rəhbərlik edirsiniz və ya hədəfə necə getdiyinizi özünüz görmək istəyirsiniz"} goal={"Kimin hədəfə yaxın olduğunu, kimin irəlilədiyini, kimə kömək lazım olduğunu görmək və faizin arxasındakı işi açmaq"}>{"Səhifə yalnız göstərir, burada heç nə doldurulmur. Rəhbər bütün şöbələri görür, qalanları öz şöbəsini. Səhifə açıq olduqca rəqəmlər özü yenilənir."}</HelpScenario>

      <HelpSection title={"Səhifədə nə var"}>
        <dl className="rounded-md border p-3">
          <HelpDef term={"Şöbələr"}>{"Satış, sahə agentləri, dəstək, layihələr, tapşırıqlar. Düymənin üstündə kimin öndə olduğu yazılıb."}</HelpDef>
          <HelpDef term={"Həftə, ay, rüb, il"}>{"Faiz seçilən günlər üçün, şirkətinizin saatı ilə hesablanır. Neçə gün qaldığı da yazılır."}</HelpDef>
          <HelpDef term={"Səhifənin yuxarısı"}>{"Kim öndədir, keçən dövrdən bəri ən çox kim irəliləyib, kimə kömək lazımdır."}</HelpDef>
          <HelpDef term={"Yarış"}>{"Hamı damalı xəttə doğru gedir, bu xətt 100%-dir. Qırıq xətt adamın keçən dövrdəki yeridir."}</HelpDef>
          <HelpDef term={"Qabarcıqlar"}>{"Həmin adamlar, həmin faizlər: qabarcıq nə qədər böyükdürsə, hədəf o qədər yaxındır."}</HelpDef>
          <HelpDef term={"Canlı qabarcıqlar"}>{"Qabarcıqlar üzür, siçanla çəkmək olar: nə qədər böyük və yuxarıdadırsa, hədəf o qədər yaxındır."}</HelpDef>
          <HelpDef term={"Yer vermək hələ tezdir"}>{"Ölçməyə hələ rəqəmi olmayanlar və səbəbi. Bu, sıfır deyil."}</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title={"Bir adama necə baxmaq olar"}>
        <HelpStep n={1}>
          <p>{"Şöbəni və dövrü seçin."}</p>
          <HelpCallout kind="see" label={"Nə görəcəksiniz"}>{"Adamlar yerlərinə düzülür: faizi yüksək olan yuxarıdadır."}</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>{"Adama basın."}</p>
          <HelpCallout kind="see" label={"Nə görəcəksiniz"}>{"Sağda onun kartı açılır: faizi, yeri, keçən dövrdən fərqi."}</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>{"«Bu faiz haradan gəlir?» hissəsini oxuyun."}</p>
          <HelpCallout kind="see" label={"Nə görəcəksiniz"}>{"Hər hissənin öz zolağı var: neçədən neçəsi görülüb. Tələb olunmayan iş faizə təsir etmir."}</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>{"İşlərin siyahısına qədər sürüşdürün."}</p>
          <HelpCallout kind="see" label={"Nə görəcəksiniz"}>{"Gecikən işlər birinci durur. Sətrə basın, qeydin özü açılacaq."}</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title={"Faiz nədən yığılır"}>
        <dl className="rounded-md border p-3">
          <HelpDef term={"Satış"}>{"Qazanılan sövdələşmələr həmin günlərin planı ilə tutuşdurulur: ayın planı rüblük planın üçdə biridir. Sövdələşmə qazanıldığı gün sayılır. Plan «Satış planları» səhifəsində yazılır."}</HelpDef>
          <HelpDef term={"Sahə agentləri"}>{"Marşrut üzrə vizitlər, vaxtında bitən tapşırıqlar, qəbul edilən fotolar. Payları administrator təyin edir."}</HelpDef>
          <HelpDef term={"Dəstək"}>{"Söz verilən vaxtda həll olunan müraciətlər."}</HelpDef>
          <HelpDef term={"Layihələr və tapşırıqlar"}>{"Vaxtında bitənlər. Gecikən və hələ açıq olan iş faizi azaldır."}</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip">{"Vaxtında görülən bir tapşırıq hələ birinci yer deyil: yer ən azı üç işdən sonra verilir. Faizi eyni olanlar eyni yeri bölüşür."}</HelpCallout>
      <HelpCallout kind="warning">{"Payları və statusların həddlərini administrator «Tənzimləmələr → KPI Arena tənzimi» səhifəsində dəyişir."}</HelpCallout>
    </div>
  )
}
