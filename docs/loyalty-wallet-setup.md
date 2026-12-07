# Карта лояльности в Apple Wallet и Google Wallet — подключение

Код — `src/lib/loyalty/wallet`, правила — CLAUDE.md, «Карта в кошельке телефона». Эмитент один на всю платформу —
LeadDrive; на карте название и цвет компании клиента. Пока ключей нет, кнопок кошелька на карте нет.

## 1. Google Wallet (бесплатно)

Делает владелец:

1. https://pay.google.com/business/console → создать профиль эмитента «LeadDrive». Записать **Issuer ID** (число).
2. Google Cloud (любой проект платформы) → «APIs & Services» → включить **Google Wallet API**.
3. «IAM & Admin → Service accounts» → создать аккаунт `leaddrive-wallet`, ролей в проекте не нужно → «Keys → Add key →
   JSON». Файл — серверу (не в чат и не в Git).
4. В консоли Wallet → «Users» → пригласить почту этого сервисного аккаунта с ролью **Developer**.
5. Пока Google не одобрил публикацию, карту сохраняют только тестовые аккаунты («Test accounts» в консоли). Одобрение —
   «Request publishing access» в консоли Wallet после первой карты.

## 2. Apple Wallet ($99 в год)

1. Владелец: вступить в Apple Developer Program (developer.apple.com/programs), записать **Team ID** (10 знаков,
   «Membership details»).
2. «Certificates, IDs & Profiles → Identifiers → +» → **Pass Type IDs** → описание «LeadDrive loyalty», идентификатор
   `pass.org.leaddrivecrm.loyalty`.
3. Открыть этот Pass Type ID → «Create Certificate» → загрузить файл запроса `leaddrive-pass.csr` (его готовит сессия:
   закрытый ключ остаётся на сервере, Keychain не нужен) → скачать `pass.cer`, отдать серверу.
4. Промежуточный сертификат Apple WWDR G4: https://www.apple.com/certificateauthority/ → «Worldwide Developer Relations
   - G4».

Сертификат Pass Type ID живёт год: Apple присылает письмо до конца срока, новый запрос — тем же порядком.

## 3. Сервер (прод, root)

```bash
install -d -m 0700 /etc/leaddrive/wallet
# google-service-account.json, pass.key (из запроса), pass.pem и wwdr.pem — сюда, режим 0600:
openssl x509 -inform DER -in pass.cer -out /etc/leaddrive/wallet/pass.pem
openssl x509 -inform DER -in AppleWWDRCAG4.cer -out /etc/leaddrive/wallet/wwdr.pem
chmod 0600 /etc/leaddrive/wallet/*
```

Строки в `/etc/leaddrive/app.env`:

```bash
GOOGLE_WALLET_ISSUER_ID=<Issuer ID>
GOOGLE_WALLET_SERVICE_ACCOUNT_FILE=/etc/leaddrive/wallet/google-service-account.json
APPLE_WALLET_PASS_TYPE_ID=pass.org.leaddrivecrm.loyalty
APPLE_WALLET_TEAM_ID=<Team ID>
APPLE_WALLET_CERT_FILE=/etc/leaddrive/wallet/pass.pem
APPLE_WALLET_KEY_FILE=/etc/leaddrive/wallet/pass.key
APPLE_WALLET_WWDR_FILE=/etc/leaddrive/wallet/wwdr.pem
```

Окружение процессы получают при следующем деплое (веб, задачи и слот линии). Файлы ключей перечитываются раз в минуту.

## 4. Проверка

- Карта клиента на iPhone: кнопка «Добавить в Apple Wallet» → Wallet показывает карту с балансом и QR. Подпись не
  принята — iPhone пишет в `…/loyalty-wallet-service/v1/log`, строка `[loyalty-wallet] apple says:` в журнале веба.
- На Android: «Добавить в Google Wallet» → страница Google с картой.
- Начислить баллы на кассе → в течение минуты баланс в обоих кошельках новый, на iPhone — уведомление «Ваш баланс».
