import unittest

import game


def ready_table(round_number=1, actions=2):
    state = {"phase": "playing", "players": {
        "s": {"clan": "Скорпион", "active": True},
        "l": {"clan": "Лев", "active": True},
    }}
    game.begin(state)
    state.update(round=round_number, stage="orders", turn="s", first="s", remaining={"s": actions, "l": 1})
    for inventory in state["inventories"].values():
        inventory["hand"] = [{"id": "blank", "unit": "Блеф", "power": 0}]
    state["orders"] = [
        {"by": "l", "unit": "Синоби", "power": 4, "bonus": 2, "from": "", "to": "3"},
        {"by": "l", "unit": "Блеф", "power": 0, "from": "", "to": "14", "faceup": True},
    ]
    return state


def move(state, uid, **details):
    step = [state["round"], state["stage"], state["remaining"][uid]]
    game.move(state, uid, dict(details, step=step))


class ScorpionScoutTests(unittest.TestCase):
    def test_only_scorpion_can_inspect_a_closed_order_after_their_turn(self):
        state = ready_table()
        with self.assertRaises(ValueError):
            move(state, "s", scorpion_order=0)
        move(state, "s", discard=True, token="blank")
        self.assertEqual((state["stage"], state["turn"]), ("scorpion_scout", "s"))
        self.assertEqual(game.view(state, "s")["scorpion_scout_options"], [0])
        self.assertNotIn("scorpion_scout_options", game.view(state, "l"))
        for index in (1, -1, False, "0"):
            with self.subTest(index=index), self.assertRaises(ValueError):
                move(state, "s", scorpion_order=index)
        with self.assertRaises(ValueError):
            move(state, "l", scorpion_order=0)
        with self.assertRaises(ValueError):
            move(state, "s", scorpion_order=0, orders_revision=2)
        move(state, "s", scorpion_order=0)
        private = game.view(state, "s")["scorpion_scout"]
        self.assertEqual((private["order"]["unit"], private["order"]["power"]), ("Синоби", 4))
        for viewer in ("l", "spectator"):
            visible = game.view(state, viewer)
            self.assertNotIn("scorpion_scout", visible)
            self.assertNotIn("unit", visible["activity"][-1]["order_target"])
        self.assertNotIn("power", game.view(state, "spectator")["orders"][0])
        self.assertFalse(state["orders"][0].get("faceup"))
        with self.assertRaises(ValueError):
            game.acknowledge_scout(state, "l", private["event"])
        with self.assertRaises(ValueError):
            move(state, "s", scorpion_order=0)
        game.acknowledge_scout(state, "s", private["event"])
        self.assertEqual((state["stage"], state["turn"]), ("orders", "l"))
        game.acknowledge_scout(state, "s", private["event"])
        self.assertEqual(state["remaining"], {"s": 1, "l": 1})

    def test_skip_preserves_the_ability_and_confirming_the_last_turn_finishes_the_round(self):
        state = ready_table()
        move(state, "s", discard=True, token="blank")
        move(state, "s", skip_scorpion_scout=True)
        move(state, "l", discard=True, token="blank")
        state["inventories"]["s"]["hand"] = [{"id": "blank", "unit": "Блеф", "power": 0}]
        move(state, "s", token="blank", to="3", placement="center")
        self.assertEqual(game.view(state, "s")["scorpion_scout_options"], [0, 2])
        move(state, "s", scorpion_order=2)
        private = game.view(state, "s")["scorpion_scout"]
        self.assertEqual(private["order"]["unit"], "Блеф")
        self.assertEqual(state["history"], [])
        game.acknowledge_scout(state, "s", private["event"])
        self.assertEqual(state["round"], 2)
        self.assertNotIn("scorpion_scout", game.view(state, "s"))

    def test_one_use_per_round_and_available_again_next_round(self):
        state = ready_table()
        move(state, "s", discard=True, token="blank")
        move(state, "s", scorpion_order=0)
        game.acknowledge_scout(state, "s", game.view(state, "s")["scorpion_scout"]["event"])
        state["remaining"]["l"] = 2
        move(state, "l", discard=True, token="blank")
        state["inventories"]["s"]["hand"] = [{"id": "blank", "unit": "Блеф", "power": 0}]
        move(state, "s", discard=True, token="blank")
        self.assertEqual((state["stage"], state["turn"]), ("orders", "l"))
        state.update(round=2, turn="s", remaining={"s": 1, "l": 1})
        state["inventories"]["s"]["hand"] = [{"id": "blank", "unit": "Блеф", "power": 0}]
        move(state, "s", discard=True, token="blank")
        self.assertEqual(game.view(state, "s")["scorpion_scout_options"], [0])
