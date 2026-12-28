# Chrome Web Store: всё для публикации

Здесь лежит всё, что просит магазин. Обновить картинки: `node scripts/store-assets.js` (нужен Playwright). Собрать архив: `node scripts/pack-extension.js` → `dist/bugless-lite-extension-<версия>.zip`.

| Что просит магазин | Файл |
|---|---|
| Архив расширения (.zip) | `dist/bugless-lite-extension-<версия>.zip` |
| Значок 128×128 | `extension/icon-128.png` |
| Скриншот 1280×800 (минимум один) | `store/screenshot-1280x800.png` |
| Маленькая плитка 440×280 | `store/promo-440x280.png` |
| Политика конфиденциальности (ссылка) | https://github.com/ismoil77/bugless-lite/blob/main/PRIVACY.md |

## Шаги (один раз)

1. Открыть https://chrome.google.com/webstore/devconsole, войти Google-аккаунтом, принять соглашение и оплатить разовый взнос за аккаунт разработчика (5 $). Почту аккаунта потом не поменять.
2. «Новый товар» → загрузить zip.
3. Вкладка «Описание в магазине»: вставить тексты ниже, категория «Инструменты разработчика», язык русский (английский текст можно добавить вторым языком), загрузить значок, скриншот и плитку.
4. Вкладка «Конфиденциальность»: единственное назначение, обоснования разрешений и ответы про данные ниже, ссылка на политику.
5. «Распространение»: «Общедоступно» (или «По ссылке», если только для друзей) → «Отправить на проверку». Проверка обычно занимает от дня до нескольких дней.
6. После одобрения вставить ссылку на расширение в README вместо «Загрузить распакованное».

Новая версия: поднять `version` в `extension/manifest.json`, собрать zip, в консоли «Пакет» → «Загрузить новый пакет».

## Описание в магазине

**Название:** bugless-lite

**Краткое описание (до 132 символов):**
Список шагов ручной проверки из Claude Code в боковой панели, прямо рядом с проверяемым приложением.

**Подробное описание:**

```
bugless-lite показывает в боковой панели Chrome список шагов ручной проверки, который пишет Claude Code для фичи, которую только что сделал.

Как это работает:
• В Claude Code запускаете /bugless-lite (нужен бесплатный плагин bugless-lite: github.com/ismoil77/bugless-lite).
• Открывается вкладка проверки, жмёте «Открыть в боковой панели»: список встаёт справа, а вкладка становится вашим приложением.
• Проходите шаги и отмечаете: «Работает», «Замечания», «Не работает», «Пропуск». Комментарии и файлы к шагу.
• «Скрин вкладки» одной кнопкой прикрепляет снимок приложения к шагу.
• Под шагом видно запросы приложения: статус, время, ошибки красным. Консоль не нужна.
• Размер окна: телефон, планшет, компьютер или свой.
• «Завершить» отправляет итог обратно в сессию Claude Code.

Панель живёт только на вкладке проверки и не появляется на других сайтах.

Приватность: расширение работает только с проверкой, запущенной на вашем компьютере (127.0.0.1). Никакой аналитики, рекламы и отправки данных в интернет. Код открыт (MIT).
```

**English (second language):**

Short: `Manual-check steps from Claude Code in Chrome's side panel, right next to the app you are testing.`

```
bugless-lite shows, in Chrome's side panel, the manual-check steps Claude Code writes for the feature it just built.

• Run /bugless-lite in Claude Code (free bugless-lite plugin: github.com/ismoil77/bugless-lite).
• On the check's tab press «Открыть в боковой панели»: the list opens on the right and the tab becomes your app.
• Mark each step: works, issues, broken, skip. Add comments and files.
• «Скрин вкладки» attaches a screenshot of the app to a step in one click.
• The app's requests under each step: status, time, errors in red. No console needed.
• Window size: phone, tablet, desktop or your own.
• «Завершить» sends the results back to the Claude Code session.

The panel lives only on the check's tab. Privacy: the extension only talks to the check running on your own computer (127.0.0.1). No analytics, no ads, nothing sent to the internet. Open source (MIT).
```

## Вкладка «Конфиденциальность»

**Единственное назначение:**
Показывать в боковой панели список шагов ручной проверки, запущенной плагином bugless-lite для Claude Code на этом компьютере, и отмечать результат каждого шага.

**Обоснования разрешений** (можно вставлять по-английски, проверяющие читают оба):

- `sidePanel`: the step list is shown in the side panel of the check's tab only.
- `tabGroups`: put the check's tab into its own «bugless» tab group so it is easy to find, and remove it from the group when the check ends.
- `webRequest`: while the panel is open, lists the requests of the check's own tab (method, address, status, time) under the current step, so the tester sees failed and slow calls without DevTools. Read only; bodies are never read.
- `debugger`: shows the check's tab at a phone, tablet or custom size (`Emulation.setDeviceMetricsOverride`, `Emulation.setTouchEmulationEnabled`) and takes its screenshot at that size (`Page.captureScreenshot`). Attached only after the tester picks a size, detached when they reset it or close the panel. Chrome windows cannot be made as narrow as a phone, so there is no other way.
- Host permission `<all_urls>`: needed by `chrome.tabs.captureVisibleTab` for the «Скрин вкладки» button and by `webRequest` for the request list. The app under test can be on any address (localhost, a staging site), so both must work on any page. The extension never reads or changes page content on other sites.
- Content script on `http://localhost/*` and `http://127.0.0.1/*`: finds the «Открыть в боковой панели» button on the local check page to open the panel.
- Remote code: **No**, all code is in the package.

**Сбор данных:** не отмечать ни одного пункта (расширение не собирает данные пользователей). Отметить все три подтверждения: не продаю данные третьим лицам; не использую их не по назначению; не использую для кредитоспособности.

**Политика конфиденциальности:** https://github.com/ismoil77/bugless-lite/blob/main/PRIVACY.md
