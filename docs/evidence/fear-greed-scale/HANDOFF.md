# Шкала индекса страха и жадности

База опубликованного PREVIEW v51 — `5db01a333c8e7e490a95258c6a68e25c55ec34ea`. Коммит исправления — `8a1f91ce48bd21a5b9d39ceab69e94ed9986d162`. Данные индекса BTC и подпись категории берутся у Alternative.me. [Источник и API](https://alternative.me/crypto/fear-and-greed-index/#api)

## Причина

Кольцо v51 делилось на пять секторов по 20 пунктов. У Alternative.me категории 0–25, 26–46, 47–54, 55–75 и 76–100. Стрелка находилась на правильном угле, а подсветка попадала в неверный сектор. Это видно при 25, 55 и 76. Сверены все 3 226 наблюдений из публичного ответа от 05.12.2026 UTC. [Наблюдаемые диапазоны](provider-bands.tsv) · [Запрос истории](https://api.alternative.me/fng/?limit=0)

Границы секторов кольца ставятся посередине между соседними целыми значениями. Цвет берётся из категории поставщика. Положение стрелки остаётся линейным по шкале 0–100. Разделители фона и подсветка строятся из одних границ. [25 на v51](screens/v51-25.png) · [25 после исправления](screens/candidate-25.png) · [55 на v51](screens/v51-55.png) · [55 после исправления](screens/candidate-55.png)

## Проверки

- RED дал exit 1 на опубликованном HTTPS v51. Браузер получил исторические записи через фикстуры, сайт и его скрипты загрузились с публичного URL. [Журнал RED](red-v51.jsonl)
- GREEN дал exit 0 в Chromium 156 и WebKit 26.5 при ширинах 390 и 1920 px. Проверены восемь записей на границах пяти категорий и соответствие стрелки и подсветки. [Chromium](green-chromium.jsonl) · [WebKit](green-webkit.jsonl)
- Прямой ответ Alternative.me показал 9 из 100, прирост на 3 пункта и «Крайний страх» на обеих ширинах. [Действующий v51](live-v51.jsonl) · [Кандидат Chromium](live-candidate-chromium.jsonl) · [Кандидат WebKit](live-candidate-webkit.jsonl)
- Node, smoke и упаковка прошли 21 проверку, exit 0. [Журнал](node.log)
- Физический Safari недоступен. Прогоны WebKit выполнены в Playwright на Linux.

Подготовка воспроизводимой сборки и проверка:

```bash
sha=$(git rev-parse HEAD)
bash scripts/prepare-preview.sh /tmp/cryptoscope-fear-greed "$sha" --dashboard
PREVIEW_ROOT=/tmp/cryptoscope-fear-greed EXPECTED_SHA="$sha" node tests/browser-fear-greed.cjs
ENGINE=webkit PREVIEW_ROOT=/tmp/cryptoscope-fear-greed EXPECTED_SHA="$sha" node tests/browser-fear-greed.cjs
PREVIEW_ROOT=/tmp/cryptoscope-fear-greed node tests/browser-asset-catalogue.cjs
node --test tests/behavior-*.mjs tests/behavior-*.cjs tests/project-information.cjs tests/smoke.cjs
```

При прямой проверке опубликованного URL следует убрать `PREVIEW_ROOT` и передать подтверждённый SHA версии. Playwright должен быть доступен через `NODE_PATH`.
