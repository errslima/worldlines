# Notes for agents

- `README.md` is the source of truth for requirements, decisions, constraints and deployment.
  Read it first and update it when a requirement or decision changes.
- Run `uv run pytest` (including the Playwright tests in `tests/test_browser.py`) before
  deploying with `./deploy/deploy.sh`.
- The path rules live only in `static/assets/worldline.js`. Reuse them; don't reimplement them.
- Never commit secrets, the database or the admin password hash.
