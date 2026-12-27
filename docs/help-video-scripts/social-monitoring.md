# Видеоуроки «Sosial Monitorinq»: как переснять

Владелец 2026-12-26: «Давай» на пять коротких роликов по новым экранам, по одному на раздел, сначала на азербайджанском.
У модуля один адрес на все разделы, поэтому кнопка видео играет их списком (`more` у записи `social-monitoring`).

| Ролик | Раздел | О чём |
|---|---|---|
| `social-monitoring` | Panel | главное дело, что думают, где не ищем, слова недовольных |
| `social-monitoring-findings` | Tapıntılar | ответить, поручить коллеге, закрыть спокойные |
| `social-monitoring-brands` | Brendlər | написания, «не о вас», где ищем, платные комментарии |
| `social-monitoring-report` | Hesabat | период, PDF и Excel, письмо по понедельникам |
| `social-monitoring-settings` | Parametrlər | кому сообщать, где ищем, тон ответов |

1. Стенд — готовая сборка из артефакта выкладки, своя база и Redis, сервер запущен с
   `--require scripts/help-video/social-monitoring-film-net.cjs`: наружу не уходит ничего, ответ ИИ написан в этом файле.
2. Компания выдуманная, `scripts/help-video/social-monitoring-film-seed.ts`. Ролики жмут настоящие кнопки, поэтому перед каждым
   пример пишется заново, а сервер перезапускается (он помнит ключ прежней компании).
3. Репетиция без голоса — `TTS_ENGINE=rehearsal`, потом `node scripts/help-video/narrate.mjs az <ролик>` и запись с
   `ENGINE_AZ=prerecorded GUIDE_TIGHT=1 GUIDE_TIMEZONE=Asia/Baku GUIDE_BROWSER_LOCALE=ru-RU`.
4. Экран раздела изменился — его ролик переснимается на всех трёх языках. Русский и английский голос бесплатный (`edge-tts`), при
   съёмке — `ENGINE_RU=prerecorded ENGINE_EN=prerecorded` и `FILM_LANG` для языка уведомлений. Записи людей в примере остаются
   азербайджанскими: так их и увидит клиент.
