# Видеоуроки «Dəstək» (Service Desk): как переснять

Владелец 2026-12-27: «Сниму уроки по тикетам, жалобам, срокам и порталу на трёх языках». Шесть роликов, az / ru / en.

| Ролик | Экран | О чём |
|---|---|---|
| `tickets` | /tickets | список, цифры, сроки цветом, поиск, доска, новое обращение, «Növbətini götür» |
| `ticket-detail` | /tickets/… | назначить себе, резюме и черновик Da Vinci, ответ, внутренняя заметка, макрос, решено |
| `complaints` | /complaints | реестр, фильтр по риску, новая жалоба, ответственный, ответ, решено или выше |
| `sla-policies` | /settings/sla-policies, /settings/escalation | сроки по приоритетам, правка срока, кому сообщать о просрочке |
| `skill-routing` | /support/skill-routing, /support/agent-desktop | очереди и навыки, автоназначение, рабочее место, перерыв |
| `knowledge-base` | /knowledge-base, /settings/portal-users, /portal | публикация статьи, доступ клиенту, портал его глазами, оценка |

1. Стенд — готовая сборка из артефакта выкладки, своя база и Redis, `NODE_OPTIONS="--require ./scripts/help-video/service-desk-film-net.cjs"`:
   письма остаются на стенде, ответы ИИ написаны в этом файле.
2. Магазин выдуманный — `scripts/help-video/service-desk-film-seed.ts` (`FILM_LANG`, пароль `FILM_SEED_PASSWORD`, пишет только на
   `localhost`). Ролики жмут настоящие кнопки, поэтому перед каждым магазин пишется заново, а сервер перезапускается.
3. Сценарии — `video/scenarios/service-desk.mjs`. Репетиция без голоса — `TTS_ENGINE=rehearsal`.
4. Голос: ru и en — `narrate.mjs` (бесплатный), az — урок целиком: `narrate.mjs --lessons az …` → `gemini-voice.mjs` →
   `split-narration.py` → `narrate.mjs --take … az …`.
5. Вход в портал — пять раз в минуту на человека: два дубля `knowledge-base` подряд быстрее не снимать.
6. Экран раздела изменился — его ролик переснимается на всех трёх языках.
