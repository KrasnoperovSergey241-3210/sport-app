# Ручной выпуск веб-версии

Compose запускает Caddy, Django через Gunicorn, PostgreSQL, Redis, Celery worker и один beat. Caddy обслуживает статику, Django Admin и API. В PostgreSQL создаются две базы и две роли приложения. Порты Redis, PostgreSQL и Django остаются внутри проекта Compose.

## Стенд

Создайте файл окружения вне репозитория. Храните его с правами `0600`. Задайте уникальные `SECRET_KEY`, пароль администратора PostgreSQL и два пароля приложения. Пароли можно сгенерировать через `openssl rand -hex 32`. Для демонстрации на ноутбуке оставьте привязку к loopback. Укажите SMTP для одноразовых кодов. При проверке на вымышленных данных без документов оператора можно задать `REQUIRE_POLICY_DOCUMENTS=False`.

```bash
install -d -m 700 ~/.config/sport-app
install -m 600 deploy/.env.example ~/.config/sport-app/staging.env
# Заполните настройки стенда в staging.env перед выпуском.
make deploy PROD_ENV=~/.config/sport-app/staging.env PROD_PROJECT=sport-staging
curl --fail http://localhost:8080/readyz
```

Цель `make deploy` проверяет Compose, собирает образы, выполняет миграции двух БД, импорт справочника и сбор статики, затем запускает сервисы. Команды `make prod-logs` и `make prod-down` принимают те же переменные `PROD_ENV` и `PROD_PROJECT`. Состояние beat хранится в отдельном томе.

Если контейнеры сборки на Linux не имеют выхода в сеть, добавьте `SPORT_BUILD_NETWORK=host` к команде `make deploy`.

## Публичный домен

По умолчанию `make deploy` использует проект `sport-prod` и файл `~/.config/sport-app/production.env`. Настройте DNS, домен в `SITE_ADDRESS`, привязку к внешнему интерфейсу и порты 80/443. Укажите реальные `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `SECURE_SSL_REDIRECT=True`, `TRUST_PROXY=True` и `REQUIRE_POLICY_DOCUMENTS=True`. Caddy получает сертификат для публичного домена при доступных DNS и портах. Проверьте релизные настройки Django через `docker compose exec api python manage.py check --deploy`. [Рекомендации Django по развёртыванию](https://docs.djangoproject.com/en/5.2/howto/deployment/checklist/)

### Публичный IP

Укажите `SITE_ADDRESS=https://<ваш-IP>`, `CADDY_TLS_MODE=ip` и `CADDY_GLOBAL_OPTIONS="default_sni <ваш-IP>"`. Укажите этот IP в `ALLOWED_HOSTS` и его HTTPS-адрес в `CSRF_TRUSTED_ORIGINS`. Сделайте порты 80 и 443 доступными снаружи. Caddy запросит сертификат с профилем `shortlived`. [Let’s Encrypt об IP-сертификатах](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability)

На Linux-хосте, где Caddy не выходит в сеть из Docker bridge, передайте `PROD_HOST_NETWORK=1` в `make deploy`, `make prod-logs` и `make prod-down`. Caddy в этом режиме слушает 80/443 на хосте, а порт Django доступен только на loopback. Для обновления существующего стенда укажите его прежний `PROD_PROJECT`, чтобы Compose подключил его тома.

Для регистрации задайте версию и URL согласия, URL политики, имя и контакты оператора. Используйте опубликованные оператором документы. Проверьте доставку тестового кода через SMTP. Публичный API не возвращает код. Для Web Push укажите VAPID public key, private key и контакт отправителя `WEB_PUSH_SUBJECT`. Подписка включается в настройках сайта с пользовательского действия. На iPhone проверяйте установленный на домашний экран сайт. [MDN о подписке PushManager](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe)

## Бэкап и восстановление

Выберите окно обслуживания. Сценарий на время дампа останавливает API, worker и beat, чтобы получить согласованную пару БД. Дампы временно записываются в tmpfs контейнера. Выберите `SPORT_BACKUP_TMPFS` по размеру обеих БД. Храните зашифрованные архивы вне сервера и проверяйте срок хранения. GPG на сервере резервного копирования нужен только публичный ключ. Закрытый ключ нужен на стенде восстановления.

```bash
deploy/backup.sh ~/.config/sport-app/staging.env sport-staging KEY_FINGERPRINT /path/to/backup.gpg
restore=(docker compose --env-file ~/.config/sport-app/staging.env --project-name sport-restore -f compose.prod.yml)
export SPORT_RUNTIME_ENV=~/.config/sport-app/staging.env
"${restore[@]}" up -d --wait db
deploy/restore.sh ~/.config/sport-app/staging.env sport-restore /path/to/backup.gpg
```

Восстановление проверяет GPG и требует пустые базы с выключенными API и фоновыми процессами. Если одна БД восстановилась, а вторая завершилась ошибкой, повторите операцию в новом изолированном проекте. Сверьте коды профилей и записей в обеих БД. Перед возвратом рабочего трафика примените удаления и отзывы согласия, произошедшие после даты снимка. Список кодов для этой сверки нужен из актуального независимого источника. Установите срок хранения архивов вместе с оператором.

## Мониторинг и откат

Сценарий `deploy/check.sh` проверяет готовность API и БД, Redis, worker, beat, очередь, возраст копии и свободное место. Запускайте его планировщиком хоста с доставкой ненулевого кода в ваш мониторинг. Ошибки доставки Web Push и OTP отмечаются в серверном журнале общими сообщениями. Проверьте получение уведомления об ошибке на стенде.

Перед выпуском соберите оба образа с уникальным `SPORT_RELEASE`, запишите тег предыдущего выпуска и сделайте согласованную копию. Выполните `release` и `up -d --wait`, затем проверьте `/readyz`, вход, анкету, историю и XLSX. Для отката при совместимой схеме верните прежний тег и запустите `up -d --wait --no-build`. Если схема несовместима, используйте отдельное восстановление из копии и переключите трафик после сверки данных.

До пилота с реальными данными проверьте условия хранения на выбранном хостинге, работу провайдеров, телефонную приёмку и возможность восстановления. В браузере черновики зашифрованы ключом того же источника в IndexedDB. Для офлайн-открытия новой вкладки нужен ранее настроенный PIN. Отправка начинается после входа и подключения. Хранилище браузера зависит от настроек устройства и сохранности данных сайта.

Включайте HSTS для всех поддоменов и preload через переменные окружения после проверки HTTPS на всём домене. `check --deploy` оставляет предупреждения, пока эти параметры выключены. Он также сообщает о неполных описаниях сериализаторов в текущей OpenAPI-схеме.
