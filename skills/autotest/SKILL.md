---
name: autotest
description: Turn the steps a person checked in a finished bugless-lite run into automated tests in the project's own test framework, so the same bugs cannot come back unnoticed. Use after a run where the steps passed, after a recheck, or when the user asks to automate the checks.
argument-hint: "[run] [step numbers or focus]"
---

# bugless-lite autotest

Arguments: `$ARGUMENTS`

A run checks the feature once. This keeps it checked.

**Keep the context small (hard rule).** Read one run only, and only its text: `steps.json`, `results.json`, `checks.json`, `checks-result.json`. Never open its images, videos or archives, never read other runs, take no screenshots.

1. **Pick the run**: the one named, otherwise the latest folder in `.bugless/threads/` by name whose `results.json` has `finished: true`. None: say so and stop.
2. **Pick what to automate.** Steps with status `pass`, and checks with `ok: true`. A step that is `fail` or `issue` describes a bug that is still there: name it, and leave it until a recheck passes. First the steps that were broken and now pass (`previous` in a recheck), then the main path, limits, rights, and saved state read back. Leave out what needs a person's eye (looks, wording, feel) and what a test in the project already covers. Narrow to the steps or focus the user named. About ten tests are worth more than thirty.
3. **Use what the project has.** Find its test framework, folders, helpers, fixtures and command (`package.json`, config files, two or three neighbouring tests) and write in the same style. Choose the cheapest level that would catch the break: a rule or a limit in a unit test, a status code or rights in an API test, a journey through pages in a browser test, only if the project has one. No framework at that level: do not add a dependency by yourself. Say in one line what you would add, and ask.
4. **Write the tests.** One behaviour each, named after it, with the step in a comment (`bugless-lite s2-3`). Each creates its own data and does not rely on the run's records, their ids or today's date. Take expected values from the step's `expect`, not from what the code returns now. No fixed sleeps: wait for the state. No passwords or tokens from the run except the project's test ones.
5. **Prove each test can fail.** Run the new tests: all pass. Then break the line of code each one guards (flip the comparison, drop the check), see that test fail, and put the line back exactly; `git diff` of the code must be the same as before. A test that stays green while the code is broken checks nothing: fix it or delete it. Run only the new tests, then the files you touched.
6. **Report** in at most 10 lines: the files, how many tests and which steps they cover, the command to run them, the steps left to people and why, and the steps still broken. Do not commit unless the user asks.
