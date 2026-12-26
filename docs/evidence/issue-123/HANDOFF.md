# Повторная приёмка индикаторов, #123

[Задание](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/123) · [Pickup](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/123#issuecomment-7436668427) · [HTTPS PREVIEW](https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site/#catalogue)

5 декабря 2026 UTC. RED снят на опубликованном v50, база `f10cf7416b31123ad94d4caad6a4e94ef5ce3a19`. Коммит исправления `92ae14f0973641628b53f6ef4d165b6d6345a1a3`. Скриншоты с пометкой candidate сняты с этой локальной сборки с живыми источниками данных. SHA опубликованной сборки, результаты повторного прогона на HTTPS и статусы GitHub приведены в итоговом комментарии к задаче.

## Воспроизведение и исправление

- BTC, 5м, открыты график и панель инструментов, кнопка RSI целиком у нижней границы экрана. Тап или клик добавляет панель высотой 108 px. На v50 в Chromium и WebKit при 390×844 верх кнопки сместился с 774 до 882 px, нижняя граница оказалась на 926 px. В Chromium при 1920×1080 верх сместился с 1010 до 1118 px, низ оказался на 1162 px. Ожидалось, что пользователь сможет тут же выключить индикатор. Теперь график сохраняет положение нажатой кнопки, если та целиком видна перед обновлением панелей. [Мобильный RED](screens/v50-after-chromium-390.png) · [Мобильный GREEN](screens/candidate-after-chromium-390.png) · [Настольный GREEN](screens/candidate-after-chromium-1920.png)
- PEPE, 5м, OKX spot PEPE-USDT. После включения ATR и MACD собственный форматтер цены графика давал `0.00` или `−0.00` для разных ненулевых значений. Например, ATR около `2.74e-8`, MACD порядка `1e-9`. Для этих двух панелей шаг шкалы привязан к порядку цены актива, а малые значения видны в экспоненциальной записи. Проверка считывает нативный форматтер каждой из четырёх серий поверх реального потока. [RED](red-pepe-chromium.jsonl) · [GREEN Chromium](candidate-pepe-chromium.jsonl) · [GREEN WebKit](candidate-pepe-webkit.jsonl) · [Скриншот](screens/candidate-pepe-webkit.png)

## Матрица проверок кандидата

| Проверка | Статус | Доказательство |
|---|---|---|
| Видимость активной кнопки RSI и читаемость шкал ATR/MACD | PASS | Замеры двух дефектов, журналы и скриншоты выше |
| Настройки MA/EMA 7, 14, 28, 50, 100, 200, замена 7 на 9 и обратно, проверка и восстановление периода RSI 21 | PASS | Скрипт браузерной проверки, реальные клики и тапы |
| 11 индикаторов, 9 интервалов, BTC → ETH → BTC, семь синхронных панелей и историческое перекрестие | PASS | Реальные пользовательские сценарии. [Проверка Chromium 390](candidate-touch.jsonl) |
| Исходные свечи Bybit spot BTCUSDT, 9 интервалов, 11 индикаторов и три набора параметров | PASS | 403 213 сравнимых значений, 272 группы PASS, 0 FAIL. Одна серия OHLCV у реализации и oracle. Входные единицы USDT и BTC, времена открытия UTC. Версии TA-Lib 0.6.8 и NumPy 2.5.5, относительный допуск 1e-8, абсолютный 1e-10. [Запросы и SHA входов](bybit-capture.jsonl) · [Матрица по линиям](bybit-matrix.csv) · [Расхождения и прогрев](bybit-oracle.jsonl) |
| Максимальные параметры на короткой истории Bybit | UNAVAILABLE | 25 групп с недостаточным прогревом. Для 1M получено 66 свечей, для 1W 283, для остальных 960. В матрице отражён статус каждой линии |
| 45 записей пяти бирж и четыре синтетических набора из #121 | PASS | Повторно сравнены все доступные точки, 0 FAIL. Непрогрев и ограничения истории отмечены исходной матрицей. [Матрица #121](../issue-121/matrix.csv) · [Повтор синтетики](synthetic-oracle.jsonl) |
| 30 линий на одной свежей серии Bybit 5m в Chromium 390 и 1920 | PASS | 960 свечей, последняя, историческая под перекрестием и пересчитанная текущая точка. Максимальное абсолютное отклонение видимой подписи 4.95e-10. [Журнал](browser-bybit-values.jsonl) |
| Историческая догрузка, запоздалые ответы, закрытие предыдущей свечи, повторы, повторное соединение | PASS | Управляемый браузерный replay на пяти ширинах, exit 0. [Журнал](history-races-regression.jsonl) |
| Live цена и капитализация, геометрия на 320, 375, 390, 430 и 1920 px | PASS | Управляемые обновления. Изолированный повтор exit 0, все отслеживаемые прямоугольники совпали, сдвиг панели 0. [Журнал](live-values-regression.jsonl) |
| Модульные и smoke проверки | PASS | 21 из 21, exit 0. [Журнал](node-tests.log) |
| Физический Safari и системные touch-жесты мобильного WebKit | UNAVAILABLE | Доступен Playwright WebKit 26.5 на Linux. Мобильные тапы проверены, перемещение и масштаб в этом профиле проверены указателем |
| Числа встроенного индикатора стороннего интерфейса Bybit при идентичных seed, входных свечах и параметрах | UNAVAILABLE | Для сверки использованы сырые свечи публичного REST Bybit и независимая реализация. Отдельное подтверждение совпадающих настроек и seed стороннего интерфейса отсутствует |

## Команды повторения

```bash
node --test tests/behavior-*.mjs tests/behavior-*.cjs tests/project-information.cjs tests/smoke.cjs
export EXPECTED_SHA=replace_with_full_published_sha
mkdir -p /tmp/cryptoscope-indicator-screens
FULL_STUDIES=1 EVIDENCE=/tmp/cryptoscope-indicator-screens node docs/evidence/issue-123/browser-https.cjs
ENGINE=chromium node docs/evidence/issue-123/small-price-https.cjs
ENGINE=webkit node docs/evidence/issue-123/small-price-https.cjs
python docs/evidence/issue-121/oracle.py /path/to/bybit-captures
python docs/evidence/issue-121/fixtures.py chart /path/to/bybit-captures/bybit-5.json /tmp/chart-oracle.json
CHART_ORACLE=/tmp/chart-oracle.json PREVIEW_ROOT=/path/to/build node docs/evidence/issue-121/browser-values.cjs
PREVIEW_ROOT=/path/to/build node docs/evidence/issue-121/history-replay.cjs
PREVIEW_ROOT=/path/to/build node tests/browser-chart-tools.cjs
PREVIEW_ROOT=/path/to/build node tests/browser-candle-history.cjs
PREVIEW_ROOT=/path/to/build node tests/browser-asset-live-values.cjs
PREVIEW_ROOT=/path/to/build node tests/browser-asset-catalogue.cjs
```

Playwright должен быть доступен в `NODE_PATH`. `ENGINES` и `WIDTHS` позволяют отдельно выбрать браузер и ширину. Установить `PREVIEW_ROOT` для повторения кандидата через локальные файлы. Для проверки опубликованного HTTPS переменная должна отсутствовать. RED для v50 зафиксирован отдельными процессами с exit 1. Журналы сохраняют запросы к биржам, ошибки политики доступа, время свечей и хеши загруженных модулей.
