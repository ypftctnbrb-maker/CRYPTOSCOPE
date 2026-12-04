# Текущая цена и капитализация · #113

База PREVIEW v45 `af67a9445a64e2fa6b70a45309167ce68526a3ad` из [Draft #112](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/pull/112). Ветка `codex/issue-113-live-values` поверх `codex/issue-111-history`. [Задача #113](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/113) · [Pickup](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/113#issuecomment-7412692819).

## Запущено

- [RED в опубликованном v45](red-browser.jsonl) на 390 и 1920 px. Браузер дождался реальных свечей, но в окне монеты отсутствовали текущая цена и капитализация. Капитализация показывалась в каталоге из локального файла от 02.12. Геометрический дефект в базовой версии не установлен.
- [Публичные HTTPS-запросы](live-http.jsonl) получили HTTP 200 у пяти площадок и CoinGecko. Проверены BTC/USD, BTC/USDT, малый PEPE/USDT и PURR/USDC. Probe Bitfinex проверил публичный ticker. Реализация получает последнюю сделку с её временем через существующий адаптер Bitfinex. REST Bitfinex и MEXC к проверенным ответам CORS не добавили.
- [Chromium 390 px на кандидате](live-candidate.log) получил настоящие цены BTC/USD и PEPE/USDT с пересчётом по наблюдаемому курсу USDT/USD. Оба проверенных ID получили живую капитализацию от CoinGecko. Ассеты сборки были локальными, внешние API не замоканы.
- [Браузерные фикстуры](fixture-browser.jsonl) на 320, 375, 390, 430 и 1920 px. При 5 последовательных обновлениях на каждой ширине и 12 на 390 px, эквивалентных примерно 156 секундам на виртуальных часах, измерены нулевой сдвиг блока, неизменные координаты полей и графика, неизменная прокрутка и отсутствие горизонтального переполнения. Текстовые узлы сохранили идентичность. На 390 px прошли переключение SOL → ETH в полёте, выход из 503 и запрет повторного запроса CoinGecko в течение 180 секунд после 429. Скриншоты [320](screens/values-320.png), [375](screens/values-375.png), [390](screens/values-390.png), [430](screens/values-430.png), [1920](screens/values-1920.png).
- [Регрессия истории](candle-regression.jsonl) с REST/WS-фикстурами проверила восемь ТФ, смены актива и ТФ, старые страницы и обновление текущей свечи на четырёх ширинах. Модульные тесты подтвердили 1000 уникальных CoinGecko ID с активными привязками spot и сохранение 444 логотипов. Графические ресурсы, анимация, темы и файлы каталога совпадают с базой. Изменения HTML и CSS ограничены двумя полями в окне монеты, их геометрией и разрешённым HTTPS endpoint CoinGecko.

## Контракт данных

Цена запрашивается для спотового контракта из проверенных привязок актива каждые 12 секунд, пока вкладка видима. Bybit и OKX возвращают цену из ticker, Bitfinex и Hyperliquid — цену последней сделки. MEXC может взять close текущей 5m свечи из официального WebSocket при сетевой недоступности REST. Нативный USD отображается напрямую. USDT, USDC, BTC и ETH пересчитываются в USD только при доступном курсе с проверенным временем и маркируются знаком «≈». Без курса выводится валюта спот-пары. Нативный тикер Bitfinex UST сопоставлен USDt по [официальному конфигу символов](https://api-pub.bitfinex.com/v2/conf/pub:map:currency:sym) и [сохранённому ответу](bitfinex-quote-map.json). Неизвестная валюта не становится USD.

Капитализация берётся раз в 60 секунд из `usd_market_cap` CoinGecko по проверенному ID. У цены TTL 60 секунд, у капитализации и курсов 5 минут. Последние отсчёты хранятся в памяти для 64 монет. Источник, пара, время отсчёта и курс хранятся в клиенте. При потере связи последнее значение маркируется «Устарело» по TTL. Нулевые, неверные и отсутствующие ответы не подставляются. Числа из локального снапшота сохраняют время снятия. Пауза при скрытии страницы, задержка при быстрых переключениях и `Retry-After` ограничивают запросы. Капитализация в статическом каталоге сохраняет исходный снапшот и порядок.

## Прочитано

[CoinGecko Simple Price](https://docs.coingecko.com/reference/simple-price) · [Bybit Get Tickers](https://bybit-exchange.github.io/docs/v5/market/tickers) · [OKX Market Data](https://www.okx.com/docs-v5/en/#rest-api-market-data-get-ticker) · [Bitfinex WebSocket trades](https://docs.bitfinex.com/reference/ws-public-trades) · [Hyperliquid info](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) · [MEXC Spot](https://mexcdevelop.github.io/apidocs/spot_v3_en/).

Все 1000 активов проверены на статические привязки. Живые запросы выполнялись на указанных тестовых парах. Физический Safari и длительная работа вне зафиксированного окна измерений не проверялись.

## Воспроизведение

```bash
node tests/smoke.cjs
node --test tests/behavior-*.mjs tests/project-information.cjs
bash scripts/prepare-preview.sh /tmp/cryptoscope-113 "$(git rev-parse HEAD)" --dashboard
export NODE_PATH=/path/to/playwright/node_modules
export PREVIEW_ROOT=/tmp/cryptoscope-113
node tests/browser-asset-live-values.cjs
node tests/browser-candle-history.cjs
node tests/browser-asset-catalogue.cjs
```

Браузерные тесты каталога запускают локальный HTTP-сервер. Пробу живых данных можно повторить командой `mkdir -p screens && node docs/evidence/issue-113/live-browser.cjs`. С `PREVIEW_ROOT` она отдаёт локальные файлы под Origin PREVIEW, сохраняя реальные внешние запросы. Без `PREVIEW_ROOT` она проверяет публичный URL. `red.cjs` воспроизводит RED только пока в отдельном PREVIEW отдана база v45.
