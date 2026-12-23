/**
 * Events — help article (Russian). The names of buttons and fields are the screen's own words (messages, the module's namespace).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function EventsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Вы организуете конференции, вебинары или встречи с клиентами"
        goal="Создать мероприятие, собрать гостей и увидеть, чем оно закончилось"
      >
        Страница открывается из меню «Маркетинг». Две вкладки: <HelpKey>Список</HelpKey> и <HelpKey>Аналитика</HelpKey>.
      </HelpScenario>

      <HelpSection title="Создать мероприятие">
        <HelpStep n={1}>Нажмите <HelpKey>Новое мероприятие</HelpKey>. В окне три шага.</HelpStep>
        <HelpStep n={2}><HelpKey>Основная информация</HelpKey>: название, описание, тип и статус. Описание увидят гости: оно стоит в приглашении и на странице записи.</HelpStep>
        <HelpStep n={3}><HelpKey>Место и время</HelpKey>: начало и конец, адрес или ссылка на онлайн-встречу, <HelpKey>Сколько мест</HelpKey>. Пустое поле мест — без ограничения.</HelpStep>
        <HelpStep n={4}><HelpKey>Бюджет и теги</HelpKey>: бюджет, ожидаемый доход и теги. Нажмите <HelpKey>Создать</HelpKey>.</HelpStep>
        <HelpCallout kind="tip">Время вы пишете по своим часам. Гости в письме и на странице записи видят его по часам вашей компании.</HelpCallout>
      </HelpSection>

      <HelpSection title="Найти мероприятие">
        <p>Кнопки со статусами и поиск по названию оставляют в списке нужное. Нажмите на карточку, чтобы открыть мероприятие: гости, приглашения и деньги — там.</p>
      </HelpSection>

      <HelpSection title="Как прошли мероприятия">
        <p>Вкладка <HelpKey>Аналитика</HelpKey> считает только ваши данные за 90 дней, год или всё время.</p>
        <p><HelpKey>Записались</HelpKey> — кто записался. <HelpKey>Пришли</HelpKey> — кого вы отметили пришедшим. Если никого не отметили, вместо цифры стоит прочерк.</p>
        <p><HelpKey>Результат</HelpKey> — сколько мероприятие принесло минус сколько потрачено. Обе суммы вы вписываете в самом мероприятии после того, как оно прошло.</p>
      </HelpSection>

      <HelpSection title="Кто что может">
        <p>Создавать и менять мероприятия могут администратор и менеджер, удалять — администратор. Остальные видят их без кнопок, которые им недоступны.</p>
      </HelpSection>
    </div>
  )
}
