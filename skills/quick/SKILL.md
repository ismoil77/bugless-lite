---
name: quick
description: Quick manual check (at most 7 steps) of the feature built in this session, in the bugless-lite checklist. Use when the user wants a fast smoke check before moving on.
argument-hint: "[focus]"
allowed-tools: Bash(node "${CLAUDE_SKILL_DIR}/../bugless-lite/server.js":*), Bash(node "${CLAUDE_SKILL_DIR}/../bugless-lite/facts.js":*), Bash(node "${CLAUDE_SKILL_DIR}/../bugless-lite/preflight.js":*), Bash(node --version)
---

Read `${CLAUDE_SKILL_DIR}/../bugless-lite/SKILL.md` and follow it exactly as if it had been called with the arguments `quick $ARGUMENTS`. `${CLAUDE_SKILL_DIR}` in that file means `${CLAUDE_SKILL_DIR}/../bugless-lite`.
