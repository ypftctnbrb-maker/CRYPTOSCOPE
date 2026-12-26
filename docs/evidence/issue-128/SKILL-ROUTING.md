# Проверка Skills и план маршрутизации

Проверка выполнена в рабочем checkout Draft #129 на `344f678cf1ec1ed3463972c49af68df025f99c22` с Codex CLI `0.172.0-alpha.2`. Дерево Git `.agents/skills` на этой ревизии имеет ID `61dc8db21aca23511a304aa63bc9ec7d29dd1856`. Инвентарь сверил 25 навыков, 56 документов и лицензий и 16 локальных ссылок. Все SHA-256 совпали с манифестом #117. [Манифест](../issue-117/skills-manifest.json)

| Что запускалось | Код выхода | Наблюдение |
| --- | ---: | --- |
| `codex --version` | 0 | CLI установлен. Предупреждение о невозможности создать PATH aliases |
| `python3 docs/evidence/issue-117/validate-skills.py . docs/evidence/issue-117/skills-manifest.json` | 0 | Инвентарь и хеши совпали |
| `python3 docs/evidence/issue-117/native-discovery.py "$PWD" "$scratch"` | 1 | Временные `sqlite_home` и `log_dir` не дали ответа `skills/list`. Процесс завершился с `Read-only file system (os error 30)` до discovery |
| `node --test tests/behavior-market-transport.mjs tests/behavior-preview-market.mjs` | 0 | Оба набора тестов прошли |
| Python Decimal для эталонного вектора первого среза | 0 | Подтверждены +103 USD, +19,80 USD, +122,80 USD и отдельные +300 USD для inverse perp |

Активация через CLI требует разрешённой среды, где app-server проходит инициализацию. В этом запуске применены прочитанные локальные инструкции. Позитивные и негативные проверки нативного вызова остаются за этим гейтом. Проектный путь `.agents/skills` соответствует текущей инструкции установки. Ранний пример из блога evals использует другую раскладку. [Project scope](https://developers.openai.com/api/reference/cli) · [Evaluating skills](https://developers.openai.com/blog/eval-skills) · [Skills with Agents SDK](https://developers.openai.com/blog/skills-agents-sdk)

## Предложение для будущего runner

Короткое правило для AGENTS.md. Для каждого класса задачи runner выбирает проверенные навыки по таблице, сверяет SHA и прикладывает ссылку на фактически выполненную проверку. Для нативного режима runner добавляет явный вызов `$skill` в prompt. Для альтернативного режима runner включает проверенный локальный SKILL.md и указанные в нём локальные references в контекст. Версия CLI, режим, файловые хеши, выбранные навыки и проверка сохраняются в HANDOFF.

| Задача | Навыки для маршрутизации |
| --- | --- |
| Транспорт и свежесть | financial-data-validation, market-data-normalization, market-replay-testing, cryptoscope-debugging, property-based-testing |
| Регрессия и проверка исправления | variant-analysis, patching-bugs, differential-review, cryptoscope-browser-checks, cryptoscope-handoff |
| Контракты, свечи и CVD | cryptoscope-math, financial-data-validation, market-data-normalization, order-flow-analysis, market-microstructure, ohlcv-processing, market-replay-testing, property-based-testing |
| Числовой и статистический QA | sympy, polars и при необходимости statsmodels, point-in-time-research, experimental-design, backtest-validation |

Нативная проверка в разрешённой сессии фиксирует `skills/list` для project cwd, путь и SHA выбранного навыка, явный вызов `$order-flow-analysis`, неявный сценарий с taker side и отрицательный сценарий с документацией, где навык не требуется. Позитивный сценарий подразумевает проверяемое действие и артефакт, например отчёт о знаке, дедупликации и единицах. Отрицательный требует отсутствия вызова в логе. Отдельный контроль использует недоступный навык и ожидает явную диагностическую запись. Одинаковый файл отчёта в альтернативном режиме подтверждает применение инструкций, а нативное событие требует собственного лога. Динамическая настройка глобальных каталогов и внешний установщик проекту не нужны.

## Применение в текущем проходе

| Навык | Версия в #117 | Применение | Доказательство |
| --- | --- | --- | --- |
| financial-data-validation | 2026-12-02 | В проекте сохранены UTC времени источника и приёма, срок действия, статус и нативные единицы при отсутствии FX | Контракты и сценарий отсутствующего FX в [проекте Math Core](MATH-CORE-PLAN.md) |
| market-data-normalization | 2026-12-02 | Сверены поля и условие идентичности пяти существующих адаптеров. Сопоставление рынка и единиц включено в гейт | Таблица пяти адаптеров в [проекте Math Core](MATH-CORE-PLAN.md) |
| market-replay-testing | 2026-12-02 | Закреплено полуоткрытое окно и сценарии повтора, опоздания, пропуска и смены источника. Повторно прогнаны существующие тесты транспорта | Два Node-набора exit 0, сценарии будущей приёмки в [проекте Math Core](MATH-CORE-PLAN.md) |
| cryptoscope-math | 2026-12-02 | Проверены суммы и контрактный номинал в независимом Decimal | Decimal exit 0, числа в таблице выше |
| order-flow-analysis | 2026-12-02 | Сверена инверсия `isBuyerMaker` в MEXC и включена в критерии валидации. Зафиксирован независимый ключ дедупликации по рынку | Таблица адаптеров и формулы в [проекте Math Core](MATH-CORE-PLAN.md) |
| property-based-testing | 149d7b21f4067765b82e67029730b42d228ef4b4 | Спроектировано свойство инвариантности к перестановке и точному дублю с контрпримером конфликтного ID | Чистая реализация и генератор относятся к будущей приёмке |
| cryptoscope-handoff | 3f5c6a619e6a8300d9aa608ae5e73ff2c65f9bba | Зафиксированы база, статус запуска, артефакты и критерии следующей проверки | [HANDOFF](HANDOFF.md) и эта таблица |

При подготовке ограниченного профиля применены cryptoscope-debugging, patching-bugs и cryptoscope-browser-checks. Для cryptoscope-debugging проверялось, возвращает ли старый кэш данные по маршруту разрешённой пары, и диагностировался пропуск импорта JSON под первой политикой подключения. Для patching-bugs зафиксированы одинаковый сценарий на базе и кандидате, код 1 на базе и код 0 на кандидате. Для cryptoscope-browser-checks использовались два движка, два размера окна, посеянное localStorage и журнал исходящих запросов. Версии и SHA навыков доступны в [манифесте #117](../issue-117/skills-manifest.json), результат в [журнале профиля](restricted-profile.jsonl). Variant-analysis и differential-review остаются запланированными для непустого профиля. Market-microstructure, ohlcv-processing, sympy, polars, statsmodels и остальные исследовательские методы входят в план будущей реализации и QA. В этом проходе их применение не подтверждалось.
