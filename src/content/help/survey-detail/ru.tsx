/**
 * Survey card — help article (Russian). The names of buttons and fields are the screen's own words (messages, the module's namespace).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SurveyDetailHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Вы ведёте один опрос"
        goal="Прочитать ответы, поменять вопросы и включить отправку, которая идёт сама"
      >
        Откройте опрос из списка. Сверху цифры за выбранное время, ниже настройки и сами ответы.
      </HelpScenario>

      <HelpSection title="Прочитать ответы">
        <p>В блоке <HelpKey>Последние ответы</HelpKey> у каждого ответа стоят оценка, имя клиента и комментарий. Имя ведёт в карточку клиента, номер тикета — в тикет.</p>
        <p>Имени нет, если человек ответил по общей ссылке и сам не представился.</p>
        <p>Когда в NPS ставят от 0 до 6, администраторы, менеджеры и поддержка сразу получают уведомление и письмо с оценкой и комментарием.</p>
      </HelpSection>

      <HelpSection title="Отправлять самому">
        <HelpStep n={1}>В блоке <HelpKey>Когда отправлять самому</HelpKey> отметьте события: <HelpKey>Когда тикет решён</HelpKey>, <HelpKey>Когда сделка выиграна</HelpKey>, <HelpKey>Когда лид стал сделкой</HelpKey>, <HelpKey>Когда счёт оплачен</HelpKey>.</HelpStep>
        <HelpStep n={2}><HelpKey>Дублировать в SMS</HelpKey> отправит ту же ссылку ещё и в SMS. SMS платные.</HelpStep>
        <HelpStep n={3}>Нажмите <HelpKey>Сохранить</HelpKey>.</HelpStep>
        <HelpCallout kind="tip">Одного человека опрос спрашивает не чаще раза в 90 дней. Про каждый тикет — один раз, даже если тикет открыли снова.</HelpCallout>
      </HelpSection>

      <HelpSection title="Поменять вопросы">
        <p>В блоке <HelpKey>Вопросы</HelpKey> правьте текст, добавляйте вопросы и отмечайте обязательные, потом нажмите <HelpKey>Сохранить вопросы</HelpKey>. Прежние ответы остаются.</p>
      </HelpSection>

      <HelpSection title="Кому не писать">
        <p><HelpKey>Отписки</HelpKey> — те, кто нажал «Отписаться» в письме или ответил STOP на SMS. Адрес или телефон можно добавить самому, если клиент попросил об этом иначе.</p>
      </HelpSection>

      <HelpSection title="Выгрузить">
        <p><HelpKey>Экспорт CSV</HelpKey> сохраняет все ответы таблицей.</p>
      </HelpSection>
    </div>
  )
}
