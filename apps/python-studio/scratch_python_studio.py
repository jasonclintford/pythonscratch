#!/usr/bin/env python3
"""Scratch-like visual programming studio with game, sandbox, and editor modes."""

from __future__ import annotations

import copy
import inspect
import json
import math
import random
import re
import threading
import time
from dataclasses import dataclass
from pathlib import Path

import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from tkinter.scrolledtext import ScrolledText


@dataclass(frozen=True)
class BlockTemplate:
    opcode: str
    category: str
    label: str
    args: tuple[tuple[str, str], ...]


BLOCKS: tuple[BlockTemplate, ...] = (
    BlockTemplate("forever_begin", "Structure", "Forever", ()),
    BlockTemplate("repeat_begin", "Structure", "Repeat {times} times", (("times", "10"),)),
    BlockTemplate("if_key_begin", "Structure", "If key {key} pressed", (("key", "Right"),)),
    BlockTemplate("if_touching_edge_begin", "Structure", "If touching edge", ()),
    BlockTemplate("if_touching_sprite_begin", "Structure", "If touching sprite {target}", (("target", "Sprite2"),)),
    BlockTemplate("else_block", "Structure", "Else", ()),
    BlockTemplate("end_block", "Structure", "End Block", ()),
    BlockTemplate("move_steps", "Motion", "Move {steps} steps", (("steps", "10"),)),
    BlockTemplate("turn_right", "Motion", "Turn right {degrees}", (("degrees", "15"),)),
    BlockTemplate("turn_left", "Motion", "Turn left {degrees}", (("degrees", "15"),)),
    BlockTemplate("set_heading", "Motion", "Set heading {degrees}", (("degrees", "90"),)),
    BlockTemplate("go_to", "Motion", "Go to x:{x} y:{y}", (("x", "0"), ("y", "0"))),
    BlockTemplate("change_x", "Motion", "Change x by {delta}", (("delta", "10"),)),
    BlockTemplate("change_y", "Motion", "Change y by {delta}", (("delta", "10"),)),
    BlockTemplate("bounce_edge", "Motion", "Bounce on edge", ()),
    BlockTemplate("random_position", "Motion", "Random position", ()),
    BlockTemplate("point_to_sprite", "Motion", "Point toward {target}", (("target", "Sprite2"),)),
    BlockTemplate("say", "Looks", "Say '{text}' for {seconds}s", (("text", "Hello"), ("seconds", "1.0"))),
    BlockTemplate("set_color", "Looks", "Set color {color}", (("color", "#ef4444"),)),
    BlockTemplate("set_size", "Looks", "Set size {size}", (("size", "28"),)),
    BlockTemplate("set_shape", "Looks", "Set shape {shape}", (("shape", "circle"),)),
    BlockTemplate("set_var", "Variables", "Set var {name} = {value}", (("name", "score"), ("value", "0"))),
    BlockTemplate("change_var", "Variables", "Change var {name} by {delta}", (("name", "score"), ("delta", "1"))),
    BlockTemplate("wait", "Timing", "Wait {seconds} sec", (("seconds", "0.02"),)),
    BlockTemplate("print_text", "Timing", "Log '{text}'", (("text", "tick"),)),
)

TEMPLATE_BY_OPCODE = {item.opcode: item for item in BLOCKS}
CATEGORY_COLORS = {
    "Structure": "#e11d48",
    "Motion": "#0284c7",
    "Looks": "#9333ea",
    "Variables": "#d97706",
    "Timing": "#0f766e",
}
ARG_OPTIONS = {
    "key": ("Right", "Left", "Up", "Down", "space", "a", "d", "w", "s"),
    "shape": ("circle", "square", "triangle"),
}
VALID_SHAPES = {"circle", "square", "triangle"}
BEGIN_KIND = {
    "forever_begin": "forever",
    "repeat_begin": "loop",
    "if_key_begin": "if",
    "if_touching_edge_begin": "if",
    "if_touching_sprite_begin": "if",
}
VAR_PATTERN = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")


def make_block(opcode: str) -> dict:
    template = TEMPLATE_BY_OPCODE[opcode]
    return {"opcode": opcode, "args": {k: v for k, v in template.args}}


def block_text(block: dict) -> str:
    template = TEMPLATE_BY_OPCODE.get(block.get("opcode", ""))
    if not template:
        return str(block.get("opcode", "unknown"))
    text = template.label
    args = block.get("args", {})
    for key, default in template.args:
        text = text.replace("{" + key + "}", str(args.get(key, default)))
    return text


def parse_number(value, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return float(default)


def parse_value(value):
    if isinstance(value, (int, float, bool)) or value is None:
        return value
    text = str(value).strip()
    lower = text.lower()
    if lower == "true":
        return True
    if lower == "false":
        return False
    if lower in {"none", "null"}:
        return None
    try:
        if "." not in text and "e" not in lower:
            return int(text)
    except ValueError:
        pass
    try:
        return float(text)
    except ValueError:
        return text


def sanitize_name(name: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9_]", "_", name.strip())
    if not clean:
        return "sprite"
    if clean[0].isdigit():
        clean = "_" + clean
    return clean


def unique_name(base: str, existing: set[str]) -> str:
    if base not in existing:
        return base
    i = 2
    while f"{base}{i}" in existing:
        i += 1
    return f"{base}{i}"


def quote(value: str) -> str:
    return repr(str(value))


def sprite(name: str, x: float, y: float, heading: float, color: str, size: float, shape: str, script=None) -> dict:
    return {
        "name": name,
        "x": float(x),
        "y": float(y),
        "heading": float(heading),
        "color": color,
        "size": float(size),
        "shape": shape,
        "script": copy.deepcopy(script or []),
    }


def default_enemy_script() -> list[dict]:
    return [
        make_block("forever_begin"),
        {"opcode": "move_steps", "args": {"steps": "5"}},
        make_block("if_touching_edge_begin"),
        make_block("bounce_edge"),
        make_block("end_block"),
        {"opcode": "wait", "args": {"seconds": "0.02"}},
        make_block("end_block"),
    ]


def keyboard_script() -> list[dict]:
    return [
        make_block("forever_begin"),
        {"opcode": "if_key_begin", "args": {"key": "Right"}},
        {"opcode": "set_heading", "args": {"degrees": "0"}},
        {"opcode": "move_steps", "args": {"steps": "6"}},
        make_block("end_block"),
        {"opcode": "if_key_begin", "args": {"key": "Left"}},
        {"opcode": "set_heading", "args": {"degrees": "180"}},
        {"opcode": "move_steps", "args": {"steps": "6"}},
        make_block("end_block"),
        {"opcode": "if_key_begin", "args": {"key": "Up"}},
        {"opcode": "set_heading", "args": {"degrees": "90"}},
        {"opcode": "move_steps", "args": {"steps": "6"}},
        make_block("end_block"),
        {"opcode": "if_key_begin", "args": {"key": "Down"}},
        {"opcode": "set_heading", "args": {"degrees": "270"}},
        {"opcode": "move_steps", "args": {"steps": "6"}},
        make_block("end_block"),
        {"opcode": "wait", "args": {"seconds": "0.02"}},
        make_block("end_block"),
    ]


def chaser_script() -> list[dict]:
    return [
        make_block("forever_begin"),
        {"opcode": "point_to_sprite", "args": {"target": "Hero"}},
        {"opcode": "move_steps", "args": {"steps": "3"}},
        make_block("if_touching_edge_begin"),
        make_block("bounce_edge"),
        make_block("end_block"),
        {"opcode": "wait", "args": {"seconds": "0.03"}},
        make_block("end_block"),
    ]


def default_project() -> dict:
    return {
        "name": "Visual Python Sandbox",
        "settings": {"width": 780, "height": 460, "fps": 60},
        "variables": {"score": 0, "goal": 10},
        "sprites": [
            sprite("Hero", -150, 0, 0, "#2563eb", 30, "circle", keyboard_script()),
            sprite("Chaser", 120, 40, 180, "#dc2626", 30, "square", chaser_script()),
            sprite("Goal", 200, -100, 0, "#f59e0b", 24, "circle", []),
        ],
    }


def normalize_project(data: dict) -> dict:
    if not isinstance(data, dict):
        raise ValueError("Project JSON must be an object.")
    out = default_project()
    out["name"] = str(data.get("name", out["name"]))
    settings = data.get("settings", {}) if isinstance(data.get("settings"), dict) else {}
    out["settings"] = {
        "width": int(max(320, min(1920, parse_number(settings.get("width", 780), 780)))),
        "height": int(max(240, min(1200, parse_number(settings.get("height", 460), 460)))),
        "fps": int(max(10, min(240, parse_number(settings.get("fps", 60), 60)))),
    }

    vars_raw = data.get("variables", {})
    out["variables"] = {str(k): parse_value(v) for k, v in vars_raw.items()} if isinstance(vars_raw, dict) else {}

    sprites = []
    used = set()
    sprites_raw = data.get("sprites", [])
    if isinstance(sprites_raw, list):
        for i, item in enumerate(sprites_raw):
            if not isinstance(item, dict):
                continue
            name = unique_name(str(item.get("name", f"Sprite{i + 1}")), used)
            used.add(name)
            shape = str(item.get("shape", "circle")).lower()
            if shape not in VALID_SHAPES:
                shape = "circle"
            script_blocks = []
            raw_script = item.get("script", [])
            if isinstance(raw_script, list):
                for block in raw_script:
                    if not isinstance(block, dict):
                        continue
                    opcode = str(block.get("opcode", ""))
                    template = TEMPLATE_BY_OPCODE.get(opcode)
                    if not template:
                        continue
                    args = block.get("args", {}) if isinstance(block.get("args"), dict) else {}
                    script_blocks.append(
                        {"opcode": opcode, "args": {k: str(args.get(k, d)) for k, d in template.args}}
                    )
            sprites.append(
                sprite(
                    name,
                    parse_number(item.get("x", 0), 0),
                    parse_number(item.get("y", 0), 0),
                    parse_number(item.get("heading", 90), 90),
                    str(item.get("color", "#2563eb")),
                    max(6.0, min(220.0, parse_number(item.get("size", 28), 28))),
                    shape,
                    script_blocks,
                )
            )
    out["sprites"] = sprites or [sprite("Sprite1", 0, 0, 90, "#2563eb", 28, "circle", [])]
    return out


class ProjectState:
    def __init__(self, project: dict):
        self.project = normalize_project(project)
        self.listeners = []

    def subscribe(self, callback):
        self.listeners.append(callback)

    def set(self, project: dict) -> None:
        self.project = normalize_project(project)
        self.notify()

    def notify(self) -> None:
        for callback in self.listeners:
            callback()


def compile_begin(opcode: str, args: dict) -> str:
    if opcode == "forever_begin":
        return "while runtime.running:"
    if opcode == "repeat_begin":
        return f"for _ in range(max(0, int(runtime.to_number({quote(args.get('times', '10'))})))):"
    if opcode == "if_key_begin":
        return f"if runtime.is_key_pressed({quote(args.get('key', 'Right'))}):"
    if opcode == "if_touching_edge_begin":
        return "if runtime.touching_edge(sprite):"
    if opcode == "if_touching_sprite_begin":
        return f"if runtime.touching_sprite(sprite, {quote(args.get('target', 'Sprite2'))}):"
    raise ValueError(f"Unsupported block {opcode}")


def compile_action(opcode: str, args: dict) -> str:
    if opcode == "move_steps":
        return f"runtime.move(sprite, {quote(args.get('steps', '10'))})"
    if opcode == "turn_right":
        return f"runtime.turn(sprite, {quote(args.get('degrees', '15'))})"
    if opcode == "turn_left":
        return f"runtime.turn(sprite, -runtime.to_number({quote(args.get('degrees', '15'))}))"
    if opcode == "set_heading":
        return f"runtime.set_heading(sprite, {quote(args.get('degrees', '90'))})"
    if opcode == "go_to":
        return f"runtime.go_to(sprite, {quote(args.get('x', '0'))}, {quote(args.get('y', '0'))})"
    if opcode == "change_x":
        return f"runtime.change_x(sprite, {quote(args.get('delta', '10'))})"
    if opcode == "change_y":
        return f"runtime.change_y(sprite, {quote(args.get('delta', '10'))})"
    if opcode == "bounce_edge":
        return "runtime.bounce_edge(sprite)"
    if opcode == "random_position":
        return "runtime.random_position(sprite)"
    if opcode == "point_to_sprite":
        return f"runtime.point_to(sprite, {quote(args.get('target', 'Sprite2'))})"
    if opcode == "say":
        return (
            f"runtime.say(sprite, runtime.interpolate({quote(args.get('text', 'Hello'))}), "
            f"{quote(args.get('seconds', '1.0'))})"
        )
    if opcode == "set_color":
        return f"runtime.set_color(sprite, {quote(args.get('color', '#ef4444'))})"
    if opcode == "set_size":
        return f"runtime.set_size(sprite, {quote(args.get('size', '28'))})"
    if opcode == "set_shape":
        return f"runtime.set_shape(sprite, {quote(args.get('shape', 'circle'))})"
    if opcode == "set_var":
        return (
            f"runtime.set_var({quote(args.get('name', 'score'))}, "
            f"runtime.to_value(runtime.interpolate({quote(args.get('value', '0'))})))"
        )
    if opcode == "change_var":
        return f"runtime.change_var({quote(args.get('name', 'score'))}, {quote(args.get('delta', '1'))})"
    if opcode == "wait":
        return f"runtime.wait({quote(args.get('seconds', '0.02'))})"
    if opcode == "print_text":
        return f"runtime.log(runtime.interpolate({quote(args.get('text', 'tick'))}))"
    return f"runtime.log('Unsupported block: {opcode}')"


def compile_blocks(blocks: list[dict], indent: int = 1) -> list[str]:
    lines = []
    level = indent
    stack = []
    for i, block in enumerate(blocks, 1):
        opcode = block.get("opcode", "")
        args = block.get("args", {}) if isinstance(block.get("args"), dict) else {}
        if opcode == "end_block":
            if not stack:
                raise ValueError(f"Unexpected End Block at line {i}.")
            if stack[-1] == "forever":
                lines.append("    " * level + "runtime.cooperate()")
            stack.pop()
            level -= 1
            continue
        if opcode == "else_block":
            if not stack or stack[-1] != "if":
                raise ValueError(f"Else without matching If at line {i}.")
            level -= 1
            lines.append("    " * level + "else:")
            level += 1
            continue
        if opcode in BEGIN_KIND:
            lines.append("    " * level + compile_begin(opcode, args))
            level += 1
            stack.append(BEGIN_KIND[opcode])
            if BEGIN_KIND[opcode] == "loop":
                lines.append("    " * level + "if not runtime.running:")
                lines.append("    " * (level + 1) + "break")
            continue
        lines.append("    " * level + compile_action(opcode, args))
    if stack:
        raise ValueError("Missing End Block(s).")
    return lines or ["    " * indent + "runtime.cooperate()"]


def compile_project(project: dict) -> tuple[str, dict[str, str]]:
    source = []
    mapping = {}
    used = set()
    for spr in project.get("sprites", []):
        name = str(spr.get("name", "Sprite"))
        base = sanitize_name(name)
        func = f"script_{base}"
        n = 2
        while func in used:
            func = f"script_{base}_{n}"
            n += 1
        used.add(func)
        mapping[name] = func
        source.append(f"def {func}(runtime, sprite):")
        source.extend(compile_blocks(spr.get("script", []), 1))
        source.append("")
    return "\n".join(source).rstrip() + "\n", mapping


class VisualRuntime:
    def __init__(self, canvas: tk.Canvas, logger=None):
        self.canvas = canvas
        self.logger = logger
        self.lock = threading.RLock()
        self.running = False
        self.threads = []
        self.key_state = set()
        self.variables = {}
        self.sprites = {}
        self.width = int(parse_number(canvas.cget("width"), 780))
        self.height = int(parse_number(canvas.cget("height"), 460))

    def log(self, message: str) -> None:
        if self.logger:
            self.logger(str(message))

    def load_project(self, project: dict) -> None:
        settings = project.get("settings", {})
        self.width = int(parse_number(settings.get("width", self.width), self.width))
        self.height = int(parse_number(settings.get("height", self.height), self.height))
        self.width = max(320, self.width)
        self.height = max(240, self.height)
        self.canvas.configure(width=self.width, height=self.height)
        with self.lock:
            self.variables = {str(k): v for k, v in project.get("variables", {}).items()}
            self.sprites = {}
            for spr in project.get("sprites", []):
                name = str(spr.get("name", "Sprite"))
                shape = str(spr.get("shape", "circle")).lower()
                if shape not in VALID_SHAPES:
                    shape = "circle"
                self.sprites[name] = {
                    "x": parse_number(spr.get("x", 0), 0.0),
                    "y": parse_number(spr.get("y", 0), 0.0),
                    "heading": parse_number(spr.get("heading", 90), 90.0),
                    "color": str(spr.get("color", "#2563eb")),
                    "size": max(6.0, min(220.0, parse_number(spr.get("size", 28), 28.0))),
                    "shape": shape,
                    "say": "",
                    "say_until": 0.0,
                }

    def start(self, scripts: list[tuple[str, callable]]) -> None:
        self.stop()
        self.running = True
        self.threads = []
        for sprite_name, fn in scripts:
            if sprite_name not in self.sprites:
                continue
            th = threading.Thread(target=self._run_script, args=(sprite_name, fn), daemon=True)
            self.threads.append(th)
            th.start()

    def _run_script(self, sprite_name: str, fn) -> None:
        try:
            fn(self, sprite_name)
        except Exception as exc:  # noqa: BLE001
            self.log(f"[Script Error] {sprite_name}: {exc}")

    def stop(self) -> None:
        self.running = False

    def to_number(self, raw, default: float = 0.0) -> float:
        return parse_number(raw, default)

    def to_value(self, raw):
        return parse_value(raw)

    def interpolate(self, text: str) -> str:
        raw = str(text)

        def repl(match):
            with self.lock:
                return str(self.variables.get(match.group(1), ""))

        return VAR_PATTERN.sub(repl, raw)

    def move(self, name: str, steps) -> None:
        n = self.to_number(steps)
        with self.lock:
            s = self.sprites.get(name)
            if not s:
                return
            angle = math.radians(s["heading"])
            s["x"] += math.cos(angle) * n
            s["y"] += math.sin(angle) * n

    def turn(self, name: str, degrees) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if s:
                s["heading"] = (s["heading"] + self.to_number(degrees)) % 360

    def set_heading(self, name: str, degrees) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if s:
                s["heading"] = self.to_number(degrees, s["heading"]) % 360

    def go_to(self, name: str, x, y) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if s:
                s["x"] = self.to_number(x, s["x"])
                s["y"] = self.to_number(y, s["y"])

    def set_position(self, name: str, x: float, y: float) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if s:
                s["x"] = float(x)
                s["y"] = float(y)

    def change_x(self, name: str, delta) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if s:
                s["x"] += self.to_number(delta)

    def change_y(self, name: str, delta) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if s:
                s["y"] += self.to_number(delta)

    def set_color(self, name: str, color: str) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if s:
                s["color"] = str(color)

    def set_size(self, name: str, size) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if s:
                s["size"] = max(6.0, min(220.0, self.to_number(size, s["size"])))

    def set_shape(self, name: str, shape: str) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if s and shape.lower() in VALID_SHAPES:
                s["shape"] = shape.lower()

    def random_position(self, name: str) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if not s:
                return
            half_x = self.width / 2 - s["size"] / 2
            half_y = self.height / 2 - s["size"] / 2
            s["x"] = random.uniform(-half_x, half_x)
            s["y"] = random.uniform(-half_y, half_y)

    def point_to(self, name: str, target: str) -> None:
        with self.lock:
            a = self.sprites.get(name)
            b = self.sprites.get(target)
            if not a or not b:
                return
            dx = b["x"] - a["x"]
            dy = b["y"] - a["y"]
            if dx == 0 and dy == 0:
                return
            a["heading"] = math.degrees(math.atan2(dy, dx)) % 360

    def say(self, name: str, text: str, seconds=1.0) -> None:
        duration = max(0.05, min(30.0, self.to_number(seconds, 1.0)))
        with self.lock:
            s = self.sprites.get(name)
            if s:
                s["say"] = str(text)
                s["say_until"] = time.time() + duration

    def wait(self, seconds) -> None:
        duration = max(0.0, min(60.0, self.to_number(seconds, 0.0)))
        until = time.time() + duration
        while self.running and time.time() < until:
            time.sleep(min(0.02, until - time.time()))

    def cooperate(self) -> None:
        time.sleep(0.01)

    def set_var(self, name: str, value) -> None:
        with self.lock:
            self.variables[str(name)] = value

    def change_var(self, name: str, delta) -> None:
        with self.lock:
            key = str(name)
            cur = self.variables.get(key, 0)
            self.variables[key] = self.to_number(cur, 0.0) + self.to_number(delta, 0.0)

    def handle_key_press(self, keysym: str, char: str | None = None) -> None:
        with self.lock:
            self.key_state.add(str(keysym).lower())
            if char:
                self.key_state.add(str(char).lower())

    def handle_key_release(self, keysym: str, char: str | None = None) -> None:
        with self.lock:
            self.key_state.discard(str(keysym).lower())
            if char:
                self.key_state.discard(str(char).lower())

    def is_key_pressed(self, key: str) -> bool:
        with self.lock:
            return str(key).lower() in self.key_state

    def touching_edge(self, name: str) -> bool:
        with self.lock:
            s = self.sprites.get(name)
            if not s:
                return False
            half = s["size"] / 2
            return (
                s["x"] - half <= -self.width / 2
                or s["x"] + half >= self.width / 2
                or s["y"] - half <= -self.height / 2
                or s["y"] + half >= self.height / 2
            )

    def bounce_edge(self, name: str) -> None:
        with self.lock:
            s = self.sprites.get(name)
            if not s:
                return
            half = s["size"] / 2
            mx = self.width / 2
            my = self.height / 2
            bx = by = False
            if s["x"] + half > mx:
                s["x"] = mx - half
                bx = True
            if s["x"] - half < -mx:
                s["x"] = -mx + half
                bx = True
            if s["y"] + half > my:
                s["y"] = my - half
                by = True
            if s["y"] - half < -my:
                s["y"] = -my + half
                by = True
            if bx:
                s["heading"] = (180 - s["heading"]) % 360
            if by:
                s["heading"] = (-s["heading"]) % 360

    def touching_sprite(self, name: str, other: str) -> bool:
        with self.lock:
            a = self.sprites.get(name)
            b = self.sprites.get(other)
            if not a or not b:
                return False
            return math.hypot(a["x"] - b["x"], a["y"] - b["y"]) <= (a["size"] + b["size"]) / 2

    def variables_snapshot(self) -> dict:
        with self.lock:
            return copy.deepcopy(self.variables)

    def render(self) -> None:
        now = time.time()
        with self.lock:
            sprites = copy.deepcopy(self.sprites)
            variables = copy.deepcopy(self.variables)
        c = self.canvas
        c.delete("all")
        c.create_rectangle(0, 0, self.width, self.height, fill="#f4fbff", outline="")
        cx, cy = self.width / 2, self.height / 2
        c.create_line(cx, 0, cx, self.height, fill="#d2dae4")
        c.create_line(0, cy, self.width, cy, fill="#d2dae4")
        for name, s in sprites.items():
            x = cx + s["x"]
            y = cy - s["y"]
            half = s["size"] / 2
            if s["shape"] == "square":
                c.create_rectangle(x - half, y - half, x + half, y + half, fill=s["color"], outline="#102a43")
            elif s["shape"] == "triangle":
                points = []
                angle = math.radians(s["heading"])
                for off in (0, 140, 220):
                    ra = angle + math.radians(off)
                    points.extend((x + math.cos(ra) * half, y - math.sin(ra) * half))
                c.create_polygon(points, fill=s["color"], outline="#102a43")
            else:
                c.create_oval(x - half, y - half, x + half, y + half, fill=s["color"], outline="#102a43")
            rad = math.radians(s["heading"])
            c.create_line(x, y, x + math.cos(rad) * (half + 8), y - math.sin(rad) * (half + 8), fill="#102a43", width=2)
            c.create_text(x, y + half + 12, text=name, fill="#1f2933", font=("Consolas", 9))
            if s["say"] and s["say_until"] > now:
                c.create_text(x, y - half - 14, text=s["say"], fill="#111827", font=("Consolas", 9))
        if variables:
            c.create_text(8, 8, anchor="nw", text="\n".join(f"{k} = {v}" for k, v in variables.items()), fill="#334e68", font=("Consolas", 9))


def run_exported_project(project: dict) -> None:
    project = normalize_project(project)
    code, mapping = compile_project(project)
    root = tk.Tk()
    root.title(project.get("name", "Exported Visual Project"))
    canvas = tk.Canvas(root, width=project["settings"]["width"], height=project["settings"]["height"], bg="#f4fbff")
    canvas.pack(fill="both", expand=True)
    runtime = VisualRuntime(canvas)
    runtime.load_project(project)
    namespace = {"math": math, "random": random, "time": time}
    exec(code, namespace)
    scripts = [(name, namespace[fn]) for name, fn in mapping.items() if callable(namespace.get(fn))]
    root.bind("<KeyPress>", lambda e: runtime.handle_key_press(e.keysym, e.char))
    root.bind("<KeyRelease>", lambda e: runtime.handle_key_release(e.keysym, e.char))

    runtime.start(scripts)

    def frame():
        runtime.render()
        if runtime.running:
            root.after(int(1000 / max(10, project["settings"]["fps"])), frame)

    frame()
    root.protocol("WM_DELETE_WINDOW", lambda: (runtime.stop(), root.destroy()))
    root.mainloop()


def generate_export_script(project: dict) -> str:
    normalized = normalize_project(copy.deepcopy(project))
    compiled_source, mapping = compile_project(normalized)
    payload = json.dumps(normalized, indent=2)
    runtime_source = "\n".join(
        [
            inspect.getsource(parse_number).rstrip(),
            "",
            inspect.getsource(parse_value).rstrip(),
            "",
            inspect.getsource(VisualRuntime).rstrip(),
        ]
    )
    lines = [
        "#!/usr/bin/env python3",
        '"""Generated by Scratch Python Studio."""',
        "from __future__ import annotations",
        "",
        "import copy",
        "import json",
        "import math",
        "import random",
        "import re",
        "import threading",
        "import time",
        "import tkinter as tk",
        "",
        "VALID_SHAPES = {'circle', 'square', 'triangle'}",
        "VAR_PATTERN = re.compile(r'\\$\\{([A-Za-z_][A-Za-z0-9_]*)\\}')",
        "",
        runtime_source,
        "",
        "PROJECT = json.loads(r'''",
        payload,
        "''')",
        "",
        compiled_source.rstrip(),
        "",
        "def main():",
        "    root = tk.Tk()",
        "    root.title(PROJECT.get('name', 'Exported Visual Project'))",
        "    canvas = tk.Canvas(root, width=PROJECT['settings']['width'], height=PROJECT['settings']['height'], bg='#f4fbff')",
        "    canvas.pack(fill='both', expand=True)",
        "    runtime = VisualRuntime(canvas)",
        "    runtime.load_project(PROJECT)",
        "    scripts = {",
    ]
    for sprite_name, function_name in mapping.items():
        lines.append(f"        {sprite_name!r}: {function_name},")
    lines.extend(
        [
            "    }",
            "    runtime.start([(name, fn) for name, fn in scripts.items() if callable(fn)])",
            "    root.bind('<KeyPress>', lambda e: runtime.handle_key_press(e.keysym, e.char))",
            "    root.bind('<KeyRelease>', lambda e: runtime.handle_key_release(e.keysym, e.char))",
            "",
            "    def frame():",
            "        runtime.render()",
            "        if runtime.running:",
            "            root.after(int(1000 / max(10, PROJECT['settings'].get('fps', 60))), frame)",
            "    frame()",
            "    root.protocol('WM_DELETE_WINDOW', lambda: (runtime.stop(), root.destroy()))",
            "    root.mainloop()",
            "",
            "if __name__ == '__main__':",
            "    main()",
            "",
        ]
    )
    return "\n".join(lines)


def compute_indents(blocks: list[dict]) -> list[int]:
    indent = 0
    out = []
    for block in blocks:
        op = block.get("opcode", "")
        if op in {"else_block", "end_block"}:
            indent = max(0, indent - 1)
        out.append(indent)
        if op in BEGIN_KIND or op == "else_block":
            indent += 1
    return out


class VisualScriptEditor(ttk.Frame):
    def __init__(self, master, on_change=None):
        super().__init__(master)
        self.on_change = on_change
        self.blocks = []
        self.arg_vars = {}
        self._build_ui()

    def _build_ui(self) -> None:
        self.columnconfigure(0, weight=1)
        self.rowconfigure(0, weight=1)
        pane = ttk.PanedWindow(self, orient=tk.HORIZONTAL)
        pane.grid(row=0, column=0, sticky="nsew")

        pal = ttk.Frame(pane, padding=6)
        scr = ttk.Frame(pane, padding=6)
        args = ttk.Frame(pane, padding=6)
        pane.add(pal, weight=1)
        pane.add(scr, weight=2)
        pane.add(args, weight=1)

        ttk.Label(pal, text="Block Palette", font=("Consolas", 10, "bold")).pack(anchor="w")
        self.palette = ttk.Treeview(pal, show="tree", height=18)
        self.palette.pack(fill="both", expand=True)
        self.palette_opcodes = {}
        by_cat = {}
        for b in BLOCKS:
            by_cat.setdefault(b.category, []).append(b)
        for cat, items in by_cat.items():
            parent = self.palette.insert("", "end", text=cat, open=True)
            for item in items:
                node = self.palette.insert(parent, "end", text=item.label)
                self.palette_opcodes[node] = item.opcode
        ttk.Button(pal, text="Add Block", command=self.add_from_palette).pack(fill="x", pady=(6, 0))

        ttk.Label(scr, text="Script", font=("Consolas", 10, "bold")).pack(anchor="w")
        self.script_list = tk.Listbox(scr, exportselection=False, activestyle="none", height=18)
        self.script_list.pack(fill="both", expand=True)
        self.script_list.bind("<<ListboxSelect>>", lambda _e: self.render_args())
        buttons = ttk.Frame(scr)
        buttons.pack(fill="x", pady=(6, 0))
        ttk.Button(buttons, text="Up", command=self.move_up).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(buttons, text="Down", command=self.move_down).pack(side=tk.LEFT, padx=4)
        ttk.Button(buttons, text="Duplicate", command=self.duplicate).pack(side=tk.LEFT, padx=4)
        ttk.Button(buttons, text="Delete", command=self.delete).pack(side=tk.LEFT, padx=4)
        ttk.Button(buttons, text="Clear", command=self.clear).pack(side=tk.LEFT, padx=4)

        ttk.Label(args, text="Parameters", font=("Consolas", 10, "bold")).pack(anchor="w")
        self.args_frame = ttk.Frame(args)
        self.args_frame.pack(fill="both", expand=True)
        self.render_args()

    def selected_index(self) -> int | None:
        cur = self.script_list.curselection()
        return int(cur[0]) if cur else None

    def set_blocks(self, blocks: list[dict]) -> None:
        self.blocks = blocks
        self.refresh()

    def refresh(self, preserve: int | None = None) -> None:
        self.script_list.delete(0, tk.END)
        indents = compute_indents(self.blocks)
        for i, block in enumerate(self.blocks):
            self.script_list.insert(tk.END, f"{'  ' * indents[i]}{block_text(block)}")
            category = TEMPLATE_BY_OPCODE.get(block.get("opcode", ""), BlockTemplate("", "Structure", "", ())).category
            try:
                self.script_list.itemconfig(i, bg=CATEGORY_COLORS.get(category, "#888"), fg="white")
            except tk.TclError:
                pass
        if preserve is not None and self.blocks:
            preserve = max(0, min(preserve, len(self.blocks) - 1))
            self.script_list.selection_set(preserve)
            self.script_list.activate(preserve)
        self.render_args()

    def notify(self):
        if self.on_change:
            self.on_change()

    def add_from_palette(self) -> None:
        sel = self.palette.selection()
        if not sel:
            return
        opcode = self.palette_opcodes.get(sel[0])
        if not opcode:
            return
        idx = self.selected_index()
        block = make_block(opcode)
        if idx is None:
            self.blocks.append(block)
            idx = len(self.blocks) - 1
        else:
            idx += 1
            self.blocks.insert(idx, block)
        self.refresh(preserve=idx)
        self.notify()

    def move_up(self) -> None:
        idx = self.selected_index()
        if idx is None or idx <= 0:
            return
        self.blocks[idx - 1], self.blocks[idx] = self.blocks[idx], self.blocks[idx - 1]
        self.refresh(preserve=idx - 1)
        self.notify()

    def move_down(self) -> None:
        idx = self.selected_index()
        if idx is None or idx >= len(self.blocks) - 1:
            return
        self.blocks[idx + 1], self.blocks[idx] = self.blocks[idx], self.blocks[idx + 1]
        self.refresh(preserve=idx + 1)
        self.notify()

    def duplicate(self) -> None:
        idx = self.selected_index()
        if idx is None:
            return
        self.blocks.insert(idx + 1, copy.deepcopy(self.blocks[idx]))
        self.refresh(preserve=idx + 1)
        self.notify()

    def delete(self) -> None:
        idx = self.selected_index()
        if idx is None:
            return
        del self.blocks[idx]
        self.refresh(preserve=min(idx, len(self.blocks) - 1))
        self.notify()

    def clear(self) -> None:
        self.blocks.clear()
        self.refresh()
        self.notify()

    def update_arg(self, key: str, value: str) -> None:
        idx = self.selected_index()
        if idx is None:
            return
        self.blocks[idx].setdefault("args", {})[key] = value
        self.refresh(preserve=idx)
        self.notify()

    def render_args(self) -> None:
        for child in self.args_frame.winfo_children():
            child.destroy()
        idx = self.selected_index()
        if idx is None or idx >= len(self.blocks):
            ttk.Label(self.args_frame, text="Select a block to edit.").pack(anchor="w")
            return
        block = self.blocks[idx]
        template = TEMPLATE_BY_OPCODE.get(block.get("opcode", ""))
        if not template or not template.args:
            ttk.Label(self.args_frame, text="No parameters.").pack(anchor="w")
            return
        for row, (name, default) in enumerate(template.args):
            ttk.Label(self.args_frame, text=name).grid(row=row, column=0, sticky="w", pady=4)
            current = str(block.get("args", {}).get(name, default))
            var = tk.StringVar(value=current)
            options = ARG_OPTIONS.get(name)
            if options:
                w = ttk.Combobox(self.args_frame, textvariable=var, values=options, state="readonly")
                w.bind("<<ComboboxSelected>>", lambda _e, n=name, v=var: self.update_arg(n, v.get()))
            else:
                w = ttk.Entry(self.args_frame, textvariable=var)
                w.bind("<KeyRelease>", lambda _e, n=name, v=var: self.update_arg(n, v.get()))
            w.grid(row=row, column=1, sticky="ew", padx=(8, 0), pady=4)
        self.args_frame.columnconfigure(1, weight=1)


class SandboxModeFrame(ttk.Frame):
    def __init__(self, master, state: ProjectState):
        super().__init__(master)
        self.state = state
        self.runtime = None
        self.status = tk.StringVar(value="Sandbox idle")
        self.var_preview = tk.StringVar(value="")
        self.sprite_name = tk.StringVar()
        self.sprite_x = tk.StringVar()
        self.sprite_y = tk.StringVar()
        self.sprite_heading = tk.StringVar()
        self.sprite_size = tk.StringVar()
        self.sprite_color = tk.StringVar()
        self.sprite_shape = tk.StringVar(value="circle")
        self.var_name = tk.StringVar()
        self.var_value = tk.StringVar()
        self._build_ui()
        self.runtime = VisualRuntime(self.canvas, logger=self.queue_log)
        self.state.subscribe(self.refresh_from_state)
        self.refresh_from_state()
        self.render_loop()

    def _build_ui(self) -> None:
        self.columnconfigure(0, weight=1)
        self.rowconfigure(0, weight=1)
        pane = ttk.PanedWindow(self, orient=tk.HORIZONTAL)
        pane.grid(row=0, column=0, sticky="nsew")
        left = ttk.Frame(pane, padding=6)
        center = ttk.Frame(pane, padding=6)
        right = ttk.Frame(pane, padding=6)
        pane.add(left, weight=1)
        pane.add(center, weight=2)
        pane.add(right, weight=3)

        left.columnconfigure(0, weight=1)
        left.rowconfigure(0, weight=1)
        left.rowconfigure(1, weight=1)
        left.rowconfigure(2, weight=1)
        sprites_box = ttk.LabelFrame(left, text="Sprites", padding=6)
        sprites_box.grid(row=0, column=0, sticky="nsew")
        sprites_box.columnconfigure(0, weight=1)
        sprites_box.rowconfigure(0, weight=1)
        self.sprite_list = tk.Listbox(sprites_box, exportselection=False)
        self.sprite_list.grid(row=0, column=0, sticky="nsew")
        self.sprite_list.bind("<<ListboxSelect>>", lambda _e: self.on_sprite_selected())
        sprite_btns = ttk.Frame(sprites_box)
        sprite_btns.grid(row=1, column=0, sticky="ew", pady=(6, 0))
        ttk.Button(sprite_btns, text="Add", command=self.add_sprite).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(sprite_btns, text="Duplicate", command=self.dup_sprite).pack(side=tk.LEFT, padx=4)
        ttk.Button(sprite_btns, text="Remove", command=self.remove_sprite).pack(side=tk.LEFT, padx=4)

        prop = ttk.LabelFrame(left, text="Sprite Properties", padding=6)
        prop.grid(row=1, column=0, sticky="nsew", pady=6)
        prop.columnconfigure(1, weight=1)
        self.prop_row(prop, 0, "Name", self.sprite_name)
        self.prop_row(prop, 1, "X", self.sprite_x)
        self.prop_row(prop, 2, "Y", self.sprite_y)
        self.prop_row(prop, 3, "Heading", self.sprite_heading)
        self.prop_row(prop, 4, "Size", self.sprite_size)
        self.prop_row(prop, 5, "Color", self.sprite_color)
        ttk.Label(prop, text="Shape").grid(row=6, column=0, sticky="w", pady=2)
        ttk.Combobox(prop, textvariable=self.sprite_shape, values=tuple(VALID_SHAPES), state="readonly").grid(
            row=6, column=1, sticky="ew", pady=2
        )
        ttk.Button(prop, text="Apply", command=self.apply_sprite_props).grid(row=7, column=0, columnspan=2, sticky="ew", pady=(6, 0))

        vars_box = ttk.LabelFrame(left, text="Variables", padding=6)
        vars_box.grid(row=2, column=0, sticky="nsew")
        vars_box.columnconfigure(0, weight=1)
        vars_box.rowconfigure(0, weight=1)
        self.variable_list = tk.Listbox(vars_box, exportselection=False, height=7)
        self.variable_list.grid(row=0, column=0, columnspan=2, sticky="nsew")
        ttk.Entry(vars_box, textvariable=self.var_name).grid(row=1, column=0, sticky="ew", pady=(6, 0))
        ttk.Entry(vars_box, textvariable=self.var_value).grid(row=1, column=1, sticky="ew", padx=(6, 0), pady=(6, 0))
        ttk.Button(vars_box, text="Set", command=self.set_var).grid(row=2, column=0, sticky="ew", pady=(6, 0))
        ttk.Button(vars_box, text="Remove", command=self.remove_var).grid(row=2, column=1, sticky="ew", padx=(6, 0), pady=(6, 0))
        io = ttk.Frame(vars_box)
        io.grid(row=3, column=0, columnspan=2, sticky="ew", pady=(6, 0))
        ttk.Button(io, text="Save JSON", command=self.save_json).pack(side=tk.LEFT, fill="x", expand=True)
        ttk.Button(io, text="Load JSON", command=self.load_json).pack(side=tk.LEFT, fill="x", expand=True, padx=(6, 0))

        center.columnconfigure(0, weight=1)
        center.rowconfigure(1, weight=1)
        ctrls = ttk.Frame(center)
        ctrls.grid(row=0, column=0, sticky="ew")
        ttk.Button(ctrls, text="Run Sandbox", command=self.run_project).pack(side=tk.LEFT)
        ttk.Button(ctrls, text="Stop", command=self.stop_project).pack(side=tk.LEFT, padx=6)
        ttk.Button(ctrls, text="Reset", command=self.reset_world).pack(side=tk.LEFT)
        ttk.Label(ctrls, textvariable=self.status).pack(side=tk.LEFT, padx=12)
        self.canvas = tk.Canvas(center, width=780, height=460, bg="#f4fbff", highlightthickness=1, highlightbackground="#c9d6e2")
        self.canvas.grid(row=1, column=0, sticky="nsew", pady=(6, 0))
        ttk.Label(center, textvariable=self.var_preview, foreground="#334e68").grid(row=2, column=0, sticky="w", pady=(6, 0))
        self.log = ScrolledText(center, height=8, font=("Consolas", 9), state="disabled")
        self.log.grid(row=3, column=0, sticky="nsew", pady=(6, 0))

        right.columnconfigure(0, weight=1)
        right.rowconfigure(1, weight=1)
        ttk.Label(right, text="Sandbox Script Editor", font=("Consolas", 11, "bold")).grid(row=0, column=0, sticky="w")
        self.editor = VisualScriptEditor(right, on_change=lambda: self.status.set("Script changed"))
        self.editor.grid(row=1, column=0, sticky="nsew")

    def prop_row(self, parent, row: int, label: str, var: tk.StringVar) -> None:
        ttk.Label(parent, text=label).grid(row=row, column=0, sticky="w", pady=2)
        ttk.Entry(parent, textvariable=var).grid(row=row, column=1, sticky="ew", pady=2)

    def project(self) -> dict:
        return self.state.project

    def sprites(self) -> list[dict]:
        return self.project().setdefault("sprites", [])

    def selected_index(self) -> int | None:
        cur = self.sprite_list.curselection()
        return int(cur[0]) if cur else None

    def selected_sprite(self) -> dict | None:
        idx = self.selected_index()
        if idx is None:
            return None
        items = self.sprites()
        return items[idx] if 0 <= idx < len(items) else None

    def refresh_from_state(self) -> None:
        prev = self.selected_index()
        self.sprite_list.delete(0, tk.END)
        for spr in self.sprites():
            self.sprite_list.insert(tk.END, spr["name"])
        if self.sprites():
            idx = 0 if prev is None else max(0, min(prev, len(self.sprites()) - 1))
            self.sprite_list.selection_set(idx)
            self.sprite_list.activate(idx)
        self.refresh_variables()
        self.on_sprite_selected()
        if self.runtime and not self.runtime.running:
            self.runtime.load_project(self.project())

    def refresh_variables(self) -> None:
        self.variable_list.delete(0, tk.END)
        for k, v in self.project().get("variables", {}).items():
            self.variable_list.insert(tk.END, f"{k} = {v}")

    def on_sprite_selected(self) -> None:
        spr = self.selected_sprite()
        if not spr:
            self.editor.set_blocks([])
            return
        self.sprite_name.set(str(spr.get("name", "")))
        self.sprite_x.set(str(spr.get("x", 0)))
        self.sprite_y.set(str(spr.get("y", 0)))
        self.sprite_heading.set(str(spr.get("heading", 90)))
        self.sprite_size.set(str(spr.get("size", 28)))
        self.sprite_color.set(str(spr.get("color", "#2563eb")))
        self.sprite_shape.set(str(spr.get("shape", "circle")))
        self.editor.set_blocks(spr.setdefault("script", []))

    def add_sprite(self) -> None:
        names = {s["name"] for s in self.sprites()}
        self.sprites().append(sprite(unique_name("Sprite", names), 0, 0, 90, "#6366f1", 28, "circle", []))
        self.state.notify()

    def dup_sprite(self) -> None:
        spr = self.selected_sprite()
        if not spr:
            return
        cp = copy.deepcopy(spr)
        cp["name"] = unique_name(f"{spr['name']}_copy", {s['name'] for s in self.sprites()})
        self.sprites().append(cp)
        self.state.notify()

    def remove_sprite(self) -> None:
        idx = self.selected_index()
        if idx is None:
            return
        del self.sprites()[idx]
        if not self.sprites():
            self.sprites().append(sprite("Sprite1", 0, 0, 90, "#2563eb", 28, "circle", []))
        self.state.notify()

    def apply_sprite_props(self) -> None:
        spr = self.selected_sprite()
        if not spr:
            return
        new_name = self.sprite_name.get().strip() or spr["name"]
        others = {s["name"] for s in self.sprites() if s is not spr}
        if new_name in others:
            messagebox.showerror("Duplicate name", f"Sprite '{new_name}' already exists.")
            return
        spr["name"] = new_name
        spr["x"] = parse_number(self.sprite_x.get(), spr.get("x", 0))
        spr["y"] = parse_number(self.sprite_y.get(), spr.get("y", 0))
        spr["heading"] = parse_number(self.sprite_heading.get(), spr.get("heading", 90)) % 360
        spr["size"] = max(6.0, min(220.0, parse_number(self.sprite_size.get(), spr.get("size", 28))))
        spr["color"] = self.sprite_color.get().strip() or spr.get("color", "#2563eb")
        shape = self.sprite_shape.get().strip().lower()
        spr["shape"] = shape if shape in VALID_SHAPES else spr.get("shape", "circle")
        self.state.notify()

    def set_var(self) -> None:
        key = self.var_name.get().strip()
        if not key:
            return
        self.project().setdefault("variables", {})[key] = parse_value(self.var_value.get().strip())
        self.state.notify()

    def remove_var(self) -> None:
        cur = self.variable_list.curselection()
        if not cur:
            return
        key = self.variable_list.get(cur[0]).split("=", 1)[0].strip()
        self.project().setdefault("variables", {}).pop(key, None)
        self.state.notify()

    def queue_log(self, text: str) -> None:
        self.after(0, self.append_log, text)

    def append_log(self, text: str) -> None:
        self.log.configure(state="normal")
        self.log.insert(tk.END, text + "\n")
        self.log.see(tk.END)
        self.log.configure(state="disabled")

    def run_project(self) -> None:
        if not self.runtime:
            return
        project = normalize_project(copy.deepcopy(self.project()))
        try:
            source, mapping = compile_project(project)
            namespace = {"math": math, "random": random, "time": time}
            exec(source, namespace)
            scripts = [(name, namespace[fn]) for name, fn in mapping.items() if callable(namespace.get(fn))]
        except Exception as exc:  # noqa: BLE001
            messagebox.showerror("Compile error", str(exc))
            return
        self.runtime.load_project(project)
        self.runtime.start(scripts)
        self.status.set("Sandbox running")
        self.append_log("Sandbox started.")

    def stop_project(self) -> None:
        if self.runtime:
            self.runtime.stop()
            self.status.set("Sandbox stopped")
            self.append_log("Sandbox stopped.")

    def reset_world(self) -> None:
        if self.runtime:
            self.runtime.stop()
            self.runtime.load_project(self.project())
            self.status.set("Sandbox reset")
            self.append_log("World reset.")

    def render_loop(self) -> None:
        if self.runtime:
            self.runtime.render()
            vars_text = " | ".join(f"{k}={v}" for k, v in self.runtime.variables_snapshot().items())
            self.var_preview.set(vars_text)
        self.after(30, self.render_loop)

    def handle_key_press(self, event) -> None:
        if self.runtime:
            self.runtime.handle_key_press(event.keysym, event.char)

    def handle_key_release(self, event) -> None:
        if self.runtime:
            self.runtime.handle_key_release(event.keysym, event.char)

    def save_json(self) -> None:
        filename = sanitize_name(self.project().get("name", "project")) + ".json"
        path = filedialog.asksaveasfilename(
            title="Save project",
            defaultextension=".json",
            initialfile=filename,
            filetypes=[("JSON", "*.json")],
        )
        if not path:
            return
        with open(path, "w", encoding="utf-8") as f:
            json.dump(self.project(), f, indent=2)
        self.status.set(f"Saved: {Path(path).name}")

    def load_json(self) -> None:
        path = filedialog.askopenfilename(title="Load project", filetypes=[("JSON", "*.json")])
        if not path:
            return
        try:
            with open(path, "r", encoding="utf-8") as f:
                self.state.set(json.load(f))
            self.status.set(f"Loaded: {Path(path).name}")
        except Exception as exc:  # noqa: BLE001
            messagebox.showerror("Load failed", str(exc))


class GameModeFrame(ttk.Frame):
    def __init__(self, master, state: ProjectState):
        super().__init__(master)
        self.state = state
        self.runtime = None
        self.enemy_script = default_enemy_script()
        self.score = 0
        self.lives = 3
        self.target = 8
        self.running = False
        self.speed = 6
        self.status = tk.StringVar(value="Ready")
        self.score_text = tk.StringVar(value="Score: 0 | Lives: 3 | Goal: 8")
        self._build_ui()
        self.runtime = VisualRuntime(self.canvas, logger=self.queue_log)
        self.editor.set_blocks(self.enemy_script)
        self.after(250, self.start_game)
        self.loop()

    def _build_ui(self) -> None:
        self.columnconfigure(0, weight=1)
        self.rowconfigure(1, weight=1)
        ttk.Label(
            self,
            text="Demo game: Coin Dash. Move with arrow keys, collect coins, avoid enemy. Enemy AI is block-scripted.",
            font=("Consolas", 10),
            wraplength=1400,
        ).grid(row=0, column=0, sticky="ew", padx=8, pady=(8, 4))
        pane = ttk.PanedWindow(self, orient=tk.HORIZONTAL)
        pane.grid(row=1, column=0, sticky="nsew", padx=8, pady=8)
        left = ttk.Frame(pane, padding=6)
        right = ttk.Frame(pane, padding=6)
        pane.add(left, weight=2)
        pane.add(right, weight=3)

        left.columnconfigure(0, weight=1)
        left.rowconfigure(1, weight=1)
        ttk.Label(left, text="Enemy AI Script", font=("Consolas", 11, "bold")).grid(row=0, column=0, sticky="w")
        self.editor = VisualScriptEditor(left, on_change=lambda: self.status.set("Enemy script changed"))
        self.editor.grid(row=1, column=0, sticky="nsew")
        btns = ttk.Frame(left)
        btns.grid(row=2, column=0, sticky="ew", pady=(6, 0))
        ttk.Button(btns, text="Apply Script", command=self.apply_enemy).pack(side=tk.LEFT)
        ttk.Button(btns, text="Reset Demo Script", command=self.reset_enemy).pack(side=tk.LEFT, padx=6)
        ttk.Button(btns, text="Send To Sandbox", command=self.send_to_sandbox).pack(side=tk.LEFT)

        right.columnconfigure(0, weight=1)
        right.rowconfigure(1, weight=1)
        top = ttk.Frame(right)
        top.grid(row=0, column=0, sticky="ew")
        ttk.Button(top, text="Start / Restart", command=self.start_game).pack(side=tk.LEFT)
        ttk.Button(top, text="Stop", command=self.stop_game).pack(side=tk.LEFT, padx=6)
        ttk.Label(top, textvariable=self.status).pack(side=tk.LEFT, padx=12)
        self.canvas = tk.Canvas(right, width=760, height=460, bg="#f4fbff", highlightthickness=1, highlightbackground="#c9d6e2")
        self.canvas.grid(row=1, column=0, sticky="nsew", pady=(6, 0))
        ttk.Label(right, textvariable=self.score_text, font=("Consolas", 10, "bold")).grid(row=2, column=0, sticky="w", pady=(6, 0))
        self.log = ScrolledText(right, height=6, font=("Consolas", 9), state="disabled")
        self.log.grid(row=3, column=0, sticky="nsew", pady=(6, 0))

    def queue_log(self, text: str) -> None:
        self.after(0, self.append_log, text)

    def append_log(self, text: str) -> None:
        self.log.configure(state="normal")
        self.log.insert(tk.END, text + "\n")
        self.log.see(tk.END)
        self.log.configure(state="disabled")

    def game_project(self) -> dict:
        return {
            "name": "Coin Dash Demo",
            "settings": {"width": 760, "height": 460, "fps": 60},
            "variables": {"score": self.score, "lives": self.lives},
            "sprites": [
                sprite("Player", -220, 0, 0, "#2563eb", 30, "circle", []),
                sprite("Enemy", 150, 0, 180, "#dc2626", 32, "square", self.enemy_script),
                sprite("Coin", 0, 0, 0, "#f59e0b", 22, "circle", []),
            ],
        }

    def compile_enemy(self):
        project = {
            "name": "Enemy AI",
            "settings": {"width": 760, "height": 460, "fps": 60},
            "variables": {},
            "sprites": [sprite("Enemy", 0, 0, 0, "#dc2626", 32, "square", self.enemy_script)],
        }
        source, mapping = compile_project(project)
        namespace = {"math": math, "random": random, "time": time}
        exec(source, namespace)
        return namespace[mapping["Enemy"]]

    def start_game(self) -> None:
        if not self.runtime:
            return
        try:
            enemy_fn = self.compile_enemy()
        except Exception as exc:  # noqa: BLE001
            messagebox.showerror("Script error", str(exc))
            return
        self.score = 0
        self.lives = 3
        project = self.game_project()
        self.runtime.load_project(project)
        self.runtime.random_position("Coin")
        self.runtime.start([("Enemy", enemy_fn)])
        self.running = True
        self.status.set("Game running")
        self.update_score_text()

    def stop_game(self) -> None:
        if self.runtime:
            self.runtime.stop()
        self.running = False
        self.status.set("Game stopped")

    def update_score_text(self):
        self.score_text.set(f"Score: {self.score} | Lives: {self.lives} | Goal: {self.target}")

    def loop(self) -> None:
        if self.runtime and self.running and self.runtime.running:
            if self.runtime.is_key_pressed("left"):
                self.runtime.change_x("Player", -self.speed)
            if self.runtime.is_key_pressed("right"):
                self.runtime.change_x("Player", self.speed)
            if self.runtime.is_key_pressed("up"):
                self.runtime.change_y("Player", self.speed)
            if self.runtime.is_key_pressed("down"):
                self.runtime.change_y("Player", -self.speed)
            self.runtime.bounce_edge("Player")
            if self.runtime.touching_sprite("Player", "Coin"):
                self.score += 1
                self.runtime.random_position("Coin")
                self.runtime.say("Player", f"Score {self.score}", 0.5)
            if self.runtime.touching_sprite("Player", "Enemy"):
                self.lives -= 1
                self.runtime.set_position("Player", -220, 0)
                self.runtime.say("Enemy", "Got you!", 0.5)
            if self.lives <= 0:
                self.runtime.stop()
                self.running = False
                self.status.set("Game over - restart")
            if self.score >= self.target:
                self.runtime.stop()
                self.running = False
                self.status.set("You win - restart")
            self.runtime.set_var("score", self.score)
            self.runtime.set_var("lives", self.lives)
            self.update_score_text()
        if self.runtime:
            self.runtime.render()
        self.after(30, self.loop)

    def apply_enemy(self):
        self.start_game()

    def reset_enemy(self):
        self.enemy_script[:] = default_enemy_script()
        self.editor.refresh()

    def send_to_sandbox(self):
        project = self.game_project()
        project["name"] = "Coin Dash Sandbox"
        self.state.set(project)
        self.status.set("Copied to sandbox")

    def handle_key_press(self, event):
        if self.runtime:
            self.runtime.handle_key_press(event.keysym, event.char)

    def handle_key_release(self, event):
        if self.runtime:
            self.runtime.handle_key_release(event.keysym, event.char)


class EditorModeFrame(ttk.Frame):
    def __init__(self, master, state: ProjectState):
        super().__init__(master)
        self.state = state
        self.status = tk.StringVar(value="Editor ready")
        self.project_name = tk.StringVar()
        self.width_var = tk.StringVar()
        self.height_var = tk.StringVar()
        self.fps_var = tk.StringVar()
        self._build_ui()
        self.state.subscribe(self.refresh_from_state)
        self.refresh_from_state()

    def _build_ui(self) -> None:
        self.columnconfigure(0, weight=1)
        self.rowconfigure(0, weight=1)
        pane = ttk.PanedWindow(self, orient=tk.HORIZONTAL)
        pane.grid(row=0, column=0, sticky="nsew")
        left = ttk.Frame(pane, padding=6)
        right = ttk.Frame(pane, padding=6)
        pane.add(left, weight=1)
        pane.add(right, weight=3)

        left.columnconfigure(0, weight=1)
        left.rowconfigure(1, weight=1)
        settings = ttk.LabelFrame(left, text="Project Settings", padding=6)
        settings.grid(row=0, column=0, sticky="ew")
        settings.columnconfigure(1, weight=1)
        self.setting_row(settings, 0, "Name", self.project_name)
        self.setting_row(settings, 1, "Width", self.width_var)
        self.setting_row(settings, 2, "Height", self.height_var)
        self.setting_row(settings, 3, "FPS", self.fps_var)
        ttk.Button(settings, text="Apply Settings", command=self.apply_settings).grid(row=4, column=0, columnspan=2, sticky="ew", pady=(6, 0))

        scripts = ttk.LabelFrame(left, text="Sprites / Scripts", padding=6)
        scripts.grid(row=1, column=0, sticky="nsew", pady=6)
        scripts.columnconfigure(0, weight=1)
        scripts.rowconfigure(0, weight=1)
        self.sprite_list = tk.Listbox(scripts, exportselection=False)
        self.sprite_list.grid(row=0, column=0, sticky="nsew")
        self.sprite_list.bind("<<ListboxSelect>>", lambda _e: self.on_sprite_selected())
        sb = ttk.Frame(scripts)
        sb.grid(row=1, column=0, sticky="ew", pady=(6, 0))
        ttk.Button(sb, text="Add", command=self.add_sprite).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(sb, text="Duplicate", command=self.dup_sprite).pack(side=tk.LEFT, padx=4)
        ttk.Button(sb, text="Remove", command=self.remove_sprite).pack(side=tk.LEFT, padx=4)
        io = ttk.Frame(scripts)
        io.grid(row=2, column=0, sticky="ew", pady=(6, 0))
        ttk.Button(io, text="Load JSON", command=self.load_json).pack(side=tk.LEFT, fill="x", expand=True)
        ttk.Button(io, text="Save JSON", command=self.save_json).pack(side=tk.LEFT, fill="x", expand=True, padx=(6, 0))

        right.columnconfigure(0, weight=1)
        right.rowconfigure(1, weight=1)
        right.rowconfigure(3, weight=1)
        ttk.Label(right, text="Visual Script Editor", font=("Consolas", 11, "bold")).grid(row=0, column=0, sticky="w")
        self.editor = VisualScriptEditor(right, on_change=self.refresh_preview)
        self.editor.grid(row=1, column=0, sticky="nsew")
        header = ttk.Frame(right)
        header.grid(row=2, column=0, sticky="ew", pady=(6, 0))
        ttk.Label(header, text="Generated Python Preview", font=("Consolas", 11, "bold")).pack(side=tk.LEFT)
        ttk.Button(header, text="Refresh", command=self.refresh_preview).pack(side=tk.RIGHT)
        self.preview = ScrolledText(right, height=20, font=("Consolas", 9))
        self.preview.grid(row=3, column=0, sticky="nsew", pady=(4, 0))
        footer = ttk.Frame(right)
        footer.grid(row=4, column=0, sticky="ew", pady=(6, 0))
        ttk.Button(footer, text="Validate", command=self.validate).pack(side=tk.LEFT)
        ttk.Button(footer, text="Export Python Script", command=self.export_python).pack(side=tk.LEFT, padx=6)
        ttk.Label(footer, textvariable=self.status).pack(side=tk.LEFT, padx=12)

    def setting_row(self, parent, row: int, label: str, var: tk.StringVar) -> None:
        ttk.Label(parent, text=label).grid(row=row, column=0, sticky="w", pady=2)
        ttk.Entry(parent, textvariable=var).grid(row=row, column=1, sticky="ew", pady=2)

    def project(self) -> dict:
        return self.state.project

    def sprites(self) -> list[dict]:
        return self.project().setdefault("sprites", [])

    def selected_index(self) -> int | None:
        cur = self.sprite_list.curselection()
        return int(cur[0]) if cur else None

    def selected_sprite(self) -> dict | None:
        idx = self.selected_index()
        if idx is None:
            return None
        return self.sprites()[idx] if 0 <= idx < len(self.sprites()) else None

    def refresh_from_state(self) -> None:
        p = self.project()
        s = p.setdefault("settings", {})
        self.project_name.set(str(p.get("name", "Visual Project")))
        self.width_var.set(str(s.get("width", 780)))
        self.height_var.set(str(s.get("height", 460)))
        self.fps_var.set(str(s.get("fps", 60)))
        prev = self.selected_index()
        self.sprite_list.delete(0, tk.END)
        for spr in self.sprites():
            self.sprite_list.insert(tk.END, spr["name"])
        if self.sprites():
            idx = 0 if prev is None else max(0, min(prev, len(self.sprites()) - 1))
            self.sprite_list.selection_set(idx)
            self.sprite_list.activate(idx)
        self.on_sprite_selected()
        self.refresh_preview()

    def on_sprite_selected(self) -> None:
        spr = self.selected_sprite()
        self.editor.set_blocks(spr.setdefault("script", []) if spr else [])

    def add_sprite(self):
        self.sprites().append(sprite(unique_name("Sprite", {s["name"] for s in self.sprites()}), 0, 0, 90, "#2563eb", 28, "circle", []))
        self.state.notify()

    def dup_sprite(self):
        spr = self.selected_sprite()
        if not spr:
            return
        cp = copy.deepcopy(spr)
        cp["name"] = unique_name(f"{spr['name']}_copy", {s["name"] for s in self.sprites()})
        self.sprites().append(cp)
        self.state.notify()

    def remove_sprite(self):
        idx = self.selected_index()
        if idx is None:
            return
        del self.sprites()[idx]
        if not self.sprites():
            self.sprites().append(sprite("Sprite1", 0, 0, 90, "#2563eb", 28, "circle", []))
        self.state.notify()

    def apply_settings(self):
        p = self.project()
        p["name"] = self.project_name.get().strip() or p.get("name", "Visual Project")
        s = p.setdefault("settings", {})
        s["width"] = int(max(320, min(1920, parse_number(self.width_var.get(), s.get("width", 780)))))
        s["height"] = int(max(240, min(1200, parse_number(self.height_var.get(), s.get("height", 460)))))
        s["fps"] = int(max(10, min(240, parse_number(self.fps_var.get(), s.get("fps", 60)))))
        self.state.notify()
        self.status.set("Settings applied")

    def validate(self):
        try:
            compile_project(normalize_project(copy.deepcopy(self.project())))
            self.status.set("Validation successful")
            messagebox.showinfo("Validation", "All scripts compile successfully.")
        except Exception as exc:  # noqa: BLE001
            self.status.set("Validation failed")
            messagebox.showerror("Validation", str(exc))

    def refresh_preview(self):
        try:
            text = generate_export_script(self.project())
            self.status.set("Preview updated")
        except Exception as exc:  # noqa: BLE001
            text = f"# Compile error\n# {exc}\n"
            self.status.set("Preview error")
        self.preview.delete("1.0", tk.END)
        self.preview.insert("1.0", text)

    def export_python(self):
        try:
            text = generate_export_script(self.project())
        except Exception as exc:  # noqa: BLE001
            messagebox.showerror("Export failed", str(exc))
            return
        path = filedialog.asksaveasfilename(
            title="Export python script",
            defaultextension=".py",
            initialfile=f"{sanitize_name(self.project().get('name', 'visual_project'))}.py",
            filetypes=[("Python", "*.py")],
        )
        if not path:
            return
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
        self.status.set(f"Exported: {Path(path).name}")

    def save_json(self):
        path = filedialog.asksaveasfilename(
            title="Save project",
            defaultextension=".json",
            initialfile=f"{sanitize_name(self.project().get('name', 'visual_project'))}.json",
            filetypes=[("JSON", "*.json")],
        )
        if not path:
            return
        with open(path, "w", encoding="utf-8") as f:
            json.dump(self.project(), f, indent=2)
        self.status.set(f"Saved: {Path(path).name}")

    def load_json(self):
        path = filedialog.askopenfilename(title="Load project", filetypes=[("JSON", "*.json")])
        if not path:
            return
        try:
            with open(path, "r", encoding="utf-8") as f:
                self.state.set(json.load(f))
            self.status.set(f"Loaded: {Path(path).name}")
        except Exception as exc:  # noqa: BLE001
            messagebox.showerror("Load failed", str(exc))


class ScratchPythonStudioApp(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title("Scratch Python Studio")
        self.geometry("1620x980")
        self.minsize(1220, 760)
        self.state = ProjectState(default_project())

        style = ttk.Style(self)
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass

        self.columnconfigure(0, weight=1)
        self.rowconfigure(0, weight=1)
        self.notebook = ttk.Notebook(self)
        self.notebook.grid(row=0, column=0, sticky="nsew")

        self.game_mode = GameModeFrame(self.notebook, self.state)
        self.sandbox_mode = SandboxModeFrame(self.notebook, self.state)
        self.editor_mode = EditorModeFrame(self.notebook, self.state)
        self.notebook.add(self.game_mode, text="Game Mode")
        self.notebook.add(self.sandbox_mode, text="Sandbox Mode")
        self.notebook.add(self.editor_mode, text="Editor Mode")
        self.notebook.select(0)

        self.bind_all("<KeyPress>", self.on_key_press)
        self.bind_all("<KeyRelease>", self.on_key_release)
        self.notebook.bind("<<NotebookTabChanged>>", lambda _e: self.on_tab_change())
        self.protocol("WM_DELETE_WINDOW", self.on_close)

    def on_tab_change(self):
        tab = self.notebook.tab(self.notebook.select(), "text")
        if tab == "Sandbox Mode":
            self.sandbox_mode.refresh_from_state()
        elif tab == "Editor Mode":
            self.editor_mode.refresh_from_state()

    def on_key_press(self, event):
        self.game_mode.handle_key_press(event)
        self.sandbox_mode.handle_key_press(event)

    def on_key_release(self, event):
        self.game_mode.handle_key_release(event)
        self.sandbox_mode.handle_key_release(event)

    def on_close(self):
        self.game_mode.stop_game()
        self.sandbox_mode.stop_project()
        self.destroy()


def main() -> None:
    app = ScratchPythonStudioApp()
    app.mainloop()


if __name__ == "__main__":
    main()
