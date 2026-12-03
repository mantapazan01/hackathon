# Помощник для бизнес-банка ИП

Прототип для хакатона Сбер Банка (Беларусь): помощник внутри приложения «СберБизнес». По фразе он находит платежи, готовит черновик, проверяет его 13 правилами и отдаёт человеку на подпись. Отправить деньги без подписи пользователя помощник не может.

![Главная](docs/screens/01-glavnaya.jpg) ![Чат с Фином](docs/screens/06-chat-fin.jpg) ![Подпись](docs/screens/07-podpis.jpg)

Полное описание продукта, экраны, устройство, безопасность и замеры — [`docs/PRODUCT.md`](docs/PRODUCT.md).

## Что внутри

| Путь | Что |
|---|---|
| `apps/mock-bank` | Mock-банк: Fastify + SQLite, порт 4010 |
| `apps/gateway` | Шлюз помощника: Fastify + SQLite, порт 4020; запись в банк — только `src/submit/` |
| `apps/mobile` | Клиент на Expo (React Native): Expo Go на iPhone и веб-сборка |
| `apps/console` | Пульт жюри (Vite + React), раздаётся шлюзом на `/console` |
| `packages/shared` | Схемы, деньги, IBAN, форматирование, хэш документа, каталог текстов |
| `test/acceptance` | Приёмочные сценарии AT-* |
| `tools/` | Загрузчик данных, генератор `bank-dev`, замеры, проверка демо |
| `data/bank-dev` | Синтетический набор для разработки и тестов |
| `tz/` | Техническое задание; решения команды поверх него — `tz/20-team-decisions.md` |
| `design/` | Макеты экранов, токены, иконки, фоны, шрифты Inter |

## Запуск

Нужны Node.js 22+ и `pnpm`; на iPhone — Expo Go.

```bash
pnpm install
pnpm dev        # mock-bank :4010, gateway :4020, пульт, Metro (Expo, LAN)
```

iPhone и Mac в одной Wi-Fi → в Expo Go отсканировать QR из терминала. Адрес шлюза для клиента — `EXPO_PUBLIC_GATEWAY_URL=http://<адрес Mac>:4020`.

## Модель

Без модели продукт работает в режиме правил. С локальной моделью (MLX):

```bash
.venv/bin/python -m mlx_lm.server --model models/gigachat3.1-lightning-mlx-4bit --host 127.0.0.1 --port 1234
```

Веса и Python-окружение в репозиторий не входят.

## Проверки

```bash
pnpm test                      # модульные
pnpm test:acceptance           # приёмка AT-* (--llm on — с моделью)
pnpm bench:nlu --set nlu-test  # замер разбора на наборах фраз
pnpm lint
```
