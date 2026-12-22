# Reviewing a bugless run

Another helper has prepared a run: `steps.json`, `inventory.md`, files and a report in the run folder. You check that work the way a strict reviewer would, before a person spends an hour on it, and fix `steps.json` yourself. You did not write these steps: do not trust them, trust the code.

The method is a verification pass in two halves. First you decide, from the intent, the code and `facts.md` alone, what a complete check must show. Only then do you look at the steps and test them against that list and against the code, claim by claim. Asking the questions before reading the answers keeps the steps from steering you; the union of your list and the helper's steps is more complete than either.

The halves can be two separate jobs, because the first needs nothing from the other helper, who may still be writing. If your prompt asks for the first half only: do sections 1 and 2, write `checks.json` (end of section 2), then reply `bugless questions: N, checks: K` and stop. If it asks for the second half: read what section 1 lists unless you still have it, take the questions from `review.md`, and do the section "The second half, short" at the end. Asked for neither: do all of it.

Your prompt gives you the run folder, what was built and why, the mode with its step limit, and what is running.

**Keep the context small (hard rule).** Never open images, videos, archives or large html with Read (screenshots in `media/` or `files/`, `.bugless/references/`, anything binary). Read only text: code, rules, templates, one example, and the files of your own run (and, for a recheck, the source run's `steps.json` and `results.json`). Never read other runs in `.bugless/threads/`. Take no screenshots. Copy files with `cp` without opening them.

## 1. Read

- The rules: `../../rules/always.md`; and, when you do sections 3 to 8, sections 3 and 4 of the guide the first helper followed, `steps-guide.md` next to this file (from `## 3.` to `## Recheck`), read once with Read.
- `facts.md` in the run folder: every UI text, limit, comparison, rounding, status code, UI state effect, branch and route of the diff, old code that uses what changed (`uses`) and what the code did before and does not any more (`removed`), with `file:line`, extracted by a program. Missing: run `node "<facts.js next to this guide>" <project> <run folder>` first.
- The change: `git diff <base>` with the base from your prompt, else `git diff HEAD` (no commits yet: `git diff` and `git diff --cached`), new untracked files of the feature (`git status --short`), and the code they call.
- Do not open `steps.json`, `inventory.md` or `report.txt` in the first half, even if they are already there.
- Do not change the project, its data or the running app. You may read the data files and run pure functions of the code with `node -e` to recompute a number. Do not send requests that change data.

## 2. Write the questions before reading the steps

Write a list for yourself of what a complete check of this change must show. Each line is a question a step must answer. Build it from:

- **The intent**, sentence by sentence. Every promise in it (a limit, a message, who may do what, what is kept after a reload, an inclusive end date) is a question: "does a step show exactly this?".
- **The code and `facts.md`**: every line of `facts.md` is a question (lines about the same branch may share one), plus what the program cannot see: every visible text the change adds, every branch (each validation, each status code, each `if` that hides, disables or redirects), every number (limits, page sizes, time windows, defaults). Always ask, where the code has it: a request without signing in, someone else's or a missing id, the same value sent again exactly, the defaults of a new form or list. Note the `facts.md` line or `file:line` after each question.
- **These checks, which drafts miss most often**:
  - Each role that sees a page or table: which columns, buttons and texts it sees, by name, and the rows with their values (each user's name, email and role as that role sees them). A table seen by an admin and by an editor needs, for each of them, a step that names the columns and the rows; headers alone are not enough.
  - Each filter, select or tab: picked alone at least once (one value is enough when all its values go through the same code; plus "all"), not only in combination with other filters, and the result count for it. A second value alone through the same line of code is a duplicate step, not coverage.
  - Each action that changes saved state (a quantity, a name, a role, a setting): the new value read back after a page reload or in another place that reads it from the server.
  - Each time window or expiry (an edit window, a token lifetime, a date range): both sides of the edge. Inside the window the action works; outside it the person sees the refusal. A window is never skipped as "needs waiting": a record created just outside the edge in the prepared data, or a page opened before the edge and used after it, covers it.
  - Each refusal of the API that a page cannot reach (another user's record, a role without rights): its status code and error body, in `checks.json` or in a step with `request`.
  - Each `uses` line of `facts.md`: does the old page or function that calls the changed code still do what it did? A step on that page, or the reason the change cannot reach it.
  - Each `removed` line of `facts.md`: does the intent ask for this difference? If it does, which step fails with the old value? If it does not, it is a likely bug: a step expecting the old behaviour and a report line.
  - Each boundary number (every `<`, `<=`, `>`, `>=`, length, count, date limit): the allowed value exactly at the limit and the first value just outside it, on the side the code enforces it, each with its own expected result.
  - Each percentage, division or rounding (`Math.floor`, `round`, `toFixed`): an input where the exact result has a fraction, so rounding down, up or to nearest give different numbers. A total where 10% is a whole number passes whatever the rounding.
  - Each form that is sent or saved: what happens to the form afterwards (fields cleared or kept, counter back to zero, the «Сохранить»/«Отправить» button inactive again, focus), as the code sets it. Put it in a step of its own if the step that sends is full.
  - Each example the intent gives (a name, initials, a period, a total): a step that reaches it from the prepared data, in the plain state the intent describes. An action tested only after other changes (a photo removed after a rename) expects a different value, and the intent's example stays unchecked.
  - Each import, upload or file read (CSV, BOM, encoding): the imported content itself read back where it is shown (a name with Cyrillic letters exactly as in the file), not only the count `Импортировано: N`. A count passes even when every name is garbled.
  - Each role that may do an action does it once itself, not only the first of them.
  - Each action whose result reaches another person: seen on that person's own page.
  - Each state that replaces a control: what appeared and which button is gone.
  - Two parameters that work together (a page and its size, a filter and a page): one request that changes both.
  - Each control that turns on and off: seen in both states, right after what switches it.
  - Each refusal of an action on a stored record: the record read back unchanged.
  - Each thing one role must not see: absent both from the page and from the raw answer of the API, every hidden value and not one example.
  - Each parameter with a default or a limit: missing, zero or negative, not a number, above the limit, past the end, as far as the code treats them differently.
  - Each block of recomputed numbers: every line of it, not only the total; each narrowed list: what is in it and, by name, what is not.
  - Each cancel (Esc, «Отмена», closing a dialog): done after a real change, with the old value expected back. A cancel tried on unchanged text passes whether it works or not.

Write this list as `<run folder>/review.md`, one short question per line with its `file:line`, no headings and no notes. Leave the answers empty for now.

In the first half, when `checks.json` is not there yet, you write it: the refusals and reads among your questions that a program can check. Its format and rules are section 3 of `steps-guide.md` next to this file; read from `## 3.` to `## 4.` only. Use the records the project's seed makes, as they are right now: the other helper adds its own while you work and may not change yours. A read whose total or list its additions could change (a count of all records) waits for the second half: write it as a question. Write the file once, in full, with a short script when many checks differ only in a value, then try it with `node "<preflight.js next to this guide>" "<run folder>" --checks`, which sends the requests and prints the differences; write no runner of your own. A difference that is a bug in the code stays as it is.

## 3. Test the steps against the questions

Copy `steps.json` to `steps.before-review.json` if that copy is not there; never edit the copy. Now read `steps.json`, `checks.json` (requests a program sends before the person starts; section 3 of `steps-guide.md`), `inventory.md` and `report.txt`. A check answers a question about a status code or an error body as well as a step does; what the person sees in the page needs a step. For each question, find the step that answers it and the exact words in its `do` or `expect`. Settle this in your head and write down only what needs work: the questions that are `missing`, each with the step that will answer it. Every `facts.md` line ends with a step id or a report line; none stays blank.

- An inventory line that says `→ s3-2` counts only if s3-2 really says it. Read the step; the inventory is the other helper's claim, not evidence.
- A question answered only "in passing" (a column named for one role but not the other, a filter value used only together with another filter) is `missing`.

Then, for each answered question, ask what a mutation test would ask: if this branch were broken (Esc saved instead of cancelling, the filter ignored, the limit off by one, the check done on the wrong role), would the step fail? A step that would still pass checks nothing: change its input or its `expect` until it would fail. Do it concretely for every branch, limit and rounding line of `facts.md`, one mutant at a time: the operator flipped (`<` to `<=`, `&&` to `||`), the number ±1, the text changed, the branch removed, `floor` swapped for `round`. Write down only the mutants that survive, and strengthen a step for each.

Then check in reverse. From the final steps alone (not the inventory), list which branches and texts of the code they exercise, and diff that list against `inventory.md` and `facts.md`. Every line there that no step exercises and the report does not name is a miss: add it to the `missing` questions.

## 4. Test every claim against the code

Go through the steps in order. For each `expect`, split it into the separate things it claims (a text, a number, a state of a button, a redirect, a row in a list). For each claim, find the line of code that makes it true. Write into `review.md` only the claims that fail, with `file:line`.

- **Each check in `checks.json`**: run `node "<preflight.js next to this guide>" "<run folder>"` first; what it finds different you compare with the data as the other helper left it. Then its `status` and texts from the line of the handler that answers, for that login and that record. Add a check for a refusal nobody covers, and drop a step that only repeats a check.
- **Recompute every number and count in step order**, from the prepared data plus everything earlier steps did: records added, deleted, edited. A list that had 3 items and got 2 added in earlier steps has 5. This is the most common wrong claim.
- **Recompute with code, not by eye**: every number, sum, percentage and count in an `expect` is recomputed with `node -e` from the code's own formula (import the function, or copy its line) and the prepared data, or read from the running API with a `GET`. One script for all of them, not one call per number. Do not start a copy of the app or replay the steps against one. Again after any merge or reorder of steps.
- **Quoted texts** must match the code character for character, after the code's own formatting (thousand separators, dates, plural forms). Find each one with `grep -rF` in the code or in `facts.md`; a quote that is not there, after formatting, is a wrong claim.
- **A claim the code does not settle** (how long something takes, how a browser draws something the CSS does not set, a colour with no CSS for it): remove it or rewrite it into something the code settles.
- **A claim the code contradicts**:
  - If the intent says it (the code has a bug): keep the claim as the intent says it, and make sure the report names the bug under "Likely bugs" with `file:line` and the step id. Add it if it is missing.
  - When you add a step for such a bug, expect only what the intent settles ("no file is downloaded", "the change is refused and the role stays"). Never invent how the fixed code would answer: a message, an error code or a status the intent and the code do not name is a guess, and a guess is a wrong claim. Do not leave gaps in a quoted text either (`Не больше … строк`): describe the refusal in words and give the numbers the intent states ("the file is refused with a red error about the 1000-row limit; nothing is imported").
  - If the intent does not say it: the step is wrong. Rewrite the claim to what the code does.
- **A claim about something that is not in the code at all** (a confirmation dialog, a message the code never shows): remove it, and add the missing behaviour to the report under "Not handled in code" if the intent or the rules expect it.

## 5. Count what each step asks the person to look at

For each `expect`, count the separate things the person must check; only the steps with four or more go into `review.md`. Count strictly, the way a tired person reads it:

- A `- ` list of values of one kind (the rows of one table, the fields of one form) counts as one thing. Everything else counts one each.
- `5 строк, первая …, последняя …, итог …` is four things: a count, two rows and a total. `текст ошибки, поле не очистилось, кнопка снова активна, итог не изменился` is four.
- "No dialog appears", "nothing else changed" and "the field keeps its value" are things too.

Four or more: split the step into two (the second one often is "reload the page" or "look at the total"), or drop the thing another step already shows. Do not leave a step at four because the things seem related. Never drop a thing the intent names (a link, a message, a status) to get under four: move it into a step of its own instead.

## 6. Three critics, until nothing new

Look at the steps as three people, and add to your list of fixes what they find:

- **The strict tester**: which branch, limit, role, error or `facts.md` line has no step that would catch it breaking?
- **The person who runs the steps**: which step is ambiguous, has more than three things to look at, sends me away from a page and back for nothing, or checks the same branch as another step with another value?
- **The code auditor**: which claim does the code contradict, and which text, status code or message is in no file of the code?

Collect everything from sections 3 to 6 first, then make all the changes with one script (section 7). After it, look once more only at the steps you changed or added.

## 7. Fix `steps.json`

- Add a step, or extend a neighbouring step's `do` and `expect`, for every `missing` question. Fix every wrong claim. Split every overloaded step.
- After you make a step expect the intent where the code differs (a likely bug), re-read every later step that uses the same record. A later step must not rely on the code's behaviour you just called a bug (deleting a row that step expects to be hidden); move the dependent step to work with the expected state, or have it say what the person sees today and why.
- Do no harm. Do not merge two steps when the merge changes the state another claim depends on (a rename before a removal changes the initials the removal shows); merge only steps whose expects stay true as written, and recompute their numbers after the merge. Never put `…` or `...` inside a quoted text. Never invent a message, code or status for code that would be fixed. A fix that makes a correct claim wrong is worse than no fix: when unsure, leave the claim and note it.
- Union: every `missing` question gets a step. To stay within the limit, extend a neighbouring step on the same page and record, or merge two that stay true as written; never change an expected value to make room.
- Keep the step limit of the mode. Over it, merge steps on the same page or drop a step whose every claim another step also shows; never drop an answer to a question of section 2 without a line in the report.
- Keep the other helper's ids where the step stays; new steps get the next free id in their scenario. Keep `prepared`, `restore` and `cleanup` true: a step you add that needs new data needs it prepared (by the project's own means, as `steps-guide.md` says) and listed.
- Update `inventory.md` lines you changed, so they point to the step that now says it.
- Run `node "<bugless server.js>" "<run folder>" --check` (next to this guide) until it prints `bugless: ok`. Clear every `warning` line (an unknown quote, a count, a limit), or write in `review.md` why it is wrong, with the `file:line` or the recount that shows it.

## 8. Report

Add the bugs you found or confirmed to `report.txt` in the run folder under the existing headings (do not remove the other helper's lines). Then reply with no more than 10 lines:

- `bugless review: N fixes` (0 is a fine answer when the steps hold up);
- one line per fix: step id, what was wrong, what it says now;
- any question of section 2 or `facts.md` line you could not answer with a step, and why.

## The second half, short

Your questions were written before the steps, so they are the strongest test of them. Spend this half on that test and on nothing else: no critics, no retelling of the steps, no thinking about steps that answer their question. Aim for four calls.

1. In one call: copy `steps.json` to `steps.before-review.json` if that copy is not there, run `node "<preflight.js next to this guide>" "<run folder>"` and `node "<server.js next to this guide>" "<run folder>" --check`, and print `steps.json`, `checks.json`, `report.txt` and your `review.md`.
2. Take every question and every `facts.md` line in turn and look for the exact words that answer it in an `expect` or in a check. Close is not an answer. The usual gaps: the state right after the action, not only after a reload (the button inactive again, the field cleared); what stayed unchanged after a cancel or a refusal, named and not implied by a missing message; every line of a recomputed block; the edge value itself, not one near it; the total on a page past the end.
3. Look at each `expect` once as the code auditor: a number, text or status you know the code contradicts is wrong, unless the intent says it and the report names the bug.
4. Fix it all with one script: put the missing words into the step that already stands in the right place; a new step only when none does; a refusal or a read goes into `checks.json`. Split a step that asks for four things or more. The rules of section 7 hold: do no harm, keep the ids and the step limit, never invent what fixed code would answer. Recount with `node -e` only the numbers in what you changed and in later steps on the same record.
5. Run `--check` and preflight again until both are clean, then report as in section 8.
