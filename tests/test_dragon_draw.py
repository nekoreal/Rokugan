import unittest

import game


class DragonDrawTests(unittest.TestCase):
    def test_draw_and_private_return_preserve_normal_turn_order(self):
        state = {"phase": "playing", "players": {
            "lion": {"clan": "Лев", "active": True},
            "dragon": {"clan": "Дракон", "active": True},
        }}
        game.begin(state)
        state.update(stage="setup", first="lion", turn="lion", remaining={"lion": 0, "dragon": 0})
        game.advance(state)
        self.assertEqual((state["stage"], state["turn"]), ("dragon_draw", "dragon"))
        hand = game.view(state, "dragon")["hand"]
        self.assertEqual(len(hand), 7)
        self.assertEqual(len(game.view(state, "lion")["hand"]), 6)
        token = next(token for token in hand if token["id"] != "blank")
        data = {"step": [1, "dragon_draw", 5], "dragon_return": token["id"]}
        with self.assertRaises(ValueError):
            game.move(state, "lion", data)
        with self.assertRaises(ValueError):
            game.move(state, "dragon", dict(data, dragon_return="blank"))
        game.move(state, "dragon", data)
        self.assertEqual((state["stage"], state["turn"]), ("orders", "lion"))
        self.assertEqual(state["remaining"]["dragon"], 5)
        self.assertEqual(len(hand), 6)
        self.assertIn(token, state["inventories"]["dragon"]["bag"])
        self.assertEqual(state.get("manual_discards", []), [])
        with self.assertRaises(ValueError):
            game.move(state, "dragon", data)
