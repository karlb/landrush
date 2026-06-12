# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Land Rush is an auction-based multiplayer web game played in the browser. It is a small Flask app backed by SQLite. Keep changes minimal and dependency-light.

## Commands

- Run dev server: `make run-dev` (Flask on port 5001, auto-reloads on `schema.sql` changes too)
- Type check: `uv run mypy landrush`
- Run tests: `uv run pytest` (game-rules tests in `tests/`; no Flask/DB needed)
- Install/sync deps: `uv sync`

There is no linter config and no build step.

## Architecture

The whole app is ~1000 lines across `landrush/`. Routes, persistence, game rules, board geometry, AI, and email are each one file.

- `__init__.py` — the Flask app: all routes, the `NewGameForm` (WTForms), DB connection lifecycle, and the schema-on-first-use bootstrap. A new SQLite connection is opened per request in `before_request` and closed in `after_request`.
- `model.py` — `Game` (a dataclass) and `Player`. Holds all game rules: auction resolution, money distribution, payouts, AI seat-filling, turn advancement.
- `field.py` — board geometry: `Board`, `Land`, `Field`. A board is a grid of `Field`s grouped into `Land`s; lands are randomly merged at creation. Owns neighbor/island/distance calculations.
- `ai.py` — AI player names and bid calculation.
- `mail.py` — turn-completion email via SMTP (configured through env vars; see below).
- `schema.sql` — both the table definition and all SQL queries, loaded via **aiosql** (`-- name:` comments define query functions like `queries.save_game`, `queries.get_game`).

Jinja template filters are registered in `__init__.py` (only `money` is used by the templates).

### Key design decisions

- **The entire game state lives in one pickled column.** The `game.state` dict (board, players, current/upcoming/last auctions) is `pickle.dumps`'d into the `state` column on save and unpickled in `Game.__post_init__`. Most game columns in the table are duplicated config/status fields for querying; the real object graph is the pickle. This means: editing `Board`/`Land`/`Field`/`Player` shapes can break unpickling of existing saved games, and you cannot query into game internals via SQL.
- **Auctions resolve on HTTP requests and on a background tick.** `Game.ready_for_auction` returns true when all players have bid OR `next_auction_time` has passed; resolution is triggered from within `show_game` (and on bid submission) and, so that games advance and notifications fire even with no traffic, from a one-minute apscheduler `BackgroundScheduler` tick (`resolve_due_auctions` in `__init__.py`). The tick uses its own DB connection and a `BASE_URL` request context (so `game.url()` works without a request) and skips a single broken/legacy game rather than aborting. **It must run exactly once:** under uWSGI it starts only in worker 1 via `uwsgidecorators.postfork`; the dev server starts it only in the reloader child. If you add workers/processes, keep that single-runner invariant or auctions will double-resolve. `enable-threads = true` in `uwsgi/landrush.ini` is required for the scheduler thread.
- **Two notification channels: email and web push.** Both fire from `resolve_auction` (`mail.turn_finished` + `push.turn_finished`) and both honor the per-player `notify` switch (`"turn"`/`"off"`). Web push uses VAPID (`pywebpush`); subscriptions live on `Player.push_subscriptions` (so read them with `getattr(p, "push_subscriptions", [])` for games pickled before the field existed). The service worker is served at the site root (`/service-worker.js` route) so its scope covers `/game/...`.
- **Persistence pattern is always:** mutate the `Game` object, then `queries.save_game(g.db, **game.as_db_dict())` and `g.db.commit()`. `as_db_dict()` pickles state and converts datetimes to timestamps.
- **Player identity is URL-secret based.** Players are identified by a random `secret` in the URL (`/game/<id>/<secret>`), persisted in a cookie. There is no login.

## Deployment

Runs under uWSGI behind nginx (`uwsgi/`, `Procfile`: `wsgi: landrush:app`). Deployed via piku. The SQLite DB lives at `instance/main.sqlite3` (gitignored). The README still mentions Google App Engine, but the live deployment is the uWSGI/nginx setup.

### Environment variables

- `SMTP_SERVER` (required for mail), `SMTP_PORT` (default 2525), `SMTP_USER`, `SMTP_PASSWORD` — if credentials are missing, mail is logged instead of sent.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_CONTACT` — for web push. If `VAPID_PRIVATE_KEY` is unset, push is skipped (logged), exactly like missing SMTP creds. `VAPID_CONTACT` defaults to `mailto:karl@karl.berlin`.
- `BASE_URL` — absolute site URL (e.g. `https://landrush.karl.berlin`) used by the background scheduler to build notification links. Defaults to `http://localhost:5001` (the dev server).
- `SECRET_KEY` signs the session cookie. Required in production: the app refuses to boot without it unless `FLASK_DEBUG` is set (the dev server, which falls back to `"dev"`).

#### Generating VAPID keys

```sh
uv run vapid --gen                    # writes private_key.pem + public_key.pem
uv run vapid --applicationServerKey   # prints the base64url public key -> VAPID_PUBLIC_KEY
# Derive the base64url private key for VAPID_PRIVATE_KEY:
uv run python -c "from py_vapid import Vapid01; import base64; v=Vapid01.from_file('private_key.pem'); print(base64.urlsafe_b64encode(v.private_key.private_numbers().private_value.to_bytes(32,'big')).rstrip(b'=').decode())"
```
