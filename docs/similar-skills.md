# Похожие скиллы: что взяли и что нет

Посмотрели в декабре 2026 года. Описания взяты со страниц и из `SKILL.md` этих проектов, сами скиллы не запускали.

| Скилл | Что у него интересного | Что с этим сделали |
|---|---|---|
| [manual-testing](https://skills.sh/petekp/claude-code-setup/manual-testing) | Сначала доказать инструментами всё, что можно, человека просить только о том, где нужны его глаза; спросить, что могло сломаться рядом | `checks.json` и `preflight.js`; раздел `uses` в `facts.md` |
| [qakit](https://www.skillsdirectory.com/skills/mimukit-qakit) | Всё с наблюдаемым результатом проверяет агент и записывает увиденное значение | Ответы проверок лежат в `checks/`, итог в `checks-result.json` |
| [manual-qa](https://clawhub.ai/felipefreitag/skills/manual-qa) | Делит шаги на «агент» и «человек»; берёт PR, коммит, ветку или незакоммиченное | `branch [base]` и `facts.js --base` |
| [ship /qa](https://raw.githubusercontent.com/heliohq/ship/main/skills/qa/SKILL.md) | Сравнивает ветку с основной; при перепроверке смотрит и то, что раньше проходило | То же, и проверки повторяются при `recheck` |
| [gstack /qa](https://raw.githubusercontent.com/garrytan/gstack/HEAD/qa/SKILL.md.tmpl) | На найденный баг пишет тест, который сначала падает | `autotest`: каждый тест обязан упасть, если сломать его строку |
| [qa-skills](https://github.com/neonwatty/qa-skills) | Превращает пройденные сценарии в тесты Playwright; копит наблюдения | `autotest`; «выводы из прогона» в `.bugless/rules.md` |
| [codi-guided-qa-testing](https://lehidalgo.github.io/codi/docs/catalog/skills/codi-guided-qa-testing/) | Этапы делятся на «агент» и «человек» | То же, что выше |

## Что не взяли

- **Агент сам кликает по всему приложению в браузере** ([qa-my-app](https://elwizard33.github.io/qa-my-app/), [qlane](https://claude.com/plugins/qlane)). Дорого по лимитам, нужен Playwright и скриншоты в контексте, а это здесь запрещено.
- **Оценка здоровья в баллах.** Список того, что сломано, полезнее числа.
- **Шесть агентов с разными ролями.** Проверку «в роли разных людей» в bugless уже мерили и убрали.

## Что ускорили

- Проверяющий помощник составляет свои вопросы, пока первый пишет шаги, а не после него.
- Помощники больше не читают `rules/steps.md`: это те же правила, что в `steps-guide.md`, по-русски.

Замер точности (`eval/` в bugless) после этих изменений ещё не повторяли.
