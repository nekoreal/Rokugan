import hashlib
import hmac
import json
import os
import re
import secrets
import time
import game
from datetime import timedelta
from pathlib import Path
from urllib.parse import parse_qsl

from flask import Flask, abort, jsonify, render_template, request, session
from sqlalchemy import JSON, Column, ForeignKey, Integer, MetaData, String, Table, create_engine, select
from sqlalchemy.engine import URL

app = Flask(__name__)
app.config.update(SECRET_KEY=os.environ["SECRET_KEY"], SESSION_COOKIE_SECURE=True,
                  SESSION_COOKIE_SAMESITE="Lax", MAX_CONTENT_LENGTH=16384,
                  SESSION_REFRESH_EACH_REQUEST=False,
                  PERMANENT_SESSION_LIFETIME=timedelta(days=90))
token = os.environ.get("BOT_TOKEN")
bot_username = os.environ.get("BOT_USERNAME", "")
if bot_username and not re.fullmatch(r"[A-Za-z0-9_]{5,32}", bot_username):
    raise ValueError("BOT_USERNAME must be a Telegram bot username without @.")
auth_mode = os.environ.get("AUTH_MODE", "both")
if auth_mode not in {"both", "guest", "telegram"}:
    raise ValueError("AUTH_MODE must be both, guest, or telegram.")
if auth_mode == "telegram" and not token:
    raise ValueError("BOT_TOKEN is required with AUTH_MODE=telegram.")
db_path = Path(os.environ.get("GAME_DB_PATH") or Path(app.instance_path) / "game.db")
db_path.parent.mkdir(parents=True, exist_ok=True)
db = create_engine(URL.create("sqlite", database=str(db_path)))
meta = MetaData()
rooms = Table("rooms", meta, Column("id", Integer, primary_key=True), Column("state", JSON, nullable=False))
invites = Table("room_invites", meta, Column("code", String(24), primary_key=True),
                Column("room_id", ForeignKey(rooms.c.id), nullable=False, unique=True))
meta.create_all(db)

def allowed_uid():
    uid = session.get("uid")
    if not uid:
        return None
    identity_type = "guest" if uid.startswith("guest:") else "telegram"
    return uid if auth_mode in ("both", identity_type) else None


@app.get("/")
def index():
    bot_id = token.partition(":")[0] if token and bot_username and auth_mode != "guest" else ""
    return render_template("index.html", telegram_bot_id=bot_id if bot_id.isdecimal() else "")


@app.get("/healthz")
def health():
    with db.connect() as conn:
        conn.exec_driver_sql("SELECT 1 FROM rooms LIMIT 1")
    return jsonify(ok=True)


def telegram_login_allowed():
    if auth_mode == "guest":
        return jsonify(error="Вход через Telegram отключён."), 403
    if not token:
        abort(503)
    if not request.is_json:
        abort(415)
    if not isinstance(request.json, dict):
        abort(403)


def verify_telegram_signature(data, secret_key):
    signature = data.pop("hash")
    if not isinstance(signature, str) or not re.fullmatch(r"[a-f0-9]{64}", signature):
        abort(403)
    if any(type(value) not in (str, int) or "\n" in str(value) or "\r" in str(value) for value in data.values()):
        abort(403)
    check = "\n".join(f"{key}={data[key]}" for key in sorted(data))
    expected = hmac.new(secret_key, check.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature) or not -30 <= time.time()-int(data["auth_date"]) <= 300:
        abort(403)


def telegram_session(user):
    uid, name = str(int(user["id"])), str(user["first_name"])[:80]
    avatar = user.get("photo_url")
    session.clear()
    session.permanent = True
    session.update(uid=uid, name=name)
    if isinstance(avatar, str) and avatar.startswith("https://") and len(avatar) <= 512:
        session["avatar"] = avatar
    return jsonify(ok=True)


@app.post("/login")
def login():
    blocked = telegram_login_allowed()
    if blocked:
        return blocked
    try:
        pairs = parse_qsl(request.json["initData"], strict_parsing=True)
        data = dict(pairs)
        if len(data) != len(pairs):
            abort(403)
        secret = hmac.digest(b"WebAppData", token.encode(), "sha256")
        verify_telegram_signature(data, secret)
        return telegram_session(json.loads(data["user"]))
    except (ValueError, KeyError, TypeError, AttributeError):
        abort(403)


@app.post("/login/widget")
def login_widget():
    blocked = telegram_login_allowed()
    if blocked:
        return blocked
    if not bot_username:
        abort(503)
    try:
        data = dict(request.json)
        verify_telegram_signature(data, hashlib.sha256(token.encode()).digest())
        return telegram_session(data)
    except (ValueError, KeyError, TypeError, AttributeError):
        abort(403)


@app.get("/session")
def current_session():
    uid = allowed_uid()
    return jsonify(name=session.get("name") if uid else None,
                   telegram=bool(uid and not uid.startswith("guest:")), auth_mode=auth_mode,
                   signed_out=bool(session.get("signed_out")))


@app.post("/logout")
def logout():
    if not request.is_json:
        abort(415)
    session.clear()
    session["signed_out"] = True
    return jsonify(ok=True)


@app.post("/guest")
def guest():
    if auth_mode == "telegram":
        return jsonify(error="Откройте игру в Telegram Mini App."), 403
    data = request.get_json(silent=True)
    name = data.get("name") if isinstance(data, dict) else None
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 40 or not name.strip().isprintable():
        return jsonify(error="Введите имя от 1 до 40 символов."), 400
    if not allowed_uid():
        session.clear()
        session.permanent = True
        session["uid"] = "guest:" + secrets.token_urlsafe(24)
    if session["uid"].startswith("guest:"):
        session["name"] = name.strip()
    return jsonify(name=session["name"])


@app.post("/rooms")
def create_room():
    uid = allowed_uid()
    if not uid:
        abort(401)
    code = secrets.token_urlsafe(18)
    state = {"phase": "waiting", "players": {}, "board": {}, "host": uid}
    with db.begin() as conn:
        room_id = conn.execute(rooms.insert().values(state=state)).inserted_primary_key[0]
        conn.execute(invites.insert().values(code=code, room_id=room_id))
    return jsonify(room=code), 201


@app.post("/table")
def table():
    uid = allowed_uid()
    if not uid:
        abort(401)
    if not request.is_json or not isinstance(request.json, dict):
        abort(400)
    now = int(time.time())
    data = request.json
    code = data.get("room")
    if not isinstance(code, str) or not re.fullmatch(r"[A-Za-z0-9_-]{24}", code):
        return jsonify(error="Откройте действующую ссылку на комнату."), 404
    with db.begin() as conn:
        conn.exec_driver_sql("BEGIN IMMEDIATE")
        row = conn.execute(select(rooms).join(invites).where(invites.c.code == code)).first()
        if row is None:
            return jsonify(error="Комната не найдена."), 404
        room, state = row
        labels_changed = game.refresh_map_labels(state)
        players = state["players"]
        seat = players.get(uid)
        action = data.get("action", "view")
        active = [key for key, value in players.items() if value["active"]]
        error = None
        if action == "join" and state["phase"] == "waiting" and (seat or len(active) < 5):
            used = {p.get("clan") for key, p in players.items() if key != uid}
            clan = data.get("clan")
            if clan not in game.CLANS or clan in used:
                error = "Выберите свободный клан."
            else:
                players[uid] = {"name": session["name"], "avatar": session.get("avatar"),
                                "clan": clan, "active": True, "seen": now}
        elif action == "leave" and uid in active:
            if state["phase"] == "waiting":
                del players[uid]
                if state["host"] == uid:
                    state["host"] = next(iter(players), uid)
            else:
                players[uid]["active"] = False
                game.record_activity(state, "leave", by=uid)
                if state["phase"] == "playing" and len(active) <= 2:
                    state["phase"] = "finished"
                    state["finish_reason"] = "concession"
                    state["concession_winners"] = [key for key in active if key != uid]
        elif action == "start" and state["phase"] == "waiting" and len(active) >= 2 and uid in active and uid == state["host"]:
            state["phase"] = "playing"
            game.begin(state)
        elif action == "scout_seen" and seat:
            try:
                game.acknowledge_scout(state, uid, data.get("event"))
            except ValueError as exc:
                error = str(exc)
        elif action == "card_options" and state["phase"] == "playing" and uid in active:
            try:
                _, step = game.card_options(state, uid, data)
                return jsonify(step=step)
            except ValueError as exc:
                return jsonify(error=str(exc)), 409
        elif action == "move" and state["phase"] == "playing" and uid in active:
            try:
                game.move(state, uid, data)
            except ValueError as exc:
                error = str(exc)
        elif action != "view":
            error = "Действие недоступно."
        if error:
            return jsonify(error=error), 409
        if state.get("turn") and not players[state["turn"]]["active"]:
            game.advance(state)
        seat = players.get(uid)
        if seat and seat["active"] and (action != "view" or now - seat["seen"] >= 5):
            seat["seen"] = now
            heartbeat = True
        else:
            heartbeat = False
        spectators = state.get("spectators", {})
        present = {key: spectator for key, spectator in spectators.items() if now - spectator["seen"] <= 15}
        if state["phase"] == "waiting" and not seat:
            spectator = present.get(uid, {})
            if now - spectator.get("seen", 0) >= 5:
                present[uid] = {"name": session["name"], "avatar": session.get("avatar"), "seen": now}
        else:
            present.pop(uid, None)
            if state["phase"] != "waiting":
                present.clear()
        if present != spectators:
            state["spectators"] = present
            heartbeat = True
        if action != "view" or heartbeat or labels_changed:
            conn.execute(rooms.update().where(rooms.c.id == room).values(state=state))
    spectator_list = {key: {"name": spectator["name"], "avatar": spectator.get("avatar")}
                      for key, spectator in present.items()}
    return jsonify(**game.view(state, uid), room=code, me=uid, now=now, clans=game.CLANS,
                   units=game.UNITS, spectators=spectator_list)


@app.after_request
def no_cache(response):
    response.headers["Cache-Control"] = "no-store"
    return response
