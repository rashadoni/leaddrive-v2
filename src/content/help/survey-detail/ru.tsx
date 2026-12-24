"use client"

/** The answers of a survey (/surveys/[id], src/components/surveys/survey-results.tsx) — help article, Russian. The names of buttons are the screen's own words. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SurveyDetailHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Сотрудник, который собирает отзывы клиентов" goal="Увидеть, кто недоволен, сразу позвонить и понять, о чём говорят ответы">Откройте опрос из списка. Сверху написано, что сделать сейчас, ниже цифры и каждый ответ отдельно.</HelpScenario>

      <HelpSection title="Что на странице">
        <dl className="rounded-md border p-3">
          <HelpDef term="Главное сейчас">Сколько клиентов поставили низкую оценку и ещё не дождались звонка. Считаются ответы за последние 45 дней; если с клиентом уже поговорили, он из очереди уходит.</HelpDef>
          <HelpDef term="Настроение клиентов">Все оценки одним числом. Для вопроса о рекомендации это доля довольных минус доля недовольных (NPS), для остальных опросов средняя оценка.</HelpDef>
          <HelpDef term="Кто сколько поставил">Сколько человек поставили каждую оценку.</HelpDef>
          <HelpDef term="О чём говорят">Слова, которые встретились в отзывах хотя бы у двух человек: зелёное довольные, красное недовольные.</HelpDef>
          <HelpDef term="Сколько ответили">Скольким отправили опрос и сколько ответили.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Позвонить недовольному клиенту">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Начать с первого</HelpKey> или <HelpKey>Позвонить</HelpKey> под ответом.</p>
          <HelpCallout kind="see" label="Что будет">Откроется номер клиента. Звонок идёт с вашего телефона, а если подключена телефония, то и из браузера.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>После разговора нажмите <HelpKey>Поговорили</HelpKey>, выберите результат и сохраните.</p>
          <HelpCallout kind="see" label="Что будет">Разговор записывается в карточку клиента, у ответа появляется «поговорили», вперёд выходит следующий недовольный.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Если не ответили, нажмите <HelpKey>Нет ответа</HelpKey> и выберите время.</p>
          <HelpCallout kind="see" label="Что будет">Появится задача. Клиент остаётся среди тех, кто ждёт звонка.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Выбрать ответы">
        <HelpStep n={1}>
          <p>Нажмите на столбик оценки или на слово.</p>
          <HelpCallout kind="see" label="Что будет">Ниже останутся только эти ответы. <HelpKey>Показать все</HelpKey> возвращает список.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>У довольного клиента нажмите <HelpKey>Поблагодарить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что будет">Откроется ваш WhatsApp с готовым текстом, сообщение отправляете вы сами.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Нажмите <HelpKey>Открыть карточку</HelpKey>.</p>
          <HelpCallout kind="see" label="Что будет">Откроется карточка клиента со всей историей.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Напомнить тем, кто не ответил">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Напомнить</HelpKey> и подтвердите.</p>
          <HelpCallout kind="see" label="Что будет">Тем, кто получил приглашение по почте и не ответил два дня, та же ссылка уйдёт ещё раз. Каждому напоминают только один раз.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Настройки опроса">
        <dl className="rounded-md border p-3">
          <HelpDef term="Когда отправлять само">Опрос уходит сам, когда тикет решён, сделка выиграна, лид стал сделкой или счёт оплачен. Одного человека спрашивают не чаще раза в 90 дней.</HelpDef>
          <HelpDef term="Вопросы">Меняйте текст, добавляйте вопросы и сохраняйте. Прежние ответы остаются.</HelpDef>
          <HelpDef term="Статистика по времени">Графики по дням и каналам.</HelpDef>
          <HelpDef term="Отказались от опросов">Те, кто не хочет получать опросы. Адрес или номер можно добавить самому.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip"><p>Если клиент ответил по общей ссылке и не представился, позвонить ему нельзя: личную ссылку отправляет «Отправить приглашения».</p></HelpCallout>
      <HelpCallout kind="tip"><p><HelpKey>Скачать ответы</HelpKey> сохраняет все ответы таблицей.</p></HelpCallout>
      <HelpCallout kind="security"><p>Если номера клиентов от вас скрыты, здесь они тоже не показываются.</p></HelpCallout>
    </div>
  )
}
