# Самоконтроль спортсменов — backend (Django + PostgreSQL) и клиент (Vue)

Сервер Django находится в `backend/`, общий клиент Vue — в `frontend/`.

## Локальный запуск на Linux

Подготовьте Django из корня репозитория.

```bash
if [ ! -f backend/.env ]; then
  cp backend/.env.example backend/.env
  sed -i "s/^SECRET_KEY=.*/SECRET_KEY=$(openssl rand -hex 32)/" backend/.env
fi
docker compose --env-file backend/.env up -d --wait
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
backend/.venv/bin/python backend/manage.py migrate --database=default
backend/.venv/bin/python backend/manage.py migrate --database=pii
backend/.venv/bin/python backend/manage.py import_sports
backend/.venv/bin/python backend/manage.py runserver 127.0.0.1:8000
```

Запустите клиент из корня репозитория во втором терминале.

```bash
npm install
npm run dev
```

## Локальный запуск на Windows

Клиент использует Django API для регистрации, входа и сохранения данных. Для первого запуска в PowerShell из корня репозитория скопируйте `backend/.env.example` в `backend/.env` и задайте собственный `SECRET_KEY`. Затем выполните:

```powershell
docker compose --env-file backend/.env up -d --wait
python -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
backend/.venv/Scripts/python.exe backend/manage.py migrate --database=default
backend/.venv/Scripts/python.exe backend/manage.py migrate --database=pii
backend/.venv/Scripts/python.exe backend/manage.py import_sports
backend/.venv/Scripts/python.exe backend/manage.py runserver 127.0.0.1:8000
```

В другой вкладке терминала выполните `npm.cmd install` и `npm.cmd run dev`.

## Клиент и проверки

Откройте `http://127.0.0.1:5173`. Регистрация проходит по электронной почте и паролю без кода подтверждения. Для входа по коду и восстановления пароля локальные коды доступны в консоли Django. При `DEV_ECHO_OTP=True` сервер также возвращает код клиенту разработки. Для доставки пользователям требуется настроить почту или SMS на сервере. Адрес прокси можно задать через `SPORT_API_TARGET`, прямой адрес API через `VITE_API_BASE_URL`.

`npm test` запускает тесты расчётов, `npm run typecheck` проверяет типы. Чтобы проверить перезагрузку без сети, запустите `npm run build` и `npm run preview`, откройте приложение онлайн один раз и дождитесь установки service worker. Черновик и очередь отправки доступны при перезагрузке той же вкладки. Чтобы отправить офлайн-запись, оставьте вкладку открытой до синхронизации. Синхронизированный черновик можно восстановить с сервера до окончания его срока хранения.

При низкой оценке переносимости RESTQ-Sport открывается во втором разделе самооценки. Заполненный опросник отправляется вместе с остальными ответами. Кнопка выгрузки XLSX находится в разделе «История».

Политику и контакты задаёт оператор персональных данных через `VITE_PRIVACY_POLICY_URL`, `VITE_PRIVACY_OPERATOR` и `VITE_PRIVACY_CONTACT`. Vite читает эти переменные из окружения и из файла `frontend/.env`.

Для сквозной проверки запустите `npm run build` и `npm run preview` с локальным Django и тестовой БД. Установите Chromium командой `npx playwright-core install chromium` и выполните `npm run test:e2e`. Тест создаёт и удаляет отдельный аккаунт, проверяет черновик и синхронизацию, историю, скачивание XLSX и настройки.

| Сценарии раздела 9 ТЗ | Проверки |
| --- | --- |
| 1–14, 18 | TypeScript-тесты расчётов, RESTQ-Sport, граничных значений и уведомлений. |
| 1, 3, 12, 15, 17, 19 | Сквозная проверка в Chromium с Django API и чтением сохранённого XLSX. |
| 11, 15, 16, 18, 19 | Серверные тесты последовательных записей, ВРС, пересчёта срока, уведомлений и удаления аккаунта. |
