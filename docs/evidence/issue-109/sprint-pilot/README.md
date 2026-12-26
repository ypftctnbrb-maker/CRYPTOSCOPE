# Логотипы Smol и Token Icons

База `facd103dff44c5fcf74d6f74620d114c1b86285a`. Из 703 активов,
для которых в PREVIEW v39 показывался тикер, для интеграции
подготовлены 79 логотипов. 65 взяты из Smol Token Assets и 14
из Token Icons. Новый индекс содержит 376 из 1 000.
[Манифест](manifest.json) · [Источники идентичности](identity-proofs.json)

Совпали тикер, сеть и контракт. Для отдельных активов сопоставлены
варианты отображаемого имени при том же контракте и тикере. Для
Token Icons дополнительно совпал стабильный ID. Адрес Solana
сравнивался с учётом регистра. Ни один тикер сам по себе
не служил основанием для подключения логотипа.
[Проверенные варианты имени](reviewed-aliases.json)

Пилот из 40 активов подтвердил 24 SVG по исходным строгим правилам.
Дальнейшая проверка охватила 141 актив. Из 95 результатов,
допущенных к визуальной проверке, принято 79. У 16 кандидатов
сохраняются тикеры из-за условий бренда, расхождения с официальным
знаком или потери отличительных деталей в одноцветной маске.
[Причины исключений](in-review.json)

Корректные SVG с крупными координатами пропорционально приведены
к поддерживаемому размеру. Удалены только служебные метаданные
редактора или явно отделяемые фоны. Каждый итоговый файл прошёл
существующий статический валидатор. Chromium отобразил исходные
и производные SVG перед визуальной проверкой. Произвольные CSS,
скрипты, внешние ссылки, небезопасный XML и битые файлы исключались.
[Проверка декодирования](chromium-decode.log)

Оба набора распространяются с MIT-лицензией. На некоторые знаки
влияют отдельные условия владельцев. Изображения из CoinGecko,
CoinMarketCap и Trust Wallet в партию не вошли.
[Smol](https://github.com/SmolDapp/tokenAssets/tree/47b5e2bb8121d9351a6be5bbdb4dbf14f04e1f6c) · [Token Icons](https://github.com/incidunt/token-icons/tree/b8235a200865946372b2a85cd0a8e68d32c44c2a) · [Политика World](https://world.org/trademark)

## Воспроизведение

```sh
python3 scripts/stage-logo-coverage.py --out docs/evidence/issue-109 --verify-integrated
node tests/behavior-asset-catalogue.mjs
node tests/behavior-logo-engine.mjs
node --test tests/project-information.cjs tests/referral-ad-free-preview.cjs
bash scripts/prepare-preview.sh /path/to/preview "$(git rev-parse HEAD)" --dashboard
PREVIEW_ROOT=/path/to/preview node tests/browser-asset-catalogue.cjs
```

RED показал 297 вместо 376. Проверка интеграции сверяет точный
индекс и содержимое публикуемых ресурсов с манифестами.
Тест Chromium проверяет все логотипы двух последних партий
на мобильной ширине 390 px. [RED](red.log)
