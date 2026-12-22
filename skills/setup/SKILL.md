---
name: setup
description: "Set up bugless-lite in this project once: create .bugless/ with context (how to run the stand, test logins, how to create data), project rules, own templates and references, filled from the repository. Use before the first bugless-lite run, or when the user wants to teach bugless-lite about the project."
---

# bugless-lite setup

1. If `.bugless/` is missing at the project root (git root, or the working directory outside git), copy `${CLAUDE_SKILL_DIR}/../../project-template/.bugless/` there.
2. Fill `.bugless/context/project.md` from the repository, not from guesses: `CLAUDE.md`, `README`, `package.json` scripts, `Makefile`, compose files, `.env.example`, seeders and factories. Write: how to start the stand and its address; test users and roles (only test ones, never real passwords); how to create test data; what matters most in this product. Mark what you could not find as `TODO`.
3. Look at the code to suggest project templates: if the product has a recurring kind of feature that the plugin templates (`${CLAUDE_SKILL_DIR}/../../templates/`) do not cover (for example "a new report", "a new integration"), draft one in `.bugless/templates/<name>.md` in the same format.
4. Put 3–5 project rules into `.bugless/rules.md` that follow from the code (languages to check, roles, the admin panel, a mobile app next to the web).
5. If there are design mockups in the repo, copy or link them into `.bugless/references/`.
6. Tell the user in at most 8 lines what you filled, what is `TODO`, and ask only for the `TODO` items. Save the answers into the same files.
