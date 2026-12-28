# Политика конфиденциальности bugless-lite

Обновлено: 28 декабря 2026.

Расширение bugless-lite для Chrome показывает в боковой панели список шагов ручной проверки, который запустил плагин bugless-lite для Claude Code на этом же компьютере.

**Что расширение не делает.** Оно не собирает, не продаёт и не передаёт никому личные данные. В нём нет аналитики, рекламы, трекеров и учётных записей. Оно не обращается ни к каким серверам в интернете.

**С чем оно работает, и всё это остаётся на вашем компьютере:**

- Ищет запущенную проверку только по адресу `http://127.0.0.1` (порты 4747–4866) и показывает её страницу в панели.
- Кнопка «Скрин вкладки» снимает видимую часть текущей вкладки, только когда вы её нажали. Снимок уходит в локальную проверку на `127.0.0.1` и сохраняется в папке `.bugless/` вашего проекта.
- Пока панель открыта, видит запросы своей вкладки: метод, адрес, статус и время. Содержимое запросов и ответов не читает, значения параметров, похожих на секреты, вырезает. Список показан в панели, а у шагов с замечаниями несколько строк сохраняются в той же папке `.bugless/`, откуда их читает Claude Code.
- Кнопки «Телефон», «Планшет», «Компьютер» показывают вкладку в другом размере через отладчик Chrome. Он включается, только когда вы выбрали размер, и выключается кнопкой «Окно» или вместе с панелью.
- Кнопки «Открыть» переводят текущую вкладку на адрес из шага; вкладка проверки собирается в группу вкладок «bugless».
- На страницах `localhost` и `127.0.0.1` скрипт расширения ищет только кнопку «Открыть в боковой панели» на странице проверки. Другие страницы он не читает.

Код открыт: https://github.com/ismoil77/bugless-lite. Вопросы: [issues](https://github.com/ismoil77/bugless-lite/issues).

---

# bugless-lite privacy policy

Updated: December 28, 2026.

The bugless-lite Chrome extension shows, in the side panel, the manual-check step list that the bugless-lite Claude Code plugin started on the same computer.

**It does not** collect, sell or share personal data. No analytics, ads, trackers or accounts. It talks to no servers on the internet.

**What it touches, all of it staying on your computer:** it looks for a running check only at `http://127.0.0.1` (ports 4747–4866) and shows its page in the panel; «Скрин вкладки» (tab screenshot) captures the visible part of the current tab only when you press it and hands the image to the local check on `127.0.0.1`, which saves it in your project's `.bugless/` folder; while the panel is open it sees the requests of its own tab (method, address, status, time; never bodies, and values of secret-looking parameters are cut out), lists them in the panel, and saves a few lines for steps marked with problems to the same `.bugless/` folder, where Claude Code reads them; the window size buttons show the tab at another size through Chrome's debugger, attached only while a size is chosen; «Открыть» (open) buttons navigate the current tab to the URL in a step, and the check's tab is put into a «bugless» tab group; on `localhost` and `127.0.0.1` pages its content script only looks for the «Открыть в боковой панели» button on the check's own page.

Source code: https://github.com/ismoil77/bugless-lite.
