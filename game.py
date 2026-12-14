"""Turn order, placement and simultaneous province resolution."""
from collections import Counter
import json
from pathlib import Path
import secrets
import campaign_rules
import regional_cards
import variants

CLANS = ["Краб", "Лев", "Дракон", "Единорог", "Скорпион", "Феникс", "Журавль"]
UNITS = ("Армия", "Флот", "Синоби", "Благословение", "Погром", "Дипломатия", "Блеф")
MAP = json.loads((Path(__file__).parent / "static" / "board.json").read_text(encoding="utf-8"))
LAND = {frozenset((str(a), str(b))) for a, b, _, _ in MAP["landBorders"]}
SETUP_TOKENS = {2:11, 3:7, 4:5, 5:4}
LEGACY_TOKEN_STRENGTHS = {
    "Армия": (1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 5),
    "Флот": (1, 2, 3, 4),
    "Синоби": (1, 2, 3, 4),
    "Благословение": (1, 2, 3),
    "Погром": (0, 0),
    "Дипломатия": (0, 0),
}
LEGACY_TOKEN_UPGRADES = {
    "Краб": ("Армия", 2, 3),
    "Лев": ("Армия", 4, 5),
    "Дракон": ("Благословение", 1, 3),
    "Единорог": ("Армия", 1, 4),
    "Скорпион": ("Синоби", 1, 3),
    "Феникс": ("Благословение", 1, 2),
    "Журавль": ("Флот", 1, 3),
}
TOKEN_STRENGTHS = {
    "Армия": (1,) * 6 + (2,) * 4 + (3,) * 3 + (4,) * 2 + (5,),
    "Флот": (1, 1, 2),
    "Синоби": (1, 2),
    "Благословение": (2, 2),
    "Погром": (0,),
    "Дипломатия": (0,),
}
TOKEN_REFERENCE = {**TOKEN_STRENGTHS, "Блеф": (0,)}
CLAN_EXTRA_TOKENS = {
    "Краб": (("Флот", 3),),
    "Лев": (("Армия", 6),),
    "Дракон": (("Благословение", 3),),
    "Единорог": (("Погром", 0),),
    "Скорпион": (("Синоби", 3),),
    "Феникс": (("Благословение", 3),),
    "Журавль": (("Дипломатия", 0),),
}
TOKEN_LOADOUT_VERSION = 3


def require(ok, message):
    if not ok:
        raise ValueError(message)


def begin(s, original_cards=True):
    board = {
        str(p["id"]): dict(name=p["name"], region=MAP["regions"][p["region"]][0],
                           capital=p["capital"], coast=p["coastal"], value=p["stars"],
                           desert=p["region"].startswith("desert"), owner=None, fort=0, special="")
        for p in MAP["provinces"]
    }
    first = secrets.choice(list(s["players"]))
    for uid, p in s["players"].items():
        province = next(v for v in board.values() if v["capital"] and v["region"] == p["clan"])
        province["owner"] = uid
    s.update(board=board, board_version=2, stage="goals", turn=first, first=first, round=1,
             orders=[], history=[], clan_tokens=TOKEN_LOADOUT_VERSION,
             inventories={uid: inventory(p["clan"]) for uid,p in s["players"].items()},
             remaining=dict.fromkeys(s["players"],1),
             campaign=variants.new_campaign(s["players"], first if original_cards else None))


def refresh_map_labels(s):
    """Keep stored tables aligned with text on the current map."""
    if s.get("board_version") != 2:
        return False
    changed = False
    for province in MAP["provinces"]:
        stored = s["board"].get(str(province["id"]))
        if stored is not None:
            name, region = province["name"], MAP["regions"][province["region"]][0]
            if stored.get("name") != name or stored["region"] != region:
                stored.update(name=name, region=region)
                changed = True
    return changed


def token_loadout(clan, version=TOKEN_LOADOUT_VERSION):
    loadout = dict(TOKEN_REFERENCE if version >= 2 else {**LEGACY_TOKEN_STRENGTHS, "Блеф": (0,)})
    if version == 1 and clan in LEGACY_TOKEN_UPGRADES:
        unit, old_power, new_power = LEGACY_TOKEN_UPGRADES[clan]
        strengths = list(loadout[unit])
        strengths.remove(old_power)
        loadout[unit] = tuple(sorted([*strengths, new_power]))
    if version >= 2:
        for unit, power in CLAN_EXTRA_TOKENS.get(clan, ()):
            loadout[unit] = tuple(sorted((*loadout[unit], power)))
        if version == 2 and clan == "Лев":
            loadout["Армия"] = tuple(sorted((*loadout["Армия"], 2)))
            loadout["Благословение"] = (2,)
    return loadout


def inventory(clan=None):
    bag = [{"id": f"{unit}-{i}", "unit": unit, "power": power}
           for unit, strengths in token_loadout(clan).items() if unit != "Блеф"
           for i, power in enumerate(strengths)]
    secrets.SystemRandom().shuffle(bag)
    return {"bag": bag, "hand": [{"id": "blank", "unit": "Блеф", "power": 0}]}


def adjacent(s, a, b):
    if s.get("board_version") == 2:
        return frozenset((a, b)) in LAND
    y, x = divmod(int(a), 4)
    yy, xx = divmod(int(b), 4)
    return abs(y-yy) + abs(x-xx) == 1


def placement_options(s, uid, target, ignored=None):
    """Map available locations to the token types that work there."""
    board = s["board"]
    province = board[target]
    if not regional_cards.can_depart(province):
        return {}
    if province["owner"] == uid:
        center = ["Армия", "Синоби", "Дипломатия"]
        if province["special"] == "Поле битвы" or uid in s.get("ronin", []):
            center.remove("Дипломатия")
        if regional_cards.is_coastal(province):
            center.append("Флот")
        return {"center": center}
    if province["special"] == "Святилище":
        return {}

    ronin = uid in s.get("ronin", [])
    slots = {"center": ["Синоби"]}
    if not ronin and province["special"] != "Поле битвы":
        slots["center"].append("Погром")
    occupied = {frozenset((order["from"], order["to"])) for order in s["orders"]
                if order is not ignored and order["from"]}
    if province["coast"] and frozenset(("sea", target)) not in occupied:
        slots["sea"] = ["Флот"]
    for source, neighbor in board.items():
        if not regional_cards.can_depart(neighbor) or (neighbor["special"] == "Святилище" and neighbor["owner"] != uid):
            continue
        if adjacent(s, source, target) and frozenset((source, target)) not in occupied:
            units = []
            if ronin or neighbor["owner"] == uid:
                units.append("Армия")
            if province["special"] == "Гавань":
                units.append("Флот")
            if units:
                slots[source] = units
    return slots


def next_player(s, after, candidates):
    ids = list(s["players"])
    start = ids.index(after)
    return next(ids[(start+i) % len(ids)] for i in range(1,len(ids)+1)
                if ids[(start+i) % len(ids)] in candidates)


def record_activity(s, kind, **details):
    s.setdefault("activity", []).append({"kind":kind, "round":s["round"], **details})


def acknowledge_scout(s, uid, index):
    events = s.get("activity", [])
    require(type(index) is int and 0 <= index < len(events), "Разведка не найдена.")
    event = events[index]
    require(event["kind"] in ("card", "scorpion_scout") and event.get("effect") == "scout"
            and event["by"] == uid, "Эту разведку подтверждает игрок, который её провёл.")
    event["seen"] = True
    if (s.get("stage") == "scorpion_scout" and s.get("turn") == uid
            and s.get("scorpion_scout", {}).get("event") == index):
        advance(s)


def province_honor(province):
    if not variants.honor_eligible(province):
        return 0
    bonus = province.get("card_bonus", {})
    return bonus.get("base_honor", province["value"]) + province["fort"] + bonus.get("honor", 0)


def province_defense(state, target, province):
    if province["special"] == "Пепел":
        return 0
    owner = state["players"].get(province["owner"], {})
    control_value = 2 if owner.get("clan") == "Краб" else 1
    defense = (province["fort"] * control_value + 2*int(province["capital"])
               + province.get("card_bonus", {}).get("defense", 0))
    defense += state.get("campaign", {}).get("wards", {}).get(target, 0)
    return defense


def public_province(s, key):
    p = s["board"][key]
    return dict(p, honor=province_honor(p), defense=province_defense(s, key, p))


def public_board(s):
    return {key: public_province(s, key) for key in s["board"]}


def record_card_effect(s, event, before):
    after = public_board(s)
    changes = {key: {"before": p, "after": after[key]} for key, p in before.items() if p != after[key]}
    record_activity(s, "card", **event, province_changes=changes)


def resolve(s):
    board = s["board"]
    orders = [order for order in s["orders"] if not order.get("feint")]
    campaign = s.get("campaign")
    if campaign and campaign.get("original_cards"):
        # Check departure before any battle changes ownership.
        orders = [o for o in orders if o["unit"] == "Блеф" or o["unit"] in
                  placement_options(s, o["by"], o["to"], ignored=o).get(o["from"] or "center", [])]
    burned = set()
    successful_raids = set()
    for o in orders:
        if o["unit"] == "Погром" and (
            any(p["owner"] == o["by"] and regional_cards.can_depart(p) and adjacent(s,k,o["to"]) for k,p in board.items())
            or any(t["by"] == o["by"] and t["to"] == o["to"] and t["unit"] == "Синоби" for t in orders)
        ):
            burned.add(o["to"])
            successful_raids.add(id(o))
    peace = {o["to"] for o in orders if o["unit"] == "Дипломатия"} - burned
    blocked = burned | peace
    results = []
    for k,p in board.items():
        battle = None
        fortified = False
        defense_gain = 0
        if k in burned:
            regional_cards.replace_special(p, "Пепел")
        elif k in peace:
            regional_cards.replace_special(p, "Мир")
        elif regional_cards.can_depart(p):
            groups = {}
            for o in orders:
                if o["to"] == k and o["from"] not in blocked and o["unit"] in UNITS[:3]:
                    groups.setdefault(o["by"], []).append(o)
            if not groups:
                continue
            owner = p["owner"]
            forces = {uid: sum(o["power"] for o in team) for uid, team in groups.items()}
            if campaign is not None:
                for uid, team in groups.items():
                    forces[uid] += variants.force_bonus(s,uid,team,owner)
            defense = province_defense(s, k, p) + forces.pop(owner, 0)
            lion_bluff = (bool(forces) and owner is not None and s["players"][owner]["clan"] == "Лев"
                          and any(o["unit"] == "Блеф" and o["by"] == owner and o["to"] == k
                                  and not o["from"] for o in orders))
            if lion_bluff:
                defense += 2
            battle = {"attacks": dict(forces), "defender": owner, "defense": defense}
            if lion_bluff:
                battle["lion_bluff"] = 2
            peak = max(forces.values(), default=0)
            leaders = [uid for uid,n in forces.items() if n == peak]
            phoenix = next((uid for uid in forces if s["players"][uid]["clan"] == "Феникс"), None)
            if p["capital"] and phoenix:
                battle["phoenix_defense"] = {phoenix: defense - 2}
            leader = leaders[0] if len(leaders) == 1 else None
            threshold = battle.get("phoenix_defense", {}).get(leader, defense)
            winner = leader if peak > threshold else None
            if peak > 0 and peak >= defense and winner is None:
                winner = next((uid for uid in leaders if s["players"][uid]["clan"] == "Журавль"), None)
                if winner:
                    battle["crane_tiebreak"] = winner
            if winner:
                p.update(owner=winner, fort=0)
                p.pop("control_down", None)
            elif owner:
                p["fort"] += 1
                fortified = True
                defense_gain = 2 if s["players"][owner]["clan"] == "Краб" else 1
        else:
            continue
        results.append(dict(province=k, owner=p["owner"], special=p["special"], battle=battle,
                            fortified=fortified, defense_gain=defense_gain, honor=province_honor(p)))
    entry = dict(round=s["round"], orders=s["orders"], results=results,
                 raids=[index for index,o in enumerate(s["orders"]) if id(o) in successful_raids],
                 discards=s.pop("manual_discards", []))
    if campaign is not None:
        entry["cards"] = campaign["events"]
        if s["round"] < 5 or campaign.get("original_cards"):
            variants.award_regions(s)
    s["history"].append(entry)
    s["orders"] = []
    s.pop("orders_revision", None)
    record_activity(s, "reveal")


def unicorn_swap_options(s, uid):
    orders = [(index, order) for index, order in enumerate(s["orders"])
              if order["by"] == uid and not order.get("faceup") and not order.get("bonus")]
    slots = {index: placement_options(s, uid, order["to"], ignored=order).get(order["from"] or "center")
             for index, order in orders}

    def fits(order, units):
        return units and (order["unit"] in units or order["unit"] == "Блеф" or order.get("feint"))

    return [[first, second] for i, (first, left) in enumerate(orders)
            for second, right in orders[i+1:]
            if (left["to"], left["from"]) != (right["to"], right["from"])
            and fits(left, slots[second]) and fits(right, slots[first])]


def scorpion_scout_options(s):
    return [index for index, order in enumerate(s["orders"]) if not order.get("faceup")]


def finish_order_turn(s, uid):
    if (s["players"][uid]["clan"] == "Скорпион"
            and s.get("scorpion_scout", {}).get("round") != s["round"]
            and scorpion_scout_options(s)):
        s["stage"] = "scorpion_scout"
    else:
        advance(s)


def choose_scorpion_scout(s, uid, data):
    require(s["players"][uid]["clan"] == "Скорпион", "Эта способность доступна только Скорпиону.")
    require(s.get("scorpion_scout", {}).get("round") != s["round"], "Вы уже провели разведку в этом раунде.")
    if data.get("skip_scorpion_scout") is True:
        advance(s)
        return
    index = data.get("scorpion_order")
    require(data.get("orders_revision", 0) == s.get("orders_revision", 0),
            "Жетоны на поле изменились. Выберите цель заново.")
    require(type(index) is int and index in scorpion_scout_options(s), "Выберите закрытый жетон на поле.")
    order = s["orders"][index]
    s["scorpion_scout"] = {
        "round": s["round"], "by": uid, "event": len(s.get("activity", [])),
        "order": dict(order, via="Скрытая разведка"),
    }
    target = {key: order[key] for key in ("by", "to", "from")}
    record_activity(s, "scorpion_scout", by=uid, effect="scout", order_target=dict(target, index=index))


def advance(s):
    if s.get("phase") != "playing" or "turn" not in s:
        return
    active = [k for k,p in s["players"].items() if p["active"]]
    if not active:
        s["phase"] = "finished"
        return
    campaign = s.get("campaign", {})
    if campaign.get("pending_card", {}).get("by") not in active:
        campaign.pop("pending_card", None)
    if s["stage"] == "upkeep":
        advance_upkeep(s)
        return
    if s["stage"] == "dragon_draw":
        start_round_play(s, active)
        return
    if s["stage"] == "scorpion_scout":
        s["stage"] = "orders"
    pending = [k for k in active if s["remaining"][k] > 0]
    if pending:
        s["turn"] = next_player(s,s["turn"],pending)
        return
    if s["stage"] == "goals":
        s["stage"] = "setup"
        s["remaining"] = dict.fromkeys(active,SETUP_TOKENS[len(s["players"])])
        s["turn"] = s["first"] if s["first"] in active else next_player(s,s["first"],active)
        return
    if s["stage"] == "setup" and "campaign" in s:
        variants.award_regions(s)
    if s["stage"] == "orders":
        unicorn = next((uid for uid in active if s["players"][uid]["clan"] == "Единорог"), None)
        if unicorn and unicorn_swap_options(s, unicorn):
            s["stage"] = "unicorn_swap"
            s["turn"] = unicorn
            return
    if s["stage"] in ("orders", "unicorn_swap"):
        resolve(s)
        if s["round"] == 5:
            s["phase"] = "finished"
            return
        s["round"] += 1
        if campaign.get("original_cards"):
            s["first"], reason = campaign_rules.choose_first(s, active)
            record_activity(s, "initiative", by=s["first"], reason=reason)
        else:
            s["first"] = next_player(s,s["first"],active)
        if "campaign" in s:
            variants.reset_round(s["campaign"])
    s["ronin"] = [uid for uid in active if not any(p["owner"] == uid for p in s["board"].values())]
    dragon_choice = None
    if "inventories" in s:
        s["remaining"] = {}
        for uid in active:
            entry = s["inventories"][uid]
            hand, bag = entry["hand"], entry["bag"]
            if not any(token["id"] == "blank" for token in hand):
                hand.append({"id": "blank", "unit": "Блеф", "power": 0})
            limit = 7 if s["players"][uid]["clan"] == "Дракон" else 6
            while bag and len(hand) < limit:
                hand.append(bag.pop())
            if len(hand) == 7:
                dragon_choice = uid
            s["remaining"][uid] = min(len(hand), 6)-1
    else:
        s["remaining"] = dict.fromkeys(active,5)
    if dragon_choice:
        s.update(stage="dragon_draw", turn=dragon_choice)
        return
    start_round_play(s, active)


def start_round_play(s, active):
    s["stage"] = "orders"
    s["turn"] = s["first"] if s["first"] in active else next_player(s,s["first"],active)
    if s.get("campaign", {}).get("original_cards"):
        candidates = upkeep_candidates(s)
        if candidates:
            s["stage"] = "upkeep"
            s["upkeep_passed"] = []
            if s["turn"] not in candidates:
                s["turn"] = next_player(s, s["turn"], candidates)


def upkeep_candidates(s):
    campaign = s["campaign"]
    return [uid for uid,p in s["players"].items() if p["active"]
            and uid not in s.get("upkeep_passed", [])
            and any(ref.startswith("region:") and variants.card_effect(campaign, ref) not in regional_cards.SHADOW_CARDS
                    for ref in campaign["players"][uid]["cards"])]


def advance_upkeep(s):
    candidates = upkeep_candidates(s)
    if candidates:
        s["turn"] = next_player(s, s["turn"], candidates)
        return
    active = [uid for uid,p in s["players"].items() if p["active"]]
    s.pop("upkeep_passed", None)
    s["stage"] = "orders"
    pending = [uid for uid in active if s["remaining"][uid] > 0]
    s["turn"] = s["first"]
    if s["first"] not in pending:
        advance(s)


def check_turn(s, uid, data):
    require(s.get("turn") == uid and s["players"][uid]["active"], "Сейчас ход другого игрока.")
    require(data.get("step") == [s["round"],s["stage"],s["remaining"][uid]], "Ход уже изменился.")


def card_options(s, uid, data):
    check_turn(s, uid, data)
    campaign = s.get("campaign", {})
    reference = data.get("card")
    require(campaign.get("original_cards") and isinstance(reference, str), "Выберите доступную карту.")
    player = campaign["players"][uid]
    pending = campaign.get("pending_card", {}).get("by") == uid
    if reference == "dark_finish":
        require(pending and s["stage"] == "orders", "Нет просмотренных приказов для сброса.")
        effect = reference
    elif reference == "first_player":
        require(not pending and s["stage"] == "orders" and variants.first_player_card_available(s, uid, player),
                "Карта первого игрока сейчас недоступна.")
        effect = reference
    else:
        require(not pending and reference.startswith("region:") and reference in player["cards"],
                "Выберите доступную карту.")
        effect = variants.card_effect(campaign, reference)
        stage = "orders" if effect in regional_cards.SHADOW_CARDS else "upkeep"
        require(stage == s["stage"], "Карта недоступна в этой фазе.")
    require(data.get("orders_revision", 0) == s.get("orders_revision", 0),
            "Жетоны на поле изменились. Выберите цель заново.")
    return effect, regional_cards.next_choice(s, uid, effect, data.get("selections", []),
                                              discard_piles(s, uid)[uid], placement_options)


def play_regional_card(s, uid, data):
    effect, pending_step = card_options(s, uid, data)
    require(pending_step is None, "Выберите все цели карты.")
    campaign = s["campaign"]
    player = campaign["players"][uid]
    reference = data["card"]
    before = public_board(s)
    event = regional_cards.apply(s, uid, effect, data.get("selections", []),
                                 province_snapshot=lambda key: public_province(s, key))
    if reference.startswith("region:"):
        region = reference.removeprefix("region:")
        player["cards"].remove(reference)
        campaign["claimed"].pop(region, None)
        campaign["spent_regions"].append(region)
        event["region"] = region
    if effect == "first_player":
        player["first_card_round"] = s["round"]
    campaign["events"].append(event)
    record_card_effect(s, event, before)
    if s["stage"] == "upkeep":
        s["upkeep_passed"] = []
        advance_upkeep(s)
    elif effect == "purge":
        s["remaining"][uid] -= 1
        finish_order_turn(s, uid)


def move(s, uid, data):
    check_turn(s, uid, data)
    if s["stage"] == "dragon_draw":
        inventory = s["inventories"][uid]
        hand, bag = inventory["hand"], inventory["bag"]
        token = next((token for token in hand if token["id"] == data.get("dragon_return")
                      and token["unit"] != "Блеф"), None)
        require(token is not None, "Выберите жетон для возврата в запас. Блеф остаётся в руке.")
        hand.remove(token)
        bag.insert(secrets.randbelow(len(bag) + 1), token)
        record_activity(s, "dragon_return", by=uid)
        advance(s)
        return
    if s["stage"] == "scorpion_scout":
        choose_scorpion_scout(s, uid, data)
        return
    if s["stage"] == "unicorn_swap":
        require(s["players"][uid]["clan"] == "Единорог", "Обмен доступен только Единорогу.")
        if data.get("skip_unicorn_swap") is not True:
            pair = data.get("unicorn_swap")
            require(data.get("orders_revision", 0) == s.get("orders_revision", 0),
                    "Жетоны на поле изменились. Выберите пару заново.")
            require(isinstance(pair, list) and len(pair) == 2 and all(type(index) is int for index in pair)
                    and sorted(pair) in unicorn_swap_options(s, uid), "Выберите два подходящих жетона.")
            first, second = (s["orders"][index] for index in pair)
            first["to"], second["to"] = second["to"], first["to"]
            first["from"], second["from"] = second["from"], first["from"]
            s["orders_revision"] = s.get("orders_revision", 0) + 1
            record_activity(s, "unicorn_swap", by=uid, indices=pair)
        advance(s)
        return
    campaign = s.get("campaign", {})
    reference = data.get("card")
    if campaign.get("original_cards"):
        if isinstance(reference, str) and (reference.startswith("region:") or reference in ("first_player", "dark_finish")):
            play_regional_card(s, uid, data)
            return
        require(campaign.get("pending_card", {}).get("by") != uid, "Сначала завершите розыгрыш карты пустыни.")
        if s["stage"] == "upkeep":
            require(data.get("upkeep_pass") is True, "Разыграйте карту региона или пропустите.")
            s["upkeep_passed"].append(uid)
            record_activity(s, "upkeep_pass", by=uid)
            advance_upkeep(s)
            return
    if data.get("card_order") is not None or data.get("bless_order") is not None:
        require(data.get("orders_revision", 0) == s.get("orders_revision", 0),
                "Жетоны на поле изменились. Выберите цель заново.")
    if s["stage"] == "goals":
        variants.pick_goal(s,uid,data.get("goal"))
        record_activity(s, "goal", by=uid)
        s["remaining"][uid] = 0
        advance(s)
        return
    if data.get("card") is not None:
        require(s["stage"] == "orders" and "campaign" in s, "Карты доступны в фазе приказов.")
        before = public_board(s)
        variants.play_card(s,uid,data)
        event = s["campaign"]["events"][-1]
        record_card_effect(s, event, before)
        return
    ronin = uid in s.get("ronin", [])
    if ronin and data.get("unit") == "Пропуск":
        record_activity(s, "pass", by=uid)
        s["remaining"][uid] = 0
        finish_order_turn(s, uid)
        return
    if data.get("discard") is True:
        require(s["stage"] == "orders" and "inventories" in s, "Сброс сейчас недоступен.")
        hand = s["inventories"][uid]["hand"]
        token = next((item for item in hand if item["id"] == data.get("token")), None)
        require(token is not None, "Выберите жетон из своей руки.")
        if token["unit"] != "Блеф":
            s.setdefault("manual_discards", []).append({"by":uid, "unit":token["unit"], "power":token["power"]})
        hand.remove(token)
        record_activity(s, "discard", by=uid)
        s["remaining"][uid] -= 1
        finish_order_turn(s, uid)
        return
    k = data.get("to")
    require(isinstance(k,str) and k in s["board"], "Выберите провинцию.")
    p = s["board"][k]
    if s["stage"] == "setup":
        require(not p.get("desert"), "Пустынные земли нельзя занимать при стартовой расстановке.")
        require(not p["owner"], "Провинция занята.")
        p["owner"] = uid
        record_activity(s, "claim", by=uid, to=k)
    else:
        unit = data.get("unit")
        hand = s["inventories"][uid]["hand"] if "inventories" in s else None
        if hand is not None:
            token = next((item for item in hand if item["id"] == data.get("token")), None)
            require(token is not None, "Выберите жетон из своей руки.")
            unit, power = token["unit"], token["power"]
        else:
            power = data.get("power")
            require(type(power) is int and 1 <= power <= 6, "Введите силу жетона от 1 до 6.")
        require(unit in UNITS and regional_cards.can_depart(p), "Недоступный приказ.")
        require(unit != "Блеф" or not campaign.get("players", {}).get(uid, {}).get("bluff_blocked"),
                "В этом раунде карта соперника запрещает ваш жетон блефа.")
        require(not ronin or unit not in ("Погром", "Дипломатия"), "Ронину этот жетон недоступен.")
        if unit == "Благословение":
            eligible = [(i,o) for i,o in enumerate(s["orders"])
                        if o["by"] == uid and o["to"] == k and regional_cards.can_bless(o)]
            index = data.get("bless_order")
            if index is None:
                target = eligible[-1][1] if eligible else None
            else:
                target = next((order for i,order in eligible if type(index) is int and i == index), None)
            require(target, "В провинции нужен ваш закрытый боевой приказ.")
            regional_cards.add_blessing(target, power)
            record_activity(s, "bless", by=uid, to=k, order_index=next(i for i,o in eligible if o is target),
                            origin=target["from"])
        else:
            placement = data.get("placement")
            if placement is None:
                # Requests from older clients inferred the slot from the token type.
                placement = "center"
                if uid != p["owner"]:
                    if unit == "Армия":
                        placement = data.get("source")
                    elif unit == "Флот":
                        placement = "sea"
            options = placement_options(s, uid, k)
            require(isinstance(placement, str) and placement in options, "Это место недоступно для жетона.")
            order = {"by":uid, "unit":unit, "from":"" if placement == "center" else placement, "to":k, "power":power}
            if hand is not None and campaign.get("original_cards"):
                order["token_id"] = token["id"]
            if unit != "Блеф" and unit not in options[placement]:
                require(data.get("as_bluff") is True,
                        "Жетон здесь не сработает. Подтвердите размещение для блефа.")
                order["feint"] = True
            s["orders"].append(order)
            record_activity(s, "order", by=uid, to=k, order_index=len(s["orders"])-1, origin=order["from"])
        if hand is not None:
            hand.remove(token)
    s["remaining"][uid] -= 1
    if s["stage"] == "orders":
        finish_order_turn(s, uid)
    else:
        advance(s)


def discard_piles(s, viewer):
    piles = {uid: Counter() for uid in s["players"]}
    for entry in s.get("history", []):
        for token in entry.get("discards", []):
            piles[token["by"]][token["unit"], token["power"]] += 1
        for order in entry["orders"]:
            if order["unit"] != "Блеф":
                bonus = order.get("bonus", 0)
                piles[order["by"]][order["unit"], order["power"]-bonus] += 1
                for power in order.get("blessings", [bonus] if bonus else []):
                    piles[order["by"]]["Благословение", power] += 1
    for token in s.get("manual_discards", []):
        if token["by"] == viewer or token.get("revealed"):
            piles[token["by"]][token["unit"], token["power"]] += 1
    for uid, player in s.get("campaign", {}).get("players", {}).items():
        for key, count in player.get("recovered", {}).items():
            unit, power = key.rsplit(":", 1)
            piles[uid][unit, int(power)] -= count
    return {
        uid: [{"unit": unit, "power": power, "count": count} for (unit, power), count in sorted(pile.items()) if count > 0]
        for uid, pile in piles.items()
    }


def view(s, uid):
    public = {key: value for key, value in s.items()
              if key not in ("inventories", "campaign", "manual_discards", "scorpion_scout", "spectators")}
    if "board" in s:
        public["board"] = public_board(s)
    loadout_version = TOKEN_LOADOUT_VERSION if not s.get("stage") else s.get("clan_tokens", 0)
    extra_tokens = CLAN_EXTRA_TOKENS if loadout_version >= 2 else {}
    if loadout_version == 2:
        extra_tokens = {**extra_tokens, "Лев": (("Армия", 2), ("Армия", 6))}
    public["clan_guide"] = {
        "abilities": variants.ABILITIES,
        "loadouts": {clan: token_loadout(clan, loadout_version) for clan in CLANS},
        "upgrades": LEGACY_TOKEN_UPGRADES if loadout_version == 1 else {},
        "extra_tokens": extra_tokens,
    }
    if s.get("stage"):
        public["discard_piles"] = discard_piles(s, uid)
    if "campaign" in s:
        public["campaign"] = variants.campaign_view(s,uid)
    if "inventories" in s:
        public["reserve_counts"] = {owner: len(stock["bag"]) for owner, stock in s["inventories"].items()}
        public["hand"] = s["inventories"].get(uid, {}).get("hand", [])
        if uid in s["inventories"]:
            public["reserve"] = [{"unit": token["unit"], "power": token["power"]}
                                 for token in sorted(s["inventories"][uid]["bag"],
                                                     key=lambda t: (UNITS.index(t["unit"]), t["power"]))]
            public["token_strengths"] = public["clan_guide"]["loadouts"][s["players"][uid]["clan"]]
    public["orders"] = [dict(o) if o["by"] == uid else
                        {key:o[key] for key in ("by","to","from","bonus","unit","power","faceup")
                         if key in o and (key not in ("unit", "power") or o.get("faceup"))}
                        for o in s.get("orders",[])]
    if s["phase"] == "playing" and s.get("stage") == "orders" and s.get("turn") == uid:
        public["placements"] = {target: placement_options(s, uid, target) for target in s["board"]}
    if s["phase"] == "playing" and s.get("stage") == "unicorn_swap" and s.get("turn") == uid:
        public["unicorn_swap_pairs"] = unicorn_swap_options(s, uid)
    scout = s.get("scorpion_scout", {})
    if scout.get("round") == s.get("round") and scout.get("by") == uid:
        public["scorpion_scout"] = {"event": scout["event"], "order": scout["order"]}
    if s["phase"] == "playing" and s.get("stage") == "scorpion_scout" and s.get("turn") == uid:
        if "scorpion_scout" not in public:
            public["scorpion_scout_options"] = scorpion_scout_options(s)
    if s["phase"] == "finished":
        scores = Counter(dict.fromkeys(s["players"], 0))
        provinces = Counter()
        controlled = Counter()
        breakdown = {uid: {"provinces": {}, "regions": {}} for uid in s["players"]}
        region_provinces = {}
        for id, p in s["board"].items():
            if p["special"] == "Пепел":
                continue
            if p["owner"]:
                provinces[p["owner"]] += 1
                honor = province_honor(p)
                breakdown[p["owner"]]["provinces"][id] = honor
                scores[p["owner"]] += honor
            if variants.honor_eligible(p):
                region_provinces.setdefault(p["region"], []).append(id)
        for region, owner in variants.regions_owned(s["board"]).items():
            scores[owner] += 5
            controlled[owner] += 1
            breakdown[owner]["regions"][region] = {"provinces": region_provinces[region], "points": 5}
        if "campaign" in s:
            bonuses = variants.final_bonuses(s, LAND)
            public["bonuses"] = bonuses
            for owner, award in bonuses.items():
                scores[owner] += award["goal_points"] + award["clan_points"]
        public["scores"] = scores
        ranking = {uid: (score, controlled[uid], provinces[uid]) for uid,score in scores.items()}
        if s.get("finish_reason") == "concession":
            public["winners"] = s["concession_winners"]
        elif ranking:
            last_rank = None
            for position, uid in enumerate(sorted(ranking, key=ranking.get, reverse=True), 1):
                if ranking[uid] != last_rank:
                    place = position
                    last_rank = ranking[uid]
                breakdown[uid]["place"] = place
            public["score_breakdown"] = breakdown
            public["winners"] = [uid for uid, details in breakdown.items() if details["place"] == 1]
    return public
