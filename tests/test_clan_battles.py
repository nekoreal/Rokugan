import unittest

import game


TARGET = "14"


def battle_table():
    state = {"phase": "playing", "players": {
        "lion": {"clan": "Лев", "active": True},
        "crane": {"clan": "Журавль", "active": True},
        "crab": {"clan": "Краб", "active": True},
    }}
    game.begin(state)
    return state


def order(uid, unit, power, source=""):
    return {"by": uid, "unit": unit, "power": power, "to": TARGET, "from": source}


def settle(state):
    game.resolve(state)
    return next((row for row in state["history"][-1]["results"] if row["province"] == TARGET), None)


class ClanBattleTests(unittest.TestCase):
    def test_phoenix_ignores_only_printed_capital_defense(self):
        for power, winner in ((2, "lion"), (3, "phoenix")):
            with self.subTest(power=power):
                state = battle_table()
                state["players"]["phoenix"] = {"clan": "Феникс", "active": True}
                state["campaign"]["players"]["phoenix"] = {}
                state["board"][TARGET]["fort"] = 1
                state["campaign"]["wards"][TARGET] = 1
                state["orders"] = [order("phoenix", "Синоби", power)]
                result = settle(state)
                self.assertEqual(result["battle"]["defense"], 4)
                self.assertEqual(result["battle"]["phoenix_defense"], {"phoenix": 2})
                self.assertEqual(result["owner"], winner)

    def test_crab_defense_adds_two_defense_and_one_honor_until_capture(self):
        state = battle_table()
        province = state["board"][TARGET]
        province.update(owner="crab", fort=0)
        base_honor = game.province_honor(province)
        state["orders"] = [order("lion", "Синоби", 2)]
        result = settle(state)
        self.assertEqual(result["defense_gain"], 2)
        self.assertEqual(game.province_defense(state, TARGET, province), 4)
        self.assertEqual(game.province_honor(province), base_honor + 1)

        state["orders"] = [order("lion", "Синоби", 5)]
        self.assertEqual(settle(state)["owner"], "lion")
        self.assertEqual(game.province_defense(state, TARGET, province), 2)

    def test_lion_defensive_bluff_holds_province_when_attack_ties(self):
        state = battle_table()
        state.update(stage="orders", turn="lion", remaining={"lion": 1, "crane": 0, "crab": 1})
        game.move(state, "lion", {"step": [1, "orders", 1], "token": "blank", "to": TARGET, "placement": "center"})
        self.assertNotIn("unit", game.view(state, "crab")["orders"][0])
        self.assertEqual(game.view(state, "crab")["board"][TARGET]["defense"], 2)

        state["orders"].append(order("crab", "Синоби", 4))
        result = settle(state)
        self.assertEqual(result["battle"]["defense"], 4)
        self.assertEqual(result["battle"]["lion_bluff"], 2)
        self.assertEqual(result["owner"], "lion")
        self.assertTrue(result["fortified"])
        self.assertEqual(game.view(state, "lion")["board"][TARGET]["defense"], 3)

    def test_unattacked_or_misplaced_bluff_does_not_count(self):
        state = battle_table()
        state["orders"] = [order("lion", "Блеф", 0)]
        self.assertIsNone(settle(state))
        self.assertEqual(state["board"][TARGET]["fort"], 0)

        for bluff in (order("lion", "Блеф", 0, source="15"), order("crane", "Блеф", 0)):
            with self.subTest(bluff=bluff):
                state = battle_table()
                state["orders"] = [bluff, order("crab", "Синоби", 3)]
                result = settle(state)
                self.assertEqual(result["owner"], "crab")
                self.assertNotIn("lion_bluff", result["battle"])

    def test_crane_wins_tie_against_a_defender_even_with_lion_bluff(self):
        state = battle_table()
        state["orders"] = [order("lion", "Блеф", 0), order("crane", "Синоби", 4)]
        result = settle(state)
        self.assertEqual(result["battle"]["defense"], 4)
        self.assertEqual(result["battle"]["crane_tiebreak"], "crane")
        self.assertEqual(result["owner"], "crane")
        self.assertFalse(result["fortified"])

    def test_crane_wins_tie_between_attackers_only_at_top_strength(self):
        for defense, owner in ((0, "crane"), (3, "crane"), (4, "lion")):
            with self.subTest(defense=defense):
                state = battle_table()
                state["board"][TARGET].update(owner="lion" if defense else None, capital=False, fort=defense)
                state["orders"] = [order("crab", "Синоби", 3), order("crane", "Синоби", 3)]
                result = settle(state)
                self.assertEqual(result["owner"], owner)
                self.assertEqual(result["battle"].get("crane_tiebreak"), "crane" if owner == "crane" else None)

    def test_crane_holds_on_a_defensive_tie_without_final_clan_bonus(self):
        state = battle_table()
        state["board"][TARGET]["owner"] = "crane"
        state["orders"] = [order("crab", "Синоби", 2)]
        result = settle(state)
        self.assertEqual(result["owner"], "crane")
        self.assertTrue(result["fortified"])

        state["board"][TARGET]["special"] = "Мир"
        state["phase"] = "finished"
        self.assertEqual(game.view(state, "crane")["bonuses"]["crane"]["clan_points"], 0)

    def test_other_attackers_still_tie_without_a_winner(self):
        state = battle_table()
        state["board"][TARGET].update(owner=None, capital=False)
        state["orders"] = [order("crab", "Синоби", 3), order("lion", "Синоби", 3)]
        result = settle(state)
        self.assertIsNone(result["owner"])

    def test_three_attackers_tied_above_defense(self):
        for owner, third_clan, winner in (
            ("lion", "Феникс", "lion"),
            (None, "Феникс", None),
            ("lion", "Журавль", "third"),
        ):
            with self.subTest(owner=owner, third_clan=third_clan):
                state = battle_table()
                state["players"]["crane"]["clan"] = "Дракон"
                state["players"]["third"] = {"clan": third_clan, "active": True}
                state["campaign"]["players"]["third"] = {}
                state["board"][TARGET].update(owner=owner, capital=False, fort=int(owner is not None))
                state["orders"] = [order(uid, "Синоби", 3) for uid in ("crab", "crane", "third")]
                result = settle(state)
                self.assertEqual(result["battle"]["attacks"], {"crab": 3, "crane": 3, "third": 3})
                self.assertEqual(result["owner"], winner)
                self.assertEqual(result["fortified"], winner == "lion")

    def test_army_departure_depends_on_control_at_reveal(self):
        for captured_during_battles in (False, True):
            with self.subTest(captured_during_battles=captured_during_battles):
                state = battle_table()
                board = state["board"]
                source = next(key for key in board if game.adjacent(state, key, TARGET))
                board[source].update(owner="crab", capital=False)
                self.assertIn("Армия", game.placement_options(state, "crab", TARGET)[source])
                state["orders"] = [order("crab", "Армия", 4, source)]
                if captured_during_battles:
                    state["orders"].append(dict(order("crane", "Синоби", 3), to=source))
                    state["board"] = {source: board[source], **board}
                else:
                    board[source]["owner"] = None
                result = settle(state)
                if captured_during_battles:
                    self.assertEqual(board[source]["owner"], "crane")
                    self.assertEqual(result["owner"], "crab")
                else:
                    self.assertIsNone(result)
                    self.assertEqual(board[TARGET]["owner"], "lion")
