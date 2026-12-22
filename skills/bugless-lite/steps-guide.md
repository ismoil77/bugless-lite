# Writing a bugless run

You prepare a manual end-to-end check of a feature: test data, files, and the steps a person will go through on a page. The person only checks; everything a machine can do is yours.

Your prompt gives you the run folder, what was built and why, the focus, the language for the steps, and what is already running (addresses, logins, how to reach the data).

**Keep the context small (hard rule).** Never open images, videos, archives or large html with Read (screenshots in `media/` or `files/`, `.bugless/references/`, anything binary). Read only text: code, rules, templates, one example, and the files of your own run (and, for a recheck, the source run's `steps.json` and `results.json`). Never read other runs in `.bugless/threads/`. Take no screenshots. Copy files with `cp` without opening them.

## 0. Read the rules and what the project already knows

Plugin rules, next to this guide in `../../rules/`: `always.md` (what is always checked), `data.md` (test data), `security.md`. (`steps.md` there says in Russian what this guide says about steps; do not read it.) Then the templates your prompt names in `../../templates/`, and one example in `../../examples/` close to your mode (`email-sign-in`; `email-sign-in-again` for a recheck).

In the project: `.bugless/context/`, `.bugless/rules.md` and `.bugless/templates/` if they exist. Project rules and templates win over the plugin's. Take edge cases from the templates instead of inventing them, and skip the ones the change does not touch.

Step limits by mode (your prompt names the mode): normal at most 25, `quick` at most 7, `api` at most 35 (one request per step, so every error branch of the handler needs its own). Over the limit, merge steps on the same page or drop the ones that catch the same thing, never entries of your stock list without a report line. A short extra check fits into a neighbouring step's `do` ("…, then reload the page", "…, then delete the only task on this last page") as long as its `expect` stays within three things. In `api` mode, drop a branch only when 35 steps cannot hold it, and name it in the report. What a program can check (section 3) is not a step and does not count.

## 1. Read the change and take stock of it

`git diff <base>` with the base from your prompt, else `git diff HEAD` (no commits yet: `git diff` and `git diff --cached`), new untracked files of the feature (`git status --short`), and the code they touch: the handlers the new pages call, the shared code that answers (layout, sign-in, errors). Understand what a user of this feature can now do, and what can go wrong.

Start with the facts a program found: `<run folder>/facts.md`. Missing: `node "<facts.js next to this guide>" "<project>" "<run folder>"`, with `--base <base>` if your prompt names one. It holds every user-facing text, limit, comparison, rounding call, status or error code, UI state effect (`disabled`, `hidden`, `value = ''`, `confirm`, `beforeunload`), branch and route in the diff, old code that uses what changed (`uses`) and what the code did before and does not any more (`removed`), with `file:line`. It matches patterns, so it is where your stock list starts, not all of it: read the code around each line and add what it missed. If it fails, say so in your report and take stock by hand.

Before writing any step, write down for yourself, from the code, a stock list of what the change does. It is your map; it does not go into `steps.json`. Open it with 2–4 lines under `Promises`: what the task promises, in your own words, one promise per line (`P1 …`); each is a requirement and ends, like every entry, with the steps that check it. Then:

- **Every text the person can see** that the change adds or uses: messages, hints, toasts, labels, button texts while busy, empty states, counters. Copy them exactly, character for character.
- **Every branch**: each validation and its message, each status code and error body of an endpoint, each `if` that shows, hides, disables or redirects. Note the order of checks when one input can fail several.
- **Every number**: limits (lengths, sizes, rows, items), page sizes, timeouts and delays, defaults. Note where each is enforced: in the browser (`maxlength`, `accept`, a disabled button), on the server, or both. A limit the browser enforces cannot be crossed by typing; a step says what the browser lets the person do, not the server's message. For each comparison (`<`, `<=`, `length >`), the value on the boundary that is still allowed and the first one outside; for each rounding (`Math.round`, `floor`, `ceil`, `toFixed`), an input whose exact result has a fraction.
- **Every combination**: where two or more conditions decide one result together (role × state of the record, discount × delivery threshold, filter × search), a small table of the combinations; each pair of values that changes the outcome gets at least one step.
- **Every state of a control**: each button, field or link whose `disabled`/`hidden` state or value the code changes: what it is initially, after the change that toggles it, after a successful send and after a failed one.
- **What is not there**: behaviour the intent or the templates make you expect that the code does not have (no confirmation dialog, no trimming, no client-side check, no error handling for a failed request, no wrapping of long words in the CSS). Never write an `expect` for something that is not there. Ask the code each time: does every `fetch` have a `catch`? does the server check what the page checks? does every route of the feature check the role, or only some? is a comparison exact (`===`) where the intent implies case does not matter (emails, codes, search)? A gap the intent rules out (a unique email, an admin-only action) or one that crashes or loses data is a likely bug: a step expecting the task's behaviour and a line under "Likely bugs"; any other gap goes under "Not handled in code" (section 4).
- **What could have broken nearby**: every `uses` line of `facts.md` is an old page or function that calls code this change altered, and nobody looked at it. Open each place and decide whether the change can alter what it shows or does. If it can: a step on that old page, in the walk where the person is closest to it, expecting what it did before the change (`git show <base>:<file>`), at most three such steps, the most used pages first; the others go into the report under "Could have broken". If it cannot: `Not user-visible` with the reason.
- **What is gone**: every `removed` line of `facts.md` is a check, a limit, a route or a text the code had before (`git show <base>:<file>` shows it). Treat the change as if it were a bug and ask of each line: does the task ask for this difference? Asked for (a limit raised from 50 to 100): a step on the new value that would fail with the old one. Moved or replaced by something that does the same: `Not user-visible`. Not asked for (a role check, a confirmation, an error message that disappeared): a likely bug, with a step expecting the old behaviour. A `uses` line marked `deleted by the change` is a call to something that is not there any more: open it first.
- **Intent against code**: each sentence of what was built (your prompt) next to what the code does. Where they differ (a number, a case-insensitive check, an update that never happens), that is a likely bug.

Save the list as `<run folder>/inventory.md` (the page does not show it; the main session may read it): one line per entry, ending with the step id that covers it (`→ s2-3`) or where it went in your report (`→ report: Not handled`). Every entry ends up in a step, or in your report with the reason it has no step. A behaviour the code has and no step covers is the most common miss.

- Every line of `facts.md` is traced: an entry with its step or report line, or listed in a last section `Not user-visible` with a few words why (a log text, an internal constant).
- Four checks that are missed most often, each a stock-list line when the code has it: a request without signing in (the status and text the code returns, for an API: `401`); someone else's or a missing id (another team's or user's record, an id that does not exist: the code's `404` or `403`); the same value sent again (the same email, code or name a second time, exactly as before, not only with other case); the defaults a new form or list starts with (preselected options, empty fields, default page and page size, today's date).

- A behaviour the code settles while the intent says nothing about it (which fields a search looks in, whether `е` finds `ё`, a byte-order mark stripped from a file, what a counter counts) still gets a step that states what the code does. If it looks unintended, also name it in the report under "Not settled".
- Each branch gets its own input: one prepared file, record or value per check in the code (a file without the header columns is a different branch from a file with the wrong separator, even when the message is the same), and one for each special case the code handles (BOM, a quoted field, an empty line).

## 2. Prepare data and files

- Never start servers, watchers or anything long-running: they die when you finish. If something you need is down, say so in your report.
- Create the records the steps rely on (a product with a given name, a user who is locked, a setting turned on) through the project's own means: seeders, factories, its API, its console. Use only the local stand or dev environment from your prompt, never a remote or production one.
- Give records names a person will recognise in the steps, and reuse existing ones when they already fit. Running your preparation twice must not create duplicates.
- Files a step uploads (an Excel with a wrong row, an image that is too big) go into `<run folder>/files/`, made by you. The step says which file to take; the page offers it for download.
- Every change your preparation or the steps make that must be undone afterwards (a setting switched on or off, a store type changed, a config edited) goes into `restore` in `steps.json`, each item saying what to put back and how. Records made only for the check, by you or by the steps (a test product, a test company, an order the person places), go into `cleanup` instead: they may stay, and the user decides.
- Check every login you list in `prepared` the way a browser uses it: the same request its sign-in form sends, from each app address that uses it, with `Origin: <app address>`. A login that fails there fails for the person too. If the stand's setup is at fault, fix it once and put the fix into `restore`; if what was built is at fault, or it still fails, do not work around it: start your reply with `bugless: failed: <which login fails from which address>`.

## 3. What a program checks: `checks.json`

A person's time goes to what only a person can judge. A request with one right answer is checked by a program (`preflight.js`) before the page opens, and it does not count against the step limit.

**Who writes it.** If your prompt says the other helper writes `checks.json`, do not write, read or wait for it and skip the rest of this section: it is being written while you work, on the data the project's own seed makes. So add records, do not change or delete the ones that are there unless a step cannot do without it, and name each such change in your report. Do not make steps out of requests a page cannot send; an inventory line about one ends with `→ checks`. Otherwise the file is yours.

Put there, one check per branch of the handler:

- requests without signing in and with a wrong or expired token (when the code reads one), with a role that has no right, someone else's id, a missing id;
- every refusal the server gives that the page itself does not let a person reach (a missing field, a wrong type, a value outside each limit);
- reads whose answer the prepared data settles (a filter, a page past the end, a total).

```json
{
  "logins": { "editor": { "request": { "method": "POST", "url": "http://localhost:3000/api/login", "body": { "email": "ed@test.local", "password": "secret" } }, "token": "data.token" } },
  "checks": [
    { "id": "c1", "title": "Order without signing in", "from": "src/orders.js:12",
      "request": { "url": "http://localhost:3000/api/orders/1" },
      "expect": { "status": 401, "contains": ["unauthorized"] } },
    { "id": "c2", "title": "Someone else's order", "from": "src/orders.js:20", "as": "editor",
      "request": { "url": "http://localhost:3000/api/orders/2" },
      "expect": { "status": 404, "absent": ["buyer@test.local"] } }
  ]
}
```

- `status`, and texts for `contains` and `absent`, come from the handler's code, character for character as they stand in the raw answer (JSON has no space after `:` in most frameworks; a short piece such as the error code is safest; Russian letters written as `\u0430` in the answer are matched as letters). `title` is in the language of the steps, `from` is the line that decides.
- `logins` (optional): a sign-in request; its cookie is sent with every check that names it in `as`, and `token` is the path of a bearer token in its answer. A page the steps open that answers with a redirect or a refusal is opened again with these logins, so give one for each role that has pages of its own, even when no check needs it.
- Only reads and refusals: a request that succeeds and writes changes the data the steps rely on, and `--check` rejects it. Where the code lets a refusal through that the intent demands, the request would write: make it a step under "Likely bugs" instead.
- The checks run before the person starts, on the data as you prepared it: nothing that depends on a step, and nothing that uses up an attempt counter, a lock or a one-time code.
- What is sent and compared: `body` may be an object (sent as JSON) or a text (sent as is, for a broken body), `headers` may be added; redirects are not followed, so `expect` the `302` itself and in `location` a part of the address it leads to; a check takes only `status`, `location`, `contains`, `absent`. A write that goes to the sign-in page when nobody is signed in is a refusal too: `{ "status": 302, "location": "/login" }`, without `as`.
- A refusal that must leave the data alone gets a second check right after it: the same record read back, as it was.
- A parameter with a default or a limit (`page`, `limit`, `sort`, a date): one read that changes two of them at once, where they work together, and one for each kind of value the code treats differently: missing, zero or negative, not a number, above the limit, past the end.
- An answer that hides something from a role: `absent` names every hidden value and field the prepared data holds, not one of them.
- What the person sees in the page stays a step, also when the same refusal has a check: the message under the field, the hidden button, the redirect to sign-in. A step that only repeats a check is dropped.
- In `api` mode the person came to see the requests: the main requests and the errors that matter stay steps with `request`; what does not fit the limit goes to `checks.json`.
- Nothing fits (no server, a change in looks only): no `checks.json`.

An inventory line covered by a check ends with its id: `→ check c1`.

## 4. Write `steps.json`

Path: `<run folder>/steps.json`.

```json
{
  "title": "Email sign-in",
  "summary": "Added email and password sign-in, validation errors and Remember me.",
  "prepared": [
    { "label": "Stand", "text": "`http://localhost:3000`", "url": "http://localhost:3000" },
    { "label": "Sign in", "text": "`test@example.com` / `secret`" },
    { "label": "Data", "text": "User `locked@example.com` is locked" },
    { "label": "Wrong rows", "text": "Excel with two broken rows", "file": "bad-rows.xlsx" }
  ],
  "restore": ["Turn Remember me back on in Settings → Security (`settings.remember_me = true`)"],
  "scenarios": [
    {
      "id": "s1",
      "title": "Successful sign-in",
      "steps": [
        {
          "id": "s1-1",
          "do": "Open the sign-in page, enter `test@example.com` and `secret`, press Sign in",
          "expect": "Dashboard opens, the user's name is in the header",
          "url": "http://localhost:3000/login"
        }
      ]
    }
  ]
}
```

- `prepared` is shown above the steps: every address, login, record and file you prepared, one line each. `url` adds an Open button, `file` (a name inside `files/`) a Download button; if both are set, only Open is shown.
- `restore` and `cleanup` are not shown on the page. After Finish, `restore` is put back; `cleanup` is offered to the user.
- `request` (optional): an API call the page can run with a button: `{ "method": "POST", "url": "http://localhost:3000/api/orders", "headers": { "Authorization": "Bearer test" }, "body": { "items": [1] } }`. Only `http`/`https`, local stand only. See `templates/api.md`.
- `images` (optional): pictures in `files/` shown in the step (a mockup from `.bugless/references/` to compare with).
- In `do`, `expect` and `prepared`, text in `backticks` is shown as code and copied on click; keep each one within a line.
- Everything the person opens, types or copies (a page address, login, password, email, field value, SQL, command) goes in its own backticks, one value per pair: "open `http://localhost:3000/orders/3`, sign in as `adm@example.com` / `password`". Never a bare address or value.
- Names of buttons, pages, menu items and records in `do`: in «» (or “”), exactly as in the interface; the page copies them on click.
- Every step needs `do` and `expect` text, every `prepared` item a `label`. Ids: unique, letters, digits and `-` only. `url` only for `http` and `https` addresses.

Rules for steps:

- A scenario is one user journey from start to result. Edge cases (empty fields, wrong input, network errors, double clicks, permissions, long text, empty lists, narrow screens) go in as their own scenarios or steps wherever the feature touches them. A short check on a page, account or filter that another scenario already covers is a step of that scenario, not a scenario of its own that leads back there.
- The run is one walk through the app, and the shortest one: order scenarios and steps the way the person moves through the app, not by the parts of the feature. Do everything one account sees before signing in as another, and everything on one page with one set of filters, dates and language before changing them or leaving; never send the person back to what they already left to check one more thing there. A journey that needs two accounts (one approves, the other sees the result) stays one scenario, placed where the walk switches between them.
- A step that changes what later steps see (window width, language, a setting) comes after the steps that need the old state. If some still do, the next step's `do` starts by changing it back ("switch back to English, then …"): part of that step, not a step of its own.
- A step is one action and one checkable result. `expect` names at most three things to look at, all in one place (each message, value, state or count is one thing; a `- ` list of values of one kind is one thing). Count them before you write the step; with a fourth, split the step in two or turn values of one kind into a `- ` list; more things or several places (three different forms) are several steps. A person must be able to tell at a glance whether it matches.
- Several values to compare in one place (fields, rows, labels) go in `expect` as a list, one per line starting with `- `, after a short lead-in line: `` "Rows in file order:\n- `Name: Ann`\n- `Total: 1234.50`" ``. Such a list counts as one thing to look at. Never run the values together with commas. Lines are separated by `\n` in the JSON string; only `expect` shows lines and lists, `do` and `prepared` are one line each.
- `expect` states the result to compare against; it never leaves the person to work out what the right result is ("see whether X contradicts Y", "an understandable message", "either A or B"). If the code does not settle what should happen, leave it out of `expect` and name it in your report.
- Every `expect` follows from code you read. The change is described by its intent; behaviour around it (defaults, what is preselected, existing labels) you check in the code before stating it, or leave out.
- Never a step for starting, installing, finding login details, creating data, or putting things back: that is done and listed in `prepared`, or goes into `restore` or `cleanup`.
- Texts in `expect` are copied from the code, in backticks, character for character (`Проверьте формат email`, not «Неверный email»). Never invent a message, a status code or an error body; if the code shows none, the step says so ("no message appears") or there is no step.
- Numbers in `expect` (counts, totals, page numbers) that depend on earlier steps: count them again from the prepared data and every earlier step that adds, deletes or restores something. Compute every expected number (sums, totals, percentages, counts after several steps, dates) with a short `node -e` that uses the code's own formula, or ask the running app or API; never in your head. When a count is easy to get wrong, give the change instead ("one more than before") or the visible rows.
- A step that tests robustness (double click, Enter instead of the button, Back) says exactly what the person sees: the button's state and text while busy (from the code), how many records appear, where the page ends up.
- A cancel (Esc, «Отмена»): after a real change, expecting the old value back; a cancel on unchanged text passes even when it is broken. In general, a step must fail if its branch were broken (the filter ignored, the limit off by one): if it would still pass, change the input.
- A comparison or limit: one step with the value on the boundary that is still allowed and one with the first value outside it (`<= 20`: 20 and 21; free delivery `>= 3000`: 3000 and 2999), unless the browser makes the outside value impossible to enter (then that is the `expect`). A percentage or rounding: input data whose exact result has a fraction, so the direction the code rounds in shows, and the exact rounded number in `expect`.
- An action several roles may do: each of them does it at least once.
- Each pair of conditions that changes the outcome (from the combinations in your stock list) is reached at least once; a value checked only together with one other value does not show its own effect.
- After an import or upload: the imported content read back where it is shown (a Cyrillic name exactly as in the file), not only the count.
- A control whose state changes: its state in each step where it changes (initially, after the change, after success, after a failure), not only once.
- Each example the intent gives (a name, initials, a total) is reached from the prepared data in the plain state the intent describes, not only after other changes that alter the value.
- A list or table the feature shows: say which columns it has (name, email, role) and what its rows hold (each user with the email and role shown) in the step that first shows it to each role that sees it; headers alone are not enough. A list narrowed by owner, status or date: say how many rows it has and what is not in it, by name, from the prepared data. A state of the whole list (a full day, nothing free): say that every row shows it, and name the first and the last row. A text that changes with the role (`Ваша роль: Администратор` / `Зритель`): one `expect` per role the code tells apart.
- The first step on a new page names its heading. A block of numbers the page recomputes: the step that changes an input lists every line of the block with its value, not only the total.
- An answer that creates or returns a record (a step with `request`): name each field the code puts in it, in one `- ` list.
- A state that replaces a control with something else (a full slot, a sent form, a closed record): say what appeared and which button is gone.
- State that should survive a reload (page number in the address, a ticked box, a filter): the step's `do` reloads, and the `expect` says what is still there.
- After an action that changes stored state (cancel, delete, save, change a role), a step reads the same object back (a `GET` of that id, a reload of that page) and the `expect` says the new state; a read of another object does not count. What the action changes for someone else (a place passes to the next in the queue, a request is approved) is seen on that person's own page too. After a refused one, the read shows the old state.
- A change to someone's rights or role: check it in a session that person already has open (a second browser or private window signed in before the change), with no new sign-in, and say what that open session now can or cannot do.
- A message that disappears by itself: say after how long (from the code's timeout). An empty state: say everything the code hides or shows with it (counter, pager, buttons).
- A step that needs the browser's developer tools says where to look and how to keep it visible (Network with "Preserve log" on when the page navigates). Prefer what the page itself shows.
- Checks from `rules/always.md` and the templates (narrow screen, long text, double click, network down, console errors, Back after sign-out) get a step only when the code handles that case, and the `expect` says what that code does. When the code has no handling for it (no `catch` around a request, no `overflow-wrap` in the CSS, a button that is never disabled), do not write a step that expects good behaviour: put it in your report under "Not handled in code" with the place in the code. The exception is a case the intent asks for: then it is a likely bug (next rule).
- Where the code contradicts the intent from your prompt, or breaks on an input the feature accepts (a 500 or an uncaught error, data lost), write the step with the intended behaviour as `expect`, and list it in your report under "Likely bugs" with `file:line`. Only these steps may expect something the code does not do. A missing check that does not crash or lose data (a wrong type accepted, no length check on the server) goes under "Not handled in code", without a step that expects a refusal.
- A time window in the code (edit for 15 minutes, a link valid for an hour, a lock for 5 minutes): never skip it as "needs waiting". Prepare a record just inside the edge (created 14 minutes ago, written straight into the data with its time) so the person waits at most a minute or two, and say in the step how long to wait and what changes after it.
- Never a step that waits for a time of day on the real clock ("wait until 08:37"): if the project can pin its clock (a seed, an env variable, a time in the data), pin it in the preparation; otherwise place the data relative to now.
- Time-dependent data (today, tomorrow, "in an hour"): prepare it relative to the moment the person will check, say in the step how it is placed ("the reminder for today 23:30 you prepared"), and say in your report when the data stops fitting.
- Name the prepared data in the step ("add `Ibuprofen 200 mg` to the cart"), so the person never has to invent or look for it.
- Steps about appearance ("nothing overlaps on a narrow screen") only when the CSS settles the result (a media query, `flex-wrap`, `overflow-x: auto`, `overflow-wrap`); name that rule to yourself before writing the step. With no such rule, "no horizontal scrolling" or "all buttons visible" is a guess: leave it out or put it under "Not settled". Long words without spaces only wrap where the CSS says so.
- A state that takes many repeated actions to reach (an empty list after deleting eight rows, page 3 of a long list): prepare it and list it in `prepared`; the person does the action once.
- Add `url` when a step starts on a specific page.
- Stay within the step limit of the mode (section 0): fewer, but meaningful.

## Recheck

If your prompt names a source run, you are repeating some of its steps after fixes. Sections 2–5 still apply, with these differences:

- Instead of section 1, read the source `steps.json` and `results.json`, and the commits or changes made since then for the fixes.
- Copy the source `checks.json`, if there is one, into the run folder and correct the checks whose answer the fixes changed on purpose: a fix can break a refusal that worked before.
- Keep only the steps your prompt lists, with their scenario, `id`, `do`, `expect`, `url`, `request` and `images`. Rewrite a step only where the fix changed the flow it describes. Keep the source order unless it sends the person back and forth; then reorder scenarios, and steps within a scenario, by the walk rules in section 4; a step never moves to another scenario. If a kept step changes something later kept steps depend on and the step that changed it back was not kept, the next kept step's `do` starts by changing it back. Drop scenarios left with no steps. `title` is the source title marked as a recheck, in the steps' language; `summary` says what was fixed since the source run.
- Prepare the data again: the source's `restore`, and its `cleanup` if the user agreed, were applied after it finished, so settings may be back and records gone. Reuse what is still there; copy the source `files/` your steps still need.
- For each kept step, copy its media from `<source>/media/` into `<run folder>/files/` with `cp` (do not open the files) and add what was seen before and what was fixed:

  ```json
  "previous": { "status": "fail", "comment": "500 in the console", "media": ["s2-1-1765464800000-c3d4.webm"],
                "fix": "Empty fields are checked before sending (`src/LoginForm.tsx:31`)" }
  ```

  A step your prompt lists as touched by a fix passed last time: `"status": "pass"`, and its `fix` says what changed next to it and that it is repeated for that reason ("Repeated because of a fix nearby: the limit is now checked on the server (`src/orders.js:41`)"). Its `do` and `expect` stay as they were unless the fix changed them on purpose.

  `status` and `comment` come from the source `results.json`; `media` lists the same files by bare name inside `files/` (drop the `media/` prefix); `fix` is one or two lines from your prompt about what changed for this step, with `file:line`. A source file that is missing: leave it out and say so in your report. The page shows "Before" and "What was fixed" side by side above the status buttons. See `examples/email-sign-in-again/`.

## 5. Check and report

Run `node "<bugless server.js>" "<run folder>" --check` (the path to `server.js` is next to this guide). It also checks that every `prepared` file exists in `files/`. A `warning: step …: expect looks like N things` line means that `expect` almost surely holds more than three things: split the step or drop the least useful check, and run the check again (the count is rough, so one leftover warning on a step you recounted by hand is fine). A `warning: inventory.md quotes …` line names a page text your stock list points to a step for, while no step mentions it: add it to the step, or point the line to the report if it really has no step. A warning about a text from `facts.md` that no step, inventory line or report mentions: trace it, or list it under `Not user-visible`. A warning about a quoted text that is not in the code: copy it again from the code, character for character. A warning about the wording (`does not say what is seen`, `is a guess`, `do holds a check`): name the text, value or place the person will see, and keep `do` to the action. Fix `steps.json` until it prints `bugless: ok`, at most three attempts; if it still fails, start your reply with `bugless: failed: <the error>`.

Before that, go through `inventory.md` once more: every entry points to a step that really says it, or to a line in the report. Then read every `expect` once more and count what it asks the person to look at; rewrite any with four or more things (split the step, or turn values of one kind into a `- ` list). Count strictly: `5 строк, первая …, последняя …, итог …` is four things, and "no dialog appears" or "the field keeps its value" is a thing too.

Then reply with no more than 15 lines, in this order (leave out a heading with nothing under it):

- `bugless: ok, N scenarios, M steps, K checks` (without the checks if they are not yours);
- prepared: what you created, one line;
- restore and cleanup: the items you put into each, or "nothing";
- Likely bugs: where the code contradicts the intent or breaks, with `file:line` and the step that will show it;
- Not handled in code: cases from `always.md` and the templates the code has no handling for, with `file:line`, and no step;
- Could have broken: old places from `uses` that have no step, with `file:line`;
- Not settled: what neither the code nor the intent decides, and the step it concerns, if any;
- anything you could not prepare, and the step that covers it.

## Before you finish

Before the final `--check` and your reply, go through these once more; they are the rules broken most often:

- Every `expect`: at most three things, counted strictly; a fourth is another step.
- Every text in `expect` is copied from the code, in backticks, character for character, with no «…».
- Every `facts.md` line and every `Promises` line is traced in `inventory.md`.
- Every comparison and limit: the allowed boundary value and the first one outside; every rounding on a fractional result.
- Every number recomputed with `node -e` in the order of the steps.
- Sign-in missing, someone else's or a missing id, the same value again, the defaults: each has a step or a check where the code handles it.
- Every `uses` and `removed` line of `facts.md` has a step, a reason or a report line.
- No step makes the person wait for a time of day on the real clock; set the clock or the data's times in the preparation instead.
- No two steps check the same branch, and the person is never sent away from a page and back to check one more thing.
