# Передача этапа каталога на 500 активов

[Задание #104](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/104#issuecomment-7347066300) ·
[Draft #107](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/pull/107)

База разработки — `416db906c18f58153d4831b806efe2c380642b7e`.
Отдельное [HTTPS PREVIEW](https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site/#catalogue)
показывает 250 активов из `a1d1ae20d32e8565245ce4cb3ca7a7020e5b589a`.
Публикация PREVIEW v32 зарегистрирована 2 декабря 2026 года в 13:48 UTC.
107 публичных объектов совпали с локальным артефактом по SHA-256.
Этап на 500 активов доступен в черновой ветке.

## Снимок и покрытие

Снимок 2 декабря 2026 года в 13:57:07 UTC подтвердил 551 подходящий ID.
В релизный кандидат включены 500 уникальных активов с порогом 1 млн USD
и сортировкой по капитализации. Из 250 прежних активов заново подтверждены
247, добавлены 253. Для LUNC и CRCLON текущие CoinGecko-привязки помечены
аномальными. Для GOMINING свежая пригодная привязка в снимке отсутствует.
Эти три позиции исключены из новой сборки.

| Источник | Все инструменты | Спот для новых позиций |
| --- | ---: | ---: |
| Bybit | 362 | 121 |
| OKX | 476 | 131 |
| Bitfinex | 69 | 2 |
| MEXC | 303 | 133 |
| Hyperliquid | 3 | 0 |
| Итого | 1213 | 387 |

Из 1213 привязок 1196 спотовых и 17 бессрочных. Число характеризует
покрытие инструментов. Лицензированные локальные SVG доступны для 63
активов, включая 17 новых. Для остальных 437 используется тикер.
Прежние ответы на 424 кандидата в текущей среде недоступны, поэтому
для этого этапа ответы собраны заново. Состояния API сохранены отдельно
от репозитория. Сборщик соблюдал 60-секундный Retry-After при HTTP 429.
Повторный сбор переиспользует контрольные точки и заканчивает обход
источника после первой пустой страницы.

Из обработанных строк пропущено 20 без активной однозначной пары,
155 с невалидным или устаревшим тикером, 7 с конфликтом ID, 287 без
подходящей капитализации или с несовпадением тикера. Последняя группа
содержит 250 уникальных ID без подходящего значения и 11 ID с несовпадением.

## Воспроизведение

```sh
python3 scripts/collect-catalogue-inputs.py captured --cap-pages 6 --ticker-pages 6
node scripts/build-catalogue-batch.cjs --inputs captured --icons /path/to/package \
  --out generated --at 2026-12-02T13:57:07Z --target 500
node tests/behavior-asset-catalogue.mjs
node tests/behavior-logo-engine.mjs
node --test tests/project-information.cjs tests/referral-ad-free-preview.cjs
bash scripts/prepare-preview.sh /path/to/new-dist "$(git rev-parse HEAD)" --dashboard
PREVIEW_ROOT=/path/to/new-dist node tests/browser-asset-catalogue.cjs
```

Для точного повтора доступны зафиксированные ответы
`/workspace/catalogue-rollout/frozen-500` и пакет
`cryptocurrency-icons@0.18.1`. Для нового сбора используйте его время
в `--at`. Состав публичной сборки проверяется командой
`sha256sum -c preview-sha256.txt` из её корня. HEAD указан в
`preview-sha.txt`.
