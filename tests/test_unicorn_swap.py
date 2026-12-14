import unittest

import game


def ready_table(round_number=1):
    state = {"phase": "playing", "players": {
        "u": {"clan": "Единорог", "active": True},
        "l": {"clan": "Лев", "active": True},
    }}
    game.begin(state)
    state.update(round=round_number, stage="orders", turn="l", first="u", remaining={"u": 0, "l": 1})
    state["orders"] = [
        {"by": "u", "unit": "Синоби", "power": 1, "from": "", "to": "3"},
        {"by": "u", "unit": "Синоби", "power": 3, "from": "", "to": "14"},
        {"by": "l", "unit": "Синоби", "power": 1, "from": "", "to": "20"},
    ]
    return state


def finish_placements(state):
    game.move(state, "l", {"step": [state["round"], "orders", 1], "discard": True, "token": "blank"})


class UnicornSwapTests(unittest.TestCase):
    def test_only_unicorn_choices_are_visible_and_swap_changes_battle_results(self):
        state = ready_table(5)
        finish_placements(state)
        self.assertEqual((state["stage"], state["turn"]), ("unicorn_swap", "u"))
        self.assertEqual(state["history"], [])
        self.assertEqual(game.view(state, "u")["unicorn_swap_pairs"], [[0, 1]])
        opponent = game.view(state, "l")
        self.assertNotIn("unicorn_swap_pairs", opponent)
        self.assertNotIn("power", opponent["orders"][0])
        step = [5, "unicorn_swap", 0]
        with self.assertRaises(ValueError):
            game.move(state, "l", {"step": step, "unicorn_swap": [0, 1]})
        for pair in ([0, 0], [1, 2], [False, 1], [-1, 0]):
            with self.subTest(pair=pair), self.assertRaises(ValueError):
                game.move(state, "u", {"step": step, "unicorn_swap": pair})
        with self.assertRaises(ValueError):
            game.move(state, "u", {"step": step, "unicorn_swap": [0, 1], "orders_revision": 9})
        game.move(state, "u", {"step": step, "unicorn_swap": [1, 0]})
        self.assertEqual(state["phase"], "finished")
        history = state["history"][-1]
        self.assertEqual([(o["to"], o["power"]) for o in history["orders"][:2]], [("14", 1), ("3", 3)])
        self.assertEqual(state["board"]["14"]["owner"], "l")
        self.assertEqual([e["kind"] for e in state["activity"][-2:]], ["unicorn_swap", "reveal"])
        self.assertNotIn("power", state["activity"][-2])

    def test_skip_resolves_immediately_and_option_returns_in_another_round(self):
        state = ready_table()
        finish_placements(state)
        game.move(state, "u", {"step": [1, "unicorn_swap", 0], "skip_unicorn_swap": True})
        self.assertEqual(state["round"], 2)
        self.assertEqual(state["board"]["14"]["owner"], "u")
        self.assertFalse(any(event["kind"] == "unicorn_swap" for event in state["activity"]))
        state["board"]["14"]["owner"] = "l"
        state.update(stage="orders", turn="l", remaining={"u": 0, "l": 1}, orders=ready_table()["orders"])
        state["inventories"]["l"]["hand"] = [{"id": "blank", "unit": "Блеф", "power": 0}]
        finish_placements(state)
        self.assertEqual(state["stage"], "unicorn_swap")

    def test_orders_on_land_borders_exchange_their_source_and_destination(self):
        state = ready_table(5)
        for index, source in enumerate(("2", "15")):
            state["board"][source]["owner"] = "u"
            state["orders"][index].update(unit="Армия", **{"from": source})
        finish_placements(state)
        game.move(state, "u", {"step": [5, "unicorn_swap", 0], "unicorn_swap": [0, 1]})
        orders = state["history"][-1]["orders"]
        self.assertEqual([(o["from"], o["to"]) for o in orders[:2]], [("15", "14"), ("2", "3")])

    def test_incompatible_blessed_and_revealed_orders_do_not_pause_the_round(self):
        for extra in ({"unit": "Дипломатия", "power": 0}, {"bonus": 1}, {"faceup": True}):
            with self.subTest(extra=extra):
                state = ready_table(5)
                state["board"]["3"]["owner"] = "u"
                state["orders"][0].update(extra)
                self.assertEqual(game.unicorn_swap_options(state, "u"), [])
                finish_placements(state)
                self.assertEqual(state["phase"], "finished")
