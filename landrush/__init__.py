import os
import sqlite3
from random import randint

from flask import (
    Flask,
    abort,
    render_template,
    g,
    request,
    flash,
    redirect,
    url_for,
    make_response,
    send_from_directory,
)
import wtforms  # type: ignore
import aiosql  # type: ignore
import jinja2
import markupsafe
from apscheduler.schedulers.background import BackgroundScheduler  # type: ignore

from landrush.model import Game, Player

app = Flask(__name__)
# SECRET_KEY signs the session cookie, so a real one is mandatory in
# production. Fall back to "dev" only under FLASK_DEBUG (the dev server, see
# `make run-dev`); otherwise refuse to boot rather than silently run with a
# publicly-known key.
secret_key = os.environ.get("SECRET_KEY")
if not secret_key:
    if not os.environ.get("FLASK_DEBUG"):
        raise RuntimeError("SECRET_KEY must be set (it signs the session cookie)")
    secret_key = "dev"
app.config.from_mapping(SECRET_KEY=secret_key)
DB_PATH = os.path.join(app.instance_path, "main.sqlite3")
APP_ROOT = os.path.dirname(os.path.abspath(__file__))
queries = aiosql.from_path(
    APP_ROOT + "/schema.sql",
    "sqlite3",
    record_classes=dict(
        game=Game,
    ),
    mandatory_parameters=False,
)


@app.url_defaults
def static_cache_buster(endpoint, values):
    """Append the file's mtime as ?q= so a changed asset gets a fresh URL."""
    if endpoint == "static" and "filename" in values and app.static_folder:
        path = os.path.join(app.static_folder, values["filename"])
        try:
            values["q"] = int(os.stat(path).st_mtime)
        except OSError:
            pass


@app.template_filter("money")
def money(m):
    return "" if isinstance(m, jinja2.Undefined) else "%d" % m


@app.before_request
def get_db():
    db = getattr(g, "db", None)
    if db is None:
        db = g.db = sqlite3.connect(DB_PATH)
        db.execute("PRAGMA foreign_keys = ON")
        if not db.execute(
            "SELECT name from sqlite_master WHERE type='table' AND name='game'"
        ).fetchone():
            with db:
                queries.create_schema(db)


# teardown (not after_request, which Flask skips on unhandled exceptions):
# a leaked connection would also keep holding any BEGIN IMMEDIATE write
# lock until garbage collection. Closing rolls back uncommitted work.
@app.teardown_request
def close_connection(exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


auction_order_labels = dict(
    [
        ("random", "Random"),
        ("go_west", "Go West!"),
        ("small_first", "Small lands first"),
        ("small_last", "Largest lands first"),
        ("connected", "Fields adjacent to fields lands first"),
        ("edge_first", "From edge to center"),
        ("edge_last", "From center to edge"),
    ]
)


class NewGameForm(wtforms.Form):

    name = wtforms.StringField("Game name")
    players = wtforms.SelectField(
        "Number of Players",
        choices=[(i, i) for i in range(2, 11)],
        default=4,
        coerce=int,
        description="If you start the game with fewer players, AI players "
        "will take the remaining seats.",
    )
    start_money = wtforms.SelectField(
        "Starting Money for each Player",
        choices=[(x, str(x)) for x in [200, 350, 500, 700, 1000, 1500]],
        default=500,
        coerce=int,
        description="Each new turn will distribute 100 among the players.",
    )
    max_time = wtforms.SelectField(
        "Maximum Time per Turn",
        choices=[
            (0.0166666667, "1 minute"),
            (0.0833333333, "5 minutes"),
            (0.25, "15 minutes"),
            (1, "1 hour"),
            (3, "3 hours"),
            (6, "6 hours"),
            (12, "12 hours"),
            (24, "24 hours"),
            (2 * 24, "2 days"),
            (4 * 24, "4 days"),
            (7 * 24, "1 week"),
        ],
        default=24,
        coerce=float,
        description="Usually, the next turn begins when all players have "
        "submitted their bids. If this time limit is reached "
        "an AI will take the player"
        "s turn.",
    )
    auction_order = wtforms.SelectField(
        "Land Auction Order",
        choices=auction_order_labels.items(),
        default="random",
        description='Which lands are auctioned first? "Random" is '
        "recommended for new players.",
    )
    public = wtforms.BooleanField(
        "Show game in public games list",
        description="Other players will be able to see your game and "
        "join, without receiving an invitation.",
    )


def next_game_id(db):
    """The id for a game about to be created. save_game is INSERT OR
    REPLACE, so two creators must not get the same id (the second would
    silently overwrite the first game): call this only after BEGIN
    IMMEDIATE, which holds the write lock until the creating commit."""
    db.execute("BEGIN IMMEDIATE")
    return db.execute("SELECT coalesce(max(game_id), 0) + 1 FROM game").fetchone()[0]


def get_game(game_id, player_secret):
    """Load a game (404 if unknown) and recognize the player from the URL
    secret. An unknown or malformed secret (e.g. a link truncated by an email
    client) yields player=None instead of an error."""
    game = queries.get_game(g.db, game_id=game_id)
    if game is None:
        abort(404)

    player = None
    if player_secret:
        matches = [p for p in game.players if str(p.secret) == player_secret]
        if matches:
            player = matches[0]

    return game, player


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/new_game", methods=["POST", "GET"])
def new_game():
    form = NewGameForm(request.form)
    if request.method == "POST" and form.validate():
        game = Game.new_game(next_game_id(g.db), **form.data)
        queries.save_game(g.db, **game.as_db_dict())
        g.db.commit()
        flash(
            "Game created successfully! Enter your name below to take a "
            'seat, and use the "Invite players" link to invite others.',
            "success",
        )
        return redirect(url_for("show_game", game_id=game.game_id))

    return render_template("new_game.html", form=form)


@app.route("/game/<game_id>/")
@app.route("/game/<game_id>/<player_secret>", methods=["POST", "GET"])
def show_game(game_id, player_secret=None):
    if request.method == "POST":
        # Take the write lock before reading (as in new_player): otherwise
        # our save could overwrite a turn that the background tick resolved
        # after our read.
        g.db.execute("BEGIN IMMEDIATE")
    game, player = get_game(game_id, player_secret)

    if player_secret and not player:
        flash(
            "This player link is not valid. It may have been cut off, "
            "e.g. by an email program. You are viewing the game as a "
            "spectator.",
            "warning",
        )
        return redirect(url_for("show_game", game_id=game.game_id))

    if request.method == "POST":
        if request.form.get("turn") != str(game.turn):
            flash("Too late! The turn has already passed.", "danger")
        else:
            try:
                bids = [int(b) if b else 0 for b in request.form.getlist("bid")]
            except ValueError:
                abort(400)
            # Reject anything that doesn't match the auction's shape rather
            # than fixing it up: a wrong count or a negative bid is a broken
            # client or a hand-crafted POST, and silently clamping would mask
            # the bug (a short list crashes the resolve, extra bids inflate the
            # last_bid_sum tiebreaker, a negative bid pays the winner).
            if len(bids) != len(game.auction) or any(b < 0 for b in bids):
                abort(400)
            player.bids = bids
            turn_resolved = game.ready_for_auction
            if turn_resolved:
                game.resolve_auction()

            queries.save_game(g.db, **game.as_db_dict())
            g.db.commit()
            if turn_resolved:
                game.notify_turn_finished()
        return redirect(
            url_for("show_game", game_id=game_id, player_secret=player_secret)
        )

    # Redirect to player page if cookie is present
    cookie_secret = request.cookies.get("game-%s" % game_id)
    all_secrets = [str(p.secret) for p in game.players]
    if not player and cookie_secret in all_secrets:
        return redirect(
            url_for("show_game", game_id=game.game_id, player_secret=cookie_secret)
        )

    game_changed = False

    # We are about to write: take the write lock and re-read, so that the
    # background tick (or a concurrent request) cannot resolve the same
    # auction twice or have its save overwritten by ours.
    if game.ready_for_auction or (player and player.messages):
        g.db.execute("BEGIN IMMEDIATE")
        game, player = get_game(game_id, player_secret)

    # Trigger auction if the time is up
    turn_resolved = game.ready_for_auction
    if turn_resolved:
        game.resolve_auction()
        game_changed = True

    # Show queued messages
    if player and player.messages:
        for m in player.messages:
            flash(*m)
        player.messages = []
        game_changed = True

    if game_changed:
        queries.save_game(g.db, **game.as_db_dict())
        g.db.commit()
        if turn_resolved:
            game.notify_turn_finished()
    else:
        # release the write lock if the re-read showed nothing left to do
        g.db.rollback()

    # Sort players by money if game has finished
    if game.status == "finished":
        game.players.sort(key=lambda p: -p.money)
    ctx = dict(
        players=game.players,
        player=player,
        game=game,
        auction_order_labels=auction_order_labels,
        vapid_public_key=os.environ.get("VAPID_PUBLIC_KEY", ""),
    )
    ctx.update(game.state)

    resp = make_response(render_template("game.html", **ctx))

    # Set player cookie, so that players get to their game page when using the
    # general game link
    if player:
        resp.set_cookie(
            "game-%s" % game_id,
            str(player.secret),
            max_age=60 * 60 * 24 * 100,
            samesite="Lax",
            httponly=True,
        )

    return resp


@app.route("/game/<game_id>/turn-status")
def turn_status(game_id):
    """Poll target for the game page's auto-refresh. Reads only the
    queryable columns, so it stays cheap (no unpickling of the game state)
    and never resolves auctions itself; the page reload that follows a
    detected change does that, as does the background tick."""
    row = queries.get_turn_status(g.db, game_id=game_id)
    if row is None:
        abort(404)
    return {"turn": row[0], "status": row[1]}


@app.route("/game/<game_id>/new_player", methods=["POST"])
def new_player(game_id):
    # Take the write lock before reading: two players joining at the same
    # time would otherwise both append to their own copy of the pickled
    # state and the second save would silently drop the first join.
    g.db.execute("BEGIN IMMEDIATE")
    game, _ = get_game(game_id, None)

    # The join form is only shown for new games, but guard the endpoint too:
    # joining late would add a player beyond number_of_players, who would
    # then be silently dropped from the payouts.
    if game.status != "new" or len(game.players) >= game.number_of_players:
        flash("The game has already started, so no new players can join.", "danger")
        return redirect(url_for("show_game", game_id=game.game_id))

    player = Player(request.form["name"] or "Anonymous", game)
    # "email|notify"; rsplit tolerates a "|" in the email, and a cookie
    # without separator (malformed) is ignored rather than crashing the join
    notify_defaults = request.cookies.get("notify-defaults")
    if notify_defaults and "|" in notify_defaults:
        player.email, player.notify = notify_defaults.rsplit("|", 1)
    game.players.append(player)
    if len(game.players) == game.number_of_players:
        game.start()

    queries.save_game(g.db, **game.as_db_dict())
    g.db.commit()

    flash(
        "Joined successfully! Bookmark this URL to continue playing on a "
        "different device, but don't share it: this personal link is what "
        'identifies you. To invite others, use the "Invite players" link. '
        "You can now place your bids for the first round of auctions.",
        "success",
    )

    return redirect("/game/%d/%s" % (game.game_id, player.secret))


@app.route("/game/<game_id>/<player_secret>/notifications", methods=["POST"])
def save_notification_settings(game_id, player_secret):
    game, player = get_game(game_id, player_secret)
    if player is None:
        abort(404)

    # change settings; notify is the email switch, driven by the checkbox
    player.email = request.form.get("email", "")
    player.notify = "turn" if request.form.get("email_enabled") else "off"
    queries.save_game(g.db, **game.as_db_dict())
    g.db.commit()

    # Saved asynchronously from the game page (no redirect/flash needed).
    resp = make_response("", 204)

    # change defaults in cookie
    defaults = "%s|%s" % (player.email, player.notify)
    resp.set_cookie(
        "notify-defaults",
        defaults,
        max_age=60 * 60 * 24 * 365 * 10,
        samesite="Lax",
        httponly=True,
    )

    return resp


@app.route("/service-worker.js")
def service_worker():
    # Served from the root so its scope covers the /game/... pages (a worker
    # served from /static/ could only control /static/).
    resp = make_response(
        send_from_directory(os.path.join(APP_ROOT, "static", "js"), "service-worker.js")
    )
    resp.headers["Content-Type"] = "application/javascript"
    resp.headers["Service-Worker-Allowed"] = "/"
    return resp


@app.route("/game/<game_id>/<player_secret>/push-subscribe", methods=["POST"])
def push_subscribe(game_id, player_secret):
    game, player = get_game(game_id, player_secret)
    if player is None:
        abort(404)
    subscription = request.get_json()

    # Replace any existing subscription with the same endpoint (same browser).
    endpoint = subscription.get("endpoint")
    player.push_subscriptions = [
        s
        for s in getattr(player, "push_subscriptions", [])
        if s.get("endpoint") != endpoint
    ]
    player.push_subscriptions.append(subscription)

    queries.save_game(g.db, **game.as_db_dict())
    g.db.commit()
    return "", 204


@app.route("/game/<game_id>/<player_secret>/push-unsubscribe", methods=["POST"])
def push_unsubscribe(game_id, player_secret):
    game, player = get_game(game_id, player_secret)
    if player is None:
        abort(404)
    endpoint = (request.get_json() or {}).get("endpoint")

    player.push_subscriptions = [
        s
        for s in getattr(player, "push_subscriptions", [])
        if s.get("endpoint") != endpoint
    ]

    queries.save_game(g.db, **game.as_db_dict())
    g.db.commit()
    return "", 204


@app.route("/game/<game_id>/<player_secret>/start", methods=["POST"])
def start_game(game_id, player_secret=None):
    game, player = get_game(game_id, player_secret)
    # only the first player may force the game to start
    if player is None or player is not game.players[0]:
        abort(403)
    # guard against a re-POST: start() on a running game would reset the
    # auction deadline
    if game.status != "new":
        flash("The game has already started.", "danger")
        return redirect("/game/%d/%s" % (game.game_id, player_secret))

    game.start()
    queries.save_game(g.db, **game.as_db_dict())
    g.db.commit()

    return redirect("/game/%d/%s" % (game.game_id, player_secret))


# POST: a GET that creates DB rows gets triggered by every crawler and
# link previewer that follows the index page button
@app.route("/quick_ai_game", methods=["POST"])
def quick_ai_game():
    game = Game.new_game(next_game_id(g.db), "Test Game")
    player = Player("Human", game)
    player.email, player.notify = "", "turn"
    game.players.append(player)
    game.start()
    queries.save_game(g.db, **game.as_db_dict())
    g.db.commit()
    flash(
        "This game has been set up for you to try Land Rush "
        "against AI players. The real fun will be playing against humans.",
        "success",
    )
    return redirect(
        url_for("show_game", game_id=game.game_id, player_secret=player.secret)
    )


@app.route("/rules")
def rules():
    return render_template(
        "page.html",
        content=markupsafe.Markup(
            open(os.path.dirname(__file__) + "/templates/markdown/rules.html").read()
        ),
    )


@app.route("/new_public_game", methods=["POST"])
def new_public_game():
    game = Game.new_game(
        next_game_id(g.db), "Newbies %d" % randint(1000, 9999), public=True
    )
    queries.save_game(g.db, **game.as_db_dict())
    g.db.commit()
    return redirect(url_for("show_game", game_id=game.game_id))


@app.route("/list_games")
def list_games():
    ctx = {
        # materialized: the template's "create one" button needs the
        # emptiness check, and aiosql select results are lazy generators
        "open_games": list(queries.get_open_games(g.db)),
        "games_in_progress": queries.get_games_by_status(
            g.db, status="in_progress", limit=100
        ),
        "finished_games": queries.get_games_by_status(
            g.db, status="finished", limit=10
        ),
    }

    return render_template("list_games.html", **ctx)


def resolve_due_auctions():
    """Resolve any auctions whose deadline has passed.

    Runs from the background scheduler so turns advance (and notifications
    fire) even when nobody is loading a game page. There is no request here,
    so we use our own DB connection and a request context with BASE_URL set
    so that game.url() can build the external links used in notifications.
    """
    base_url = os.environ.get("BASE_URL", "http://localhost:5001")
    with app.test_request_context(base_url=base_url):
        db = sqlite3.connect(DB_PATH)
        try:
            if not db.execute(
                "SELECT name from sqlite_master WHERE type='table' AND name='game'"
            ).fetchone():
                return
            for game in queries.get_active_games(db):
                # One broken game (e.g. legacy data) must not stop the tick
                # from advancing every other game.
                try:
                    if not game.ready_for_auction:
                        continue
                    # Re-read under the write lock: a request may have
                    # resolved this auction since our unlocked read above.
                    db.execute("BEGIN IMMEDIATE")
                    game = queries.get_game(db, game_id=game.game_id)
                    if game.ready_for_auction:
                        game.resolve_auction()
                        queries.save_game(db, **game.as_db_dict())
                        db.commit()
                        game.notify_turn_finished()
                    else:
                        db.rollback()
                except Exception:
                    db.rollback()
                    app.logger.exception(
                        "Failed to resolve auction for game %s", game.game_id
                    )
            # Nothing else ever deletes rows: drop games that were never
            # started after 30 days (they hold no history worth keeping).
            queries.delete_stale_new_games(db)
            db.commit()
        finally:
            db.close()


def start_scheduler():
    scheduler = BackgroundScheduler(daemon=True)
    scheduler.add_job(resolve_due_auctions, "interval", minutes=1)
    scheduler.start()


# Start the scheduler exactly once. Under uWSGI several workers share this
# module, so we start it only in worker 1 (via postfork, after the workers
# exist). Outside uWSGI (the dev server) we start it in the reloader child
# only, so the reloader's parent process does not start a second one.
try:
    from uwsgidecorators import postfork  # type: ignore

    @postfork
    def _start_scheduler_in_worker_1():
        import uwsgi  # type: ignore

        if uwsgi.worker_id() == 1:  # type: ignore[attr-defined]
            start_scheduler()

except ImportError:
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true":
        start_scheduler()
