"""Tests for the pure game rules: auction resolution, payouts, board.

Games are constructed directly (not via Game.new_game) so no Flask app,
request context, or DB is needed.
"""
from datetime import datetime, timezone

from landrush.field import Board
from landrush.model import Game, Player


def make_game(players=2, auction_type="1st_price"):
    game = Game(
        game_id=1,
        state=dict(
            board=Board(size=(6, 6), joins=12),
            auction=[],
            upcoming_auction=[],
            last_auction=[],
            players=[],
        ),
        number_of_players=players,
        max_time=24,
        auction_size=3,
        start_money=500,
        new_money=100,
        final_payout=500,
        auction_type=auction_type,
        name="test",
        version=0,
        created_at=datetime.now(timezone.utc),
    )
    game.state["auction"] = game.make_auction()
    game.state["upcoming_auction"] = game.make_auction()
    for i in range(players):
        game.players.append(Player("P%d" % i, game))
    game.status = "in_progress"
    return game


def bid_on_first_land(game, amounts):
    """Give each player a bid on the first auctioned land, 0 on the rest."""
    for p, amount in zip(game.players, amounts):
        p.bids = [amount] + [0] * (len(game.auction) - 1)


def test_highest_bid_wins_and_pays_own_bid():
    game = make_game()
    land = game.auction[0]
    p1, p2 = game.players
    bid_on_first_land(game, [100, 50])
    game.resolve_auction()
    assert land.owner is p1
    assert land.price == 100
    assert p1.money == 500 - 100 + p1.payout


def test_second_price_auction_pays_second_bid():
    game = make_game(auction_type="2nd_price")
    land = game.auction[0]
    p1 = game.players[0]
    bid_on_first_land(game, [100, 50])
    game.resolve_auction()
    assert land.owner is p1
    assert land.price == 50


def test_bids_are_clamped_to_available_money():
    game = make_game()
    land = game.auction[0]
    p1 = game.players[0]
    bid_on_first_land(game, [10**6, 50])
    game.resolve_auction()
    assert land.owner is p1
    assert land.price == 500  # all the money p1 had


def test_missed_deadlines_convert_player_to_ai():
    game = make_game()
    p1, p2 = game.players
    for missed in range(1, game.allowed_missed_deadlines + 1):
        p2.bids = [0] * len(game.auction)  # p2 bids, p1 misses (bids is None)
        game.resolve_auction()
        assert p1.missed_deadlines == missed
    assert p1.ai


def test_turn_payout_sums_to_new_money():
    game = make_game(players=4)
    assert game.auction  # mid-game
    assert abs(sum(game.payouts) - game.new_money) <= len(game.payouts)  # rounding


def test_final_payout_distributed_when_all_land_sold():
    game = make_game(players=4)
    game.state["auction"] = []
    assert abs(sum(game.payouts) - game.final_payout) <= len(game.payouts)


def test_selling_all_land_finishes_the_game():
    game = make_game()
    while game.status == "in_progress":
        for p in game.players:
            p.bids = [0] * len(game.auction)
        game.resolve_auction()
    assert game.status == "finished"
    assert game.finished_at is not None
    assert all(l.owner for l in game.board.lands)


def test_make_auction_skips_owned_and_already_auctioned_lands():
    game = make_game()
    owned = next(l for l in game.board.lands if l not in game.auction)
    owned.owner = game.players[0]
    auction = game.make_auction()
    assert len(auction) == game.auction_size
    assert owned not in auction
    assert not set(auction) & set(game.auction)


def test_board_lands_partition_the_fields():
    board = Board(size=(6, 6), joins=12)
    fields_via_lands = [f for land in board.lands for f in land.fields]
    assert {f.index for f in fields_via_lands} == board.all_indexes
    assert len(fields_via_lands) == 36  # each field in exactly one land
    for land in board.lands:
        for f in land.fields:
            assert f.land is land


def test_land_neighbors_are_symmetric():
    board = Board(size=(6, 6), joins=12)
    for land in board.lands:
        for other in land.neighbors:
            if other is not land:
                assert land in other.neighbors
