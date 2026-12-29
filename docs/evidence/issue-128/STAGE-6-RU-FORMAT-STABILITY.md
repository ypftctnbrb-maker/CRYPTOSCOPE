# Этап 6. Русский формат и стабильность интерфейса

База `c1194cd51cd2611e2f35bbdddd275886d9e52961`, дерево `8f428da2f9706dfe12a65545f09de1bcd6a43c23`. Проверенное дерево кода и сценариев `8c1f528c3797a62c8609682378f431dc451e977a`. [Решение владельца](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7609867879) · [Pickup](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7610896351)

- Статусы графика, карточек и источников, диапазоны CVD и курсор графика используют `ru-RU` и явный UTC. Часовой пояс устройства не меняет время события. Даты протокола и атрибуты данных сохраняют машинный формат.
- Шкала цены использует десятичную запятую и сохраняет нативный шаг. Проверены соседние цены PEPE `0,00000301` и `0,00000302`, шаг 0,25, отрицательные значения, ноль и отсутствие данных. Объём использует тот же русский формат. Границы шкалы F&G и формулы рынка остались прежними.
- Изменения интерфейса ограничены форматированием. Проверки размеров используют исходную CSS и зафиксированные данные браузерных фикстур.

## Доказательства

- RED `WIDTHS=390 PREVIEW_ROOT=<base-build> node tests/browser-asset-live-values.cjs` — exit 1. На устройстве с `America/New_York` график вывел `04.12.2026, 08:20:00` вместо `04.12.2026, 13:20:00 UTC`. Глубина истории отображалась с датой `2026-12-04`.
- GREEN с тем же сценарием на финальном дереве — exit 0. Chromium 156 на 320/375/390/430/1920 px, принудительный `America/New_York`. Проверены курсор `04.12.2026, 13:20 UTC`, цена оси `51 900,1`, три смены темы, периоды 5→15→5, смена монеты, отмена запоздавшего ответа, восстановление после 429 и отсутствие горизонтального переполнения. У измеряемой панели цена/капитализация прямоугольники совпали при обновлениях, вклад этой панели в layout shift — 0. Старое утверждение о пустом ETH при гонке требует холодного кэша. Дополнительную смену монет проверили после исходного сценария гонки, чтобы заранее не подогревать ETH.
- Набор Node и smoke — 33 файла, exit 0. Узкая проверка свечей и форматов — 10 тестов, exit 0. Независимая проверка Python Decimal и UTC подтвердила шаг `1e-8`, `51900.1` и перенос `02:00+02:00` в полночь UTC.
- Браузерные регрессии с фикстурами проверили восемь окон CVD с partial, подтверждённым нулём и отсутствием данных, нормализацию спота и деривативов, OI/funding, сохранение исправлений #123, Long/Short, восстановление после разрыва и очистку просроченных ликвидаций/F&G. Шкала F&G проверена прежним сценарием граничных значений. Сборка прошла 938 проверок SHA-256.

Физический Safari, прямой браузерный live и публичный HTTPS в этом этапе не проверялись. Права на публичный показ, длительное покрытие WS и полный `.mjs`-набор в CI сохраняются как отдельные пункты. [Этап 5](STAGE-5-MARKET-CONTEXT.md) · [Пробел CI](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7586018779)

## Применение Skills

| Прочитанный путь | Фактическое применение |
| --- | --- |
| `.agents/skills/cryptoscope-math/SKILL.md` | Тест точности двух соседних дешёвых значений, локализация отдельно от вычисления, независимый Decimal |
| `.agents/skills/market-replay-testing/SKILL.md` | Фиксированные часовой пояс и время, просроченность, повтор пакетов и поздний ответ после смены актива |
| `.agents/skills/cryptoscope-browser-checks/SKILL.md` | Те же поверхности и fixture-данные, размеры и переключения в Chromium, отдельный статус реальных источников |
| `.agents/skills/cryptoscope-handoff/SKILL.md` | Точные база и дерево, RED/GREEN, подтверждение команд CI по журналам |

Новый локальный процесс Codex принял выбор `cryptoscope-browser-checks`. Проверена доставка выбора в app-server. Токены и модельная генерация не измерялись.

```sh
bash scripts/prepare-preview.sh /tmp/cryptoscope-stage6-base c1194cd51cd2611e2f35bbdddd275886d9e52961 --dashboard
bash scripts/prepare-preview.sh /tmp/cryptoscope-stage6-green 8c1f528c3797a62c8609682378f431dc451e977a --dashboard
WIDTHS=390 PREVIEW_ROOT=/tmp/cryptoscope-stage6-base node tests/browser-asset-live-values.cjs
export PREVIEW_ROOT=/tmp/cryptoscope-stage6-green EXPECTED_SHA=8c1f528c3797a62c8609682378f431dc451e977a
node tests/browser-asset-live-values.cjs
node tests/browser-fear-greed.cjs
node docs/evidence/issue-128/browser-cvd-progressive.cjs
node docs/evidence/issue-128/browser-stage2-market-flows.cjs
node docs/evidence/issue-128/browser-stage3-derivatives.cjs
node docs/evidence/issue-128/browser-stage4-indicators.cjs
node docs/evidence/issue-128/browser-stage5-context.cjs
node --test tests/behavior-*.mjs tests/behavior-*.cjs tests/project-information.cjs tests/smoke.cjs
```

Playwright должен быть доступен в `NODE_PATH`. Более ранние браузерные сценарии были выполнены на дереве `5ab237adedaa891696bffabaa1cafb5155d58b7f`. Между ним и финальным проверенным деревом изменилась только последовательность действий в `tests/browser-asset-live-values.cjs`.
