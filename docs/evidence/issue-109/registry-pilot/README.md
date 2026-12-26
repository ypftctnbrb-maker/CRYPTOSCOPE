# Дополнительные логотипы для PREVIEW

Партия добавляет 16 логотипов к 281 в v38. У 703 активов из 1 000
остаётся тикер. Исходные логотипы используются в каталоге. Сфера
получает отдельную эмблему. Цветовая обработка и анимация сохраняются.

Шесть логотипов сопоставлены с нативными активами Cosmos по сети,
denom и метаданным. У десяти токенов MetaMask совпали EIP-155, адрес
ERC-20, тикер и имя. Список платформ CoinGecko использован для
соответствия сети её номеру. Логотипы из CoinGecko не использовались.
[Проверка Cosmos](../cosmos-pilot) · [Пилот MetaMask](metamask-pilot.json)

Из 719 активов без графики 46 имели совпадение сети и контракта
с локальным SVG MetaMask. После проверки метаданных и формата
прошли 15. Из них три оставлены до подтверждения условий
использования графики. У CYBER и USD1 одноцветная маска сферы
скрывает отличительные детали. Сохраняются их тикеры.
[Удержанные кандидаты](holds.json)

У эмблем с отделяемой подложкой удалён только фоновый слой. У INIT
и WMTX удалены две подложки. У EURC и YB удалена только внешняя
заливка. HASH и описание закреплены в манифесте. Если отличительная
геометрия самого знака круглая, сохраняем её форму, например HEMI.
[Манифест](manifest.json)

Исходники закреплены по ревизиям. Публикуемый индекс сохраняет
ссылки, хеши, атрибуцию и описание изменений. Тексты лицензий
включены в сборку. [Cosmos Chain Registry](https://github.com/cosmos/chain-registry/tree/fc2cd5189e48b6d7ae67a49fada38ed558931239) · [Лицензия CC BY 4.0](LICENSE.chain-registry) · [MetaMask](https://github.com/MetaMask/contract-metadata/tree/b60669adb212d701d502f2727491fde7826243d6) · [Лицензия ISC](LICENSE.metamask)

Список Solana Labs дал два совпадения контрактов для оставшихся
активов. Совпадений, где одновременно подтверждены личность
актива и SVG, не было. Репозиторий ErikThiart ссылается на
CoinMarketCap как источник изображений. В проверенных файлах
Ledger и Trezor не установлена подходящая нативная привязка.
[Solana Labs](https://github.com/solana-labs/token-list) · [ErikThiart](https://github.com/ErikThiart/cryptocurrency-icons) · [Ledger](https://github.com/LedgerHQ/ledger-live) · [Trezor](https://github.com/trezor/trezor-suite)

## Проверки

RED на базе `2172f7ba06447c154b97fb225bf5374e9313f04f` показал
281 вместо 297. Chromium декодировал 29 уникальных файлов и
проверил 18 эмблем кандидатов на 390 и 1920 px при reduced motion.
[RED](red.log) · [Chromium](chromium.log)

```sh
python3 scripts/stage-logo-coverage.py --out docs/evidence/issue-109 --verify-integrated
node tests/behavior-asset-catalogue.mjs
node tests/behavior-logo-engine.mjs
node --test tests/project-information.cjs tests/referral-ad-free-preview.cjs
PREVIEW_ROOT=/path/to/preview node tests/browser-asset-catalogue.cjs
```
