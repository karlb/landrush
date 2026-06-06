# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Land Rush is an auction-based multiplayer web game played in the browser. It is a small Flask app backed by SQLite. Keep changes minimal and dependency-light.

## Commands

- Run dev server: `make run-dev` (Flask on port 5001, auto-reloads on `schema.sql` changes too)
- Type check: `uv run mypy landrush`
- Install/sync deps: `uv sync`

There is no test suite, no linter config, and no build step.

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
- **Auctions resolve lazily, on HTTP requests.** There is no background worker. `Game.ready_for_auction` returns true when all players have bid OR `next_auction_time` has passed; resolution is triggered from within `show_game` (and on bid submission). A game with no traffic does not advance. (`apscheduler` is a listed dependency but is not used in the code.)
- **Persistence pattern is always:** mutate the `Game` object, then `queries.save_game(g.db, **game.as_db_dict())` and `g.db.commit()`. `as_db_dict()` pickles state and converts datetimes to timestamps.
- **Player identity is URL-secret based.** Players are identified by a random `secret` in the URL (`/game/<id>/<secret>`), persisted in a cookie. There is no login.

## Deployment

Runs under uWSGI behind nginx (`uwsgi/`, `Procfile`: `wsgi: landrush:app`). Deployed via piku. The SQLite DB lives at `instance/main.sqlite3` (gitignored). The README still mentions Google App Engine, but the live deployment is the uWSGI/nginx setup.

### Environment variables

- `SMTP_SERVER` (required for mail), `SMTP_PORT` (default 2525), `SMTP_USER`, `SMTP_PASSWORD` — if credentials are missing, mail is logged instead of sent.
- `SECRET_KEY` defaults to `"dev"`; set a real one in production.
