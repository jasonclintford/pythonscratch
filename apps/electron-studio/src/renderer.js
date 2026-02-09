"use strict";

const electronAPI = window.studioAPI || {
  async openText() {
    throw new Error("Electron preload API not available.");
  },
  async saveText() {
    throw new Error("Electron preload API not available.");
  }
};

const BLOCK_TEMPLATES = [
  { opcode: "forever_begin", category: "Structure", label: "Forever", args: [] },
  { opcode: "repeat_begin", category: "Structure", label: "Repeat {times} times", args: [["times", "10"]] },
  { opcode: "if_key_begin", category: "Structure", label: "If key {key} pressed", args: [["key", "Right"]] },
  { opcode: "if_touching_edge_begin", category: "Structure", label: "If touching edge", args: [] },
  { opcode: "if_touching_sprite_begin", category: "Structure", label: "If touching sprite {target}", args: [["target", "Sprite2"]] },
  {
    opcode: "if_var_compare_begin",
    category: "Structure",
    label: "If var {name} {operator} {value}",
    args: [
      ["name", "score"],
      ["operator", ">="],
      ["value", "10"]
    ]
  },
  { opcode: "else_block", category: "Structure", label: "Else", args: [] },
  { opcode: "end_block", category: "Structure", label: "End Block", args: [] },
  { opcode: "move_steps", category: "Motion", label: "Move {steps} steps", args: [["steps", "10"]] },
  { opcode: "turn_right", category: "Motion", label: "Turn right {degrees}", args: [["degrees", "15"]] },
  { opcode: "turn_left", category: "Motion", label: "Turn left {degrees}", args: [["degrees", "15"]] },
  { opcode: "set_heading", category: "Motion", label: "Set heading {degrees}", args: [["degrees", "90"]] },
  { opcode: "go_to", category: "Motion", label: "Go to x:{x} y:{y}", args: [["x", "0"], ["y", "0"]] },
  { opcode: "change_x", category: "Motion", label: "Change x by {delta}", args: [["delta", "10"]] },
  { opcode: "change_y", category: "Motion", label: "Change y by {delta}", args: [["delta", "10"]] },
  { opcode: "bounce_edge", category: "Motion", label: "Bounce on edge", args: [] },
  { opcode: "random_position", category: "Motion", label: "Random position", args: [] },
  { opcode: "point_to_sprite", category: "Motion", label: "Point toward {target}", args: [["target", "Sprite2"]] },
  { opcode: "say", category: "Looks", label: "Say '{text}' for {seconds}s", args: [["text", "Hello"], ["seconds", "1.0"]] },
  { opcode: "set_color", category: "Looks", label: "Set color {color}", args: [["color", "#ef4444"]] },
  { opcode: "set_size", category: "Looks", label: "Set size {size}", args: [["size", "28"]] },
  { opcode: "set_shape", category: "Looks", label: "Set shape {shape}", args: [["shape", "circle"]] },
  { opcode: "set_var", category: "Variables", label: "Set var {name} = {value}", args: [["name", "score"], ["value", "0"]] },
  { opcode: "change_var", category: "Variables", label: "Change var {name} by {delta}", args: [["name", "score"], ["delta", "1"]] },
  { opcode: "wait", category: "Timing", label: "Wait {seconds} sec", args: [["seconds", "0.02"]] },
  { opcode: "print_text", category: "Timing", label: "Log '{text}'", args: [["text", "tick"]] }
];

const TEMPLATE_BY_OPCODE = Object.fromEntries(BLOCK_TEMPLATES.map((block) => [block.opcode, block]));
const VALID_SHAPES = ["circle", "square", "triangle"];
const BEGIN_KIND = {
  forever_begin: "forever",
  repeat_begin: "loop",
  if_key_begin: "if",
  if_touching_edge_begin: "if",
  if_touching_sprite_begin: "if",
  if_var_compare_begin: "if"
};
const ARG_OPTIONS = {
  key: ["Right", "Left", "Up", "Down", "space", "a", "d", "w", "s"],
  operator: ["==", "!=", ">", "<", ">=", "<="],
  shape: ["circle", "square", "triangle"]
};
const VAR_PATTERN = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function makeBlock(opcode) {
  const template = TEMPLATE_BY_OPCODE[opcode];
  return {
    opcode,
    args: Object.fromEntries((template?.args || []).map(([name, value]) => [name, value]))
  };
}

function blockLabel(block) {
  const template = TEMPLATE_BY_OPCODE[block.opcode];
  if (!template) {
    return String(block.opcode || "unknown");
  }
  let text = template.label;
  for (const [name, value] of template.args) {
    const v = String(block.args?.[name] ?? value);
    text = text.replace(`{${name}}`, v);
  }
  return text;
}

function blockCategory(block) {
  return TEMPLATE_BY_OPCODE[block.opcode]?.category || "Structure";
}

function computeIndents(blocks) {
  let depth = 0;
  const out = [];
  for (const block of blocks) {
    if (block.opcode === "else_block" || block.opcode === "end_block") {
      depth = Math.max(0, depth - 1);
    }
    out.push(depth);
    if (BEGIN_KIND[block.opcode] || block.opcode === "else_block") {
      depth += 1;
    }
  }
  return out;
}

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : Number(fallback);
}

function toValue(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  const raw = String(value).trim();
  const lower = raw.toLowerCase();
  if (lower === "true") {
    return true;
  }
  if (lower === "false") {
    return false;
  }
  if (lower === "none" || lower === "null") {
    return null;
  }
  if (/^-?\d+$/.test(raw)) {
    return parseInt(raw, 10);
  }
  if (/^-?\d*\.?\d+(e[+-]?\d+)?$/i.test(raw)) {
    return Number(raw);
  }
  return raw;
}

function sanitizeIdentifier(input) {
  const cleaned = String(input || "").trim().replace(/[^A-Za-z0-9_]/g, "_");
  if (!cleaned) {
    return "sprite";
  }
  return /^\d/.test(cleaned) ? `_${cleaned}` : cleaned;
}

function uniqueName(base, existing) {
  if (!existing.has(base)) {
    return base;
  }
  let n = 2;
  while (existing.has(`${base}${n}`)) {
    n += 1;
  }
  return `${base}${n}`;
}

function sprite(name, x, y, heading, color, size, shape, script) {
  return {
    name,
    x: Number(x),
    y: Number(y),
    heading: Number(heading),
    color,
    size: Number(size),
    shape,
    script: JSON.parse(JSON.stringify(script || []))
  };
}

function defaultEnemyScript() {
  return [
    makeBlock("forever_begin"),
    { opcode: "move_steps", args: { steps: "5" } },
    makeBlock("if_touching_edge_begin"),
    makeBlock("bounce_edge"),
    makeBlock("end_block"),
    { opcode: "wait", args: { seconds: "0.02" } },
    makeBlock("end_block")
  ];
}

function keyboardScript() {
  return [
    makeBlock("forever_begin"),
    { opcode: "if_key_begin", args: { key: "Right" } },
    { opcode: "set_heading", args: { degrees: "0" } },
    { opcode: "move_steps", args: { steps: "6" } },
    makeBlock("end_block"),
    { opcode: "if_key_begin", args: { key: "Left" } },
    { opcode: "set_heading", args: { degrees: "180" } },
    { opcode: "move_steps", args: { steps: "6" } },
    makeBlock("end_block"),
    { opcode: "if_key_begin", args: { key: "Up" } },
    { opcode: "set_heading", args: { degrees: "90" } },
    { opcode: "move_steps", args: { steps: "6" } },
    makeBlock("end_block"),
    { opcode: "if_key_begin", args: { key: "Down" } },
    { opcode: "set_heading", args: { degrees: "270" } },
    { opcode: "move_steps", args: { steps: "6" } },
    makeBlock("end_block"),
    { opcode: "wait", args: { seconds: "0.02" } },
    makeBlock("end_block")
  ];
}

function chaserScript() {
  return [
    makeBlock("forever_begin"),
    { opcode: "point_to_sprite", args: { target: "Hero" } },
    { opcode: "move_steps", args: { steps: "3" } },
    makeBlock("if_touching_edge_begin"),
    makeBlock("bounce_edge"),
    makeBlock("end_block"),
    { opcode: "wait", args: { seconds: "0.03" } },
    makeBlock("end_block")
  ];
}

function defaultProject() {
  return {
    name: "Visual Python Sandbox",
    settings: { width: 840, height: 500, fps: 60 },
    variables: { score: 0, goal: 10 },
    sprites: [
      sprite("Hero", -150, 0, 0, "#2563eb", 30, "circle", keyboardScript()),
      sprite("Chaser", 120, 40, 180, "#dc2626", 30, "square", chaserScript()),
      sprite("Goal", 200, -100, 0, "#f59e0b", 24, "circle", [])
    ]
  };
}

function normalizeProject(project) {
  if (!project || typeof project !== "object") {
    throw new Error("Project must be a JSON object.");
  }
  const base = defaultProject();
  const out = {
    name: String(project.name ?? base.name),
    settings: {
      width: Math.max(320, Math.min(1920, Math.round(toNumber(project.settings?.width, base.settings.width)))),
      height: Math.max(240, Math.min(1200, Math.round(toNumber(project.settings?.height, base.settings.height)))),
      fps: Math.max(10, Math.min(240, Math.round(toNumber(project.settings?.fps, base.settings.fps))))
    },
    variables: {},
    sprites: []
  };

  if (project.variables && typeof project.variables === "object") {
    for (const [key, value] of Object.entries(project.variables)) {
      out.variables[String(key)] = toValue(value);
    }
  }

  const used = new Set();
  const sprites = Array.isArray(project.sprites) ? project.sprites : [];
  for (let i = 0; i < sprites.length; i += 1) {
    const item = sprites[i];
    if (!item || typeof item !== "object") {
      continue;
    }
    const name = uniqueName(String(item.name || `Sprite${i + 1}`), used);
    used.add(name);
    const shape = VALID_SHAPES.includes(String(item.shape || "").toLowerCase()) ? String(item.shape).toLowerCase() : "circle";

    const scriptBlocks = [];
    if (Array.isArray(item.script)) {
      for (const raw of item.script) {
        if (!raw || typeof raw !== "object") {
          continue;
        }
        const template = TEMPLATE_BY_OPCODE[String(raw.opcode || "")];
        if (!template) {
          continue;
        }
        const args = {};
        for (const [argName, argDefault] of template.args) {
          args[argName] = String(raw.args?.[argName] ?? argDefault);
        }
        scriptBlocks.push({ opcode: template.opcode, args });
      }
    }

    out.sprites.push(
      sprite(
        name,
        toNumber(item.x, 0),
        toNumber(item.y, 0),
        toNumber(item.heading, 90),
        String(item.color || "#2563eb"),
        Math.max(6, Math.min(220, toNumber(item.size, 28))),
        shape,
        scriptBlocks
      )
    );
  }

  if (out.sprites.length === 0) {
    out.sprites.push(sprite("Sprite1", 0, 0, 90, "#2563eb", 28, "circle", []));
  }
  return out;
}

function createProjectState(initialProject) {
  const listeners = new Set();
  const state = {
    project: normalizeProject(initialProject),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setProject(project) {
      state.project = normalizeProject(project);
      for (const listener of listeners) {
        listener(state.project);
      }
    },
    notify() {
      for (const listener of listeners) {
        listener(state.project);
      }
    }
  };
  return state;
}

function addLogLine(element, text, maxLines = 120) {
  const line = document.createElement("div");
  line.textContent = `[${new Date().toLocaleTimeString()}] ${text}`;
  element.appendChild(line);
  while (element.childElementCount > maxLines) {
    element.firstElementChild.remove();
  }
  element.scrollTop = element.scrollHeight;
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function parseScript(blocks) {
  const root = [];
  const stack = [{ arr: root, control: null }];

  const isIfOpcode = (opcode) =>
    opcode === "if_key_begin" ||
    opcode === "if_touching_edge_begin" ||
    opcode === "if_touching_sprite_begin" ||
    opcode === "if_var_compare_begin";

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const opcode = block.opcode;
    const args = block.args || {};
    const ctx = stack[stack.length - 1];

    if (BEGIN_KIND[opcode]) {
      const node = {
        type: "control",
        opcode,
        args: deepClone(args),
        then: [],
        else: []
      };
      ctx.arr.push(node);
      stack.push({ arr: node.then, control: node });
      continue;
    }

    if (opcode === "else_block") {
      if (stack.length === 1) {
        throw new Error(`Else without matching If at line ${i + 1}.`);
      }
      const top = stack[stack.length - 1];
      if (!top.control || !isIfOpcode(top.control.opcode)) {
        throw new Error(`Else without matching If at line ${i + 1}.`);
      }
      top.arr = top.control.else;
      continue;
    }

    if (opcode === "end_block") {
      if (stack.length === 1) {
        throw new Error(`Unexpected End Block at line ${i + 1}.`);
      }
      stack.pop();
      continue;
    }

    ctx.arr.push({ type: "action", opcode, args: deepClone(args) });
  }

  if (stack.length > 1) {
    throw new Error("Missing End Block(s).");
  }
  return root;
}

class VisualRuntime {
  constructor(canvas, logFn = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.logFn = logFn;
    this.running = false;
    this.programs = new Map();
    this.keyState = new Set();
    this.variables = {};
    this.sprites = {};
    this.width = Number(canvas.width);
    this.height = Number(canvas.height);
  }

  log(text) {
    if (typeof this.logFn === "function") {
      this.logFn(String(text));
    }
  }

  loadProject(project) {
    const normalized = normalizeProject(project);
    this.width = normalized.settings.width;
    this.height = normalized.settings.height;
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.variables = deepClone(normalized.variables);
    this.sprites = {};
    for (const spr of normalized.sprites) {
      this.sprites[spr.name] = {
        x: toNumber(spr.x, 0),
        y: toNumber(spr.y, 0),
        heading: toNumber(spr.heading, 90),
        color: String(spr.color || "#2563eb"),
        size: Math.max(6, Math.min(220, toNumber(spr.size, 28))),
        shape: VALID_SHAPES.includes(String(spr.shape)) ? String(spr.shape) : "circle",
        say: "",
        sayUntil: 0
      };
    }
  }

  start(programBySprite) {
    this.stop();
    this.running = true;
    this.programs = new Map(Object.entries(programBySprite || {}));
    for (const [spriteName, nodes] of this.programs.entries()) {
      if (!this.sprites[spriteName]) {
        continue;
      }
      this.runSpriteProgram(spriteName, nodes).catch((err) => {
        this.log(`[Script Error] ${spriteName}: ${err.message || err}`);
      });
    }
  }

  stop() {
    this.running = false;
  }

  async runSpriteProgram(spriteName, nodes) {
    await this.executeNodes(spriteName, nodes);
  }

  async executeNodes(spriteName, nodes) {
    for (const node of nodes) {
      if (!this.running) {
        return;
      }
      if (node.type === "action") {
        await this.executeAction(spriteName, node);
      } else if (node.type === "control") {
        await this.executeControl(spriteName, node);
      }
    }
  }

  async executeControl(spriteName, node) {
    const args = node.args || {};
    if (node.opcode === "forever_begin") {
      while (this.running) {
        await this.executeNodes(spriteName, node.then);
        await this.cooperate();
      }
      return;
    }

    if (node.opcode === "repeat_begin") {
      const count = Math.max(0, Math.floor(this.toNumber(args.times, 10)));
      for (let i = 0; i < count; i += 1) {
        if (!this.running) {
          return;
        }
        await this.executeNodes(spriteName, node.then);
      }
      return;
    }

    let condition = false;
    if (node.opcode === "if_key_begin") {
      condition = this.isKeyPressed(args.key || "Right");
    } else if (node.opcode === "if_touching_edge_begin") {
      condition = this.touchingEdge(spriteName);
    } else if (node.opcode === "if_touching_sprite_begin") {
      condition = this.touchingSprite(spriteName, args.target || "Sprite2");
    } else if (node.opcode === "if_var_compare_begin") {
      condition = this.compareVar(args.name || "score", args.operator || ">=", toValue(this.interpolate(args.value || "0")));
    }
    if (condition) {
      await this.executeNodes(spriteName, node.then);
    } else if (node.else.length > 0) {
      await this.executeNodes(spriteName, node.else);
    }
  }

  async executeAction(spriteName, node) {
    const args = node.args || {};
    switch (node.opcode) {
      case "move_steps":
        this.move(spriteName, args.steps ?? 10);
        break;
      case "turn_right":
        this.turn(spriteName, args.degrees ?? 15);
        break;
      case "turn_left":
        this.turn(spriteName, -this.toNumber(args.degrees ?? 15));
        break;
      case "set_heading":
        this.setHeading(spriteName, args.degrees ?? 90);
        break;
      case "go_to":
        this.goTo(spriteName, args.x ?? 0, args.y ?? 0);
        break;
      case "change_x":
        this.changeX(spriteName, args.delta ?? 10);
        break;
      case "change_y":
        this.changeY(spriteName, args.delta ?? 10);
        break;
      case "bounce_edge":
        this.bounceEdge(spriteName);
        break;
      case "random_position":
        this.randomPosition(spriteName);
        break;
      case "point_to_sprite":
        this.pointTo(spriteName, args.target || "Sprite2");
        break;
      case "say":
        this.say(spriteName, this.interpolate(args.text || "Hello"), args.seconds ?? 1.0);
        break;
      case "set_color":
        this.setColor(spriteName, args.color || "#ef4444");
        break;
      case "set_size":
        this.setSize(spriteName, args.size || 28);
        break;
      case "set_shape":
        this.setShape(spriteName, args.shape || "circle");
        break;
      case "set_var":
        this.setVar(args.name || "score", toValue(this.interpolate(args.value || "0")));
        break;
      case "change_var":
        this.changeVar(args.name || "score", args.delta || 1);
        break;
      case "wait":
        await this.wait(args.seconds || 0.02);
        break;
      case "print_text":
        this.log(this.interpolate(args.text || "tick"));
        break;
      default:
        this.log(`Unsupported block: ${node.opcode}`);
    }
  }

  toNumber(value, fallback = 0) {
    return toNumber(value, fallback);
  }

  interpolate(text) {
    return String(text ?? "").replace(VAR_PATTERN, (_m, name) => String(this.variables?.[name] ?? ""));
  }

  move(name, steps) {
    const s = this.sprites[name];
    if (!s) {
      return;
    }
    const n = this.toNumber(steps, 0);
    const rad = (s.heading * Math.PI) / 180;
    s.x += Math.cos(rad) * n;
    s.y += Math.sin(rad) * n;
  }

  turn(name, degrees) {
    const s = this.sprites[name];
    if (!s) {
      return;
    }
    s.heading = (s.heading + this.toNumber(degrees, 0)) % 360;
  }

  setHeading(name, degrees) {
    const s = this.sprites[name];
    if (!s) {
      return;
    }
    s.heading = this.toNumber(degrees, s.heading) % 360;
  }

  goTo(name, x, y) {
    const s = this.sprites[name];
    if (!s) {
      return;
    }
    s.x = this.toNumber(x, s.x);
    s.y = this.toNumber(y, s.y);
  }

  setPosition(name, x, y) {
    const s = this.sprites[name];
    if (!s) {
      return;
    }
    s.x = Number(x);
    s.y = Number(y);
  }

  changeX(name, delta) {
    const s = this.sprites[name];
    if (s) {
      s.x += this.toNumber(delta, 0);
    }
  }

  changeY(name, delta) {
    const s = this.sprites[name];
    if (s) {
      s.y += this.toNumber(delta, 0);
    }
  }

  setColor(name, color) {
    const s = this.sprites[name];
    if (s) {
      s.color = String(color);
    }
  }

  setSize(name, size) {
    const s = this.sprites[name];
    if (s) {
      s.size = Math.max(6, Math.min(220, this.toNumber(size, s.size)));
    }
  }

  setShape(name, shape) {
    const s = this.sprites[name];
    const v = String(shape || "").toLowerCase();
    if (s && VALID_SHAPES.includes(v)) {
      s.shape = v;
    }
  }

  randomPosition(name) {
    const s = this.sprites[name];
    if (!s) {
      return;
    }
    const halfX = this.width / 2 - s.size / 2;
    const halfY = this.height / 2 - s.size / 2;
    s.x = -halfX + Math.random() * halfX * 2;
    s.y = -halfY + Math.random() * halfY * 2;
  }

  pointTo(name, target) {
    const a = this.sprites[name];
    const b = this.sprites[target];
    if (!a || !b) {
      return;
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (dx === 0 && dy === 0) {
      return;
    }
    a.heading = (Math.atan2(dy, dx) * 180) / Math.PI;
  }

  say(name, text, seconds = 1) {
    const s = this.sprites[name];
    if (!s) {
      return;
    }
    s.say = String(text);
    s.sayUntil = performance.now() + Math.max(50, Math.min(30000, this.toNumber(seconds, 1) * 1000));
  }

  async wait(seconds) {
    const ms = Math.max(0, Math.min(60000, this.toNumber(seconds, 0) * 1000));
    if (ms <= 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async cooperate() {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  setVar(name, value) {
    this.variables[String(name)] = value;
  }

  changeVar(name, delta) {
    const key = String(name);
    this.variables[key] = this.toNumber(this.variables[key], 0) + this.toNumber(delta, 0);
  }

  compareVar(name, operator, value) {
    const left = this.variables[String(name)];
    if (operator === "==" || operator === "!=") {
      return operator === "==" ? left == value : left != value; // eslint-disable-line eqeqeq
    }
    const a = this.toNumber(left, 0);
    const b = this.toNumber(value, 0);
    if (operator === ">") {
      return a > b;
    }
    if (operator === "<") {
      return a < b;
    }
    if (operator === ">=") {
      return a >= b;
    }
    if (operator === "<=") {
      return a <= b;
    }
    return false;
  }

  handleKeyPress(event) {
    this.keyState.add(String(event.key || "").toLowerCase());
    this.keyState.add(String(event.code || "").toLowerCase());
  }

  handleKeyRelease(event) {
    this.keyState.delete(String(event.key || "").toLowerCase());
    this.keyState.delete(String(event.code || "").toLowerCase());
  }

  isKeyPressed(key) {
    const wanted = String(key).toLowerCase();
    return this.keyState.has(wanted) || this.keyState.has(`arrow${wanted}`);
  }

  touchingEdge(name) {
    const s = this.sprites[name];
    if (!s) {
      return false;
    }
    const half = s.size / 2;
    return (
      s.x - half <= -this.width / 2 ||
      s.x + half >= this.width / 2 ||
      s.y - half <= -this.height / 2 ||
      s.y + half >= this.height / 2
    );
  }

  bounceEdge(name) {
    const s = this.sprites[name];
    if (!s) {
      return;
    }
    const half = s.size / 2;
    const maxX = this.width / 2;
    const maxY = this.height / 2;
    let bouncedX = false;
    let bouncedY = false;
    if (s.x + half > maxX) {
      s.x = maxX - half;
      bouncedX = true;
    }
    if (s.x - half < -maxX) {
      s.x = -maxX + half;
      bouncedX = true;
    }
    if (s.y + half > maxY) {
      s.y = maxY - half;
      bouncedY = true;
    }
    if (s.y - half < -maxY) {
      s.y = -maxY + half;
      bouncedY = true;
    }
    if (bouncedX) {
      s.heading = 180 - s.heading;
    }
    if (bouncedY) {
      s.heading = -s.heading;
    }
  }

  touchingSprite(name, target) {
    const a = this.sprites[name];
    const b = this.sprites[target];
    if (!a || !b) {
      return false;
    }
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    return dist <= (a.size + b.size) / 2;
  }

  variablesSnapshot() {
    return deepClone(this.variables);
  }

  spriteSnapshot(name) {
    return deepClone(this.sprites[name]);
  }

  render() {
    const ctx = this.ctx;
    const now = performance.now();
    ctx.clearRect(0, 0, this.width, this.height);

    const grad = ctx.createLinearGradient(0, 0, 0, this.height);
    grad.addColorStop(0, "#f3f8ff");
    grad.addColorStop(1, "#e8f2ff");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.strokeStyle = "#d8e7f8";
    ctx.lineWidth = 1;
    const centerX = this.width / 2;
    const centerY = this.height / 2;
    for (let x = 0; x <= this.width; x += 50) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.height);
      ctx.stroke();
    }
    for (let y = 0; y <= this.height; y += 50) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.width, y);
      ctx.stroke();
    }
    ctx.strokeStyle = "#b9cde6";
    ctx.beginPath();
    ctx.moveTo(centerX, 0);
    ctx.lineTo(centerX, this.height);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(this.width, centerY);
    ctx.stroke();

    for (const [name, spr] of Object.entries(this.sprites)) {
      const x = centerX + spr.x;
      const y = centerY - spr.y;
      const half = spr.size / 2;
      ctx.fillStyle = spr.color;
      ctx.strokeStyle = "#1e2a3c";
      ctx.lineWidth = 1.5;

      if (spr.shape === "square") {
        ctx.beginPath();
        ctx.rect(x - half, y - half, half * 2, half * 2);
        ctx.fill();
        ctx.stroke();
      } else if (spr.shape === "triangle") {
        ctx.beginPath();
        const angle = (spr.heading * Math.PI) / 180;
        for (const off of [0, 140, 220]) {
          const rad = angle + (off * Math.PI) / 180;
          const px = x + Math.cos(rad) * half;
          const py = y - Math.sin(rad) * half;
          if (off === 0) {
            ctx.moveTo(px, py);
          } else {
            ctx.lineTo(px, py);
          }
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(x, y, half, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      const headingRad = (spr.heading * Math.PI) / 180;
      ctx.strokeStyle = "#102a43";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(headingRad) * (half + 10), y - Math.sin(headingRad) * (half + 10));
      ctx.stroke();

      ctx.fillStyle = "#1f2933";
      ctx.font = "12px Consolas";
      ctx.textAlign = "center";
      ctx.fillText(name, x, y + half + 14);

      if (spr.say && spr.sayUntil > now) {
        ctx.fillStyle = "#111827";
        ctx.fillText(spr.say, x, y - half - 12);
      }
    }

    ctx.fillStyle = "#334e68";
    ctx.font = "12px Consolas";
    ctx.textAlign = "left";
    const vars = Object.entries(this.variables);
    vars.forEach(([k, v], i) => {
      ctx.fillText(`${k} = ${v}`, 8, 18 + i * 15);
    });
  }
}

function q(value) {
  return JSON.stringify(String(value));
}

function compilePythonBegin(opcode, args) {
  if (opcode === "forever_begin") {
    return "while runtime.running:";
  }
  if (opcode === "repeat_begin") {
    return `for _ in range(max(0, int(runtime.to_number(${q(args.times ?? "10")})))):`;
  }
  if (opcode === "if_key_begin") {
    return `if runtime.is_key_pressed(${q(args.key ?? "Right")}):`;
  }
  if (opcode === "if_touching_edge_begin") {
    return "if runtime.touching_edge(sprite):";
  }
  if (opcode === "if_touching_sprite_begin") {
    return `if runtime.touching_sprite(sprite, ${q(args.target ?? "Sprite2")}):`;
  }
  if (opcode === "if_var_compare_begin") {
    return `if runtime.compare_var(${q(args.name ?? "score")}, ${q(args.operator ?? ">=")}, runtime.to_value(runtime.interpolate(${q(
      args.value ?? "0"
    )}))):`;
  }
  throw new Error(`Unsupported structure block: ${opcode}`);
}

function compilePythonAction(opcode, args) {
  if (opcode === "move_steps") {
    return `runtime.move(sprite, ${q(args.steps ?? "10")})`;
  }
  if (opcode === "turn_right") {
    return `runtime.turn(sprite, ${q(args.degrees ?? "15")})`;
  }
  if (opcode === "turn_left") {
    return `runtime.turn(sprite, -runtime.to_number(${q(args.degrees ?? "15")}))`;
  }
  if (opcode === "set_heading") {
    return `runtime.set_heading(sprite, ${q(args.degrees ?? "90")})`;
  }
  if (opcode === "go_to") {
    return `runtime.go_to(sprite, ${q(args.x ?? "0")}, ${q(args.y ?? "0")})`;
  }
  if (opcode === "change_x") {
    return `runtime.change_x(sprite, ${q(args.delta ?? "10")})`;
  }
  if (opcode === "change_y") {
    return `runtime.change_y(sprite, ${q(args.delta ?? "10")})`;
  }
  if (opcode === "bounce_edge") {
    return "runtime.bounce_edge(sprite)";
  }
  if (opcode === "random_position") {
    return "runtime.random_position(sprite)";
  }
  if (opcode === "point_to_sprite") {
    return `runtime.point_to(sprite, ${q(args.target ?? "Sprite2")})`;
  }
  if (opcode === "say") {
    return `runtime.say(sprite, runtime.interpolate(${q(args.text ?? "Hello")}), ${q(args.seconds ?? "1.0")})`;
  }
  if (opcode === "set_color") {
    return `runtime.set_color(sprite, ${q(args.color ?? "#ef4444")})`;
  }
  if (opcode === "set_size") {
    return `runtime.set_size(sprite, ${q(args.size ?? "28")})`;
  }
  if (opcode === "set_shape") {
    return `runtime.set_shape(sprite, ${q(args.shape ?? "circle")})`;
  }
  if (opcode === "wait") {
    return `runtime.wait(${q(args.seconds ?? "0.02")})`;
  }
  if (opcode === "print_text") {
    return `runtime.log(runtime.interpolate(${q(args.text ?? "tick")}))`;
  }
  if (opcode === "set_var") {
    return `runtime.set_var(${q(args.name ?? "score")}, runtime.to_value(runtime.interpolate(${q(args.value ?? "0")})))`;
  }
  if (opcode === "change_var") {
    return `runtime.change_var(${q(args.name ?? "score")}, ${q(args.delta ?? "1")})`;
  }
  return `runtime.log(${q(`Unsupported block: ${opcode}`)})`;
}

function compilePythonBlocks(blocks, indent = 1) {
  const lines = [];
  let level = indent;
  const stack = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const opcode = block.opcode;
    const args = block.args || {};
    if (opcode === "end_block") {
      if (stack.length === 0) {
        throw new Error(`Unexpected End Block at line ${i + 1}.`);
      }
      if (stack[stack.length - 1] === "forever") {
        lines.push(`${"    ".repeat(level)}runtime.cooperate()`);
      }
      stack.pop();
      level -= 1;
      continue;
    }
    if (opcode === "else_block") {
      if (stack.length === 0 || stack[stack.length - 1] !== "if") {
        throw new Error(`Else without matching If at line ${i + 1}.`);
      }
      level -= 1;
      lines.push(`${"    ".repeat(level)}else:`);
      level += 1;
      continue;
    }
    if (BEGIN_KIND[opcode]) {
      lines.push(`${"    ".repeat(level)}${compilePythonBegin(opcode, args)}`);
      stack.push(BEGIN_KIND[opcode]);
      level += 1;
      if (BEGIN_KIND[opcode] === "loop") {
        lines.push(`${"    ".repeat(level)}if not runtime.running:`);
        lines.push(`${"    ".repeat(level + 1)}break`);
      }
      continue;
    }
    lines.push(`${"    ".repeat(level)}${compilePythonAction(opcode, args)}`);
  }

  if (stack.length > 0) {
    throw new Error("Missing End Block(s).");
  }
  if (lines.length === 0) {
    lines.push(`${"    ".repeat(indent)}runtime.cooperate()`);
  }
  return lines;
}

function compilePythonFunctions(project) {
  const lines = [];
  const mapping = {};
  const used = new Set();

  for (const spr of project.sprites) {
    const name = String(spr.name);
    const base = sanitizeIdentifier(name);
    let fn = `script_${base}`;
    let suffix = 2;
    while (used.has(fn)) {
      fn = `script_${base}_${suffix}`;
      suffix += 1;
    }
    used.add(fn);
    mapping[name] = fn;
    lines.push(`def ${fn}(runtime, sprite):`);
    lines.push(...compilePythonBlocks(spr.script || [], 1));
    lines.push("");
  }

  return { source: `${lines.join("\n").trimEnd()}\n`, mapping };
}

const PYTHON_RUNTIME_SOURCE = `
class Runtime:
    def __init__(self, project):
        self.project = project
        self.width = int(project["settings"]["width"])
        self.height = int(project["settings"]["height"])
        self.fps = int(project["settings"].get("fps", 60))
        self.running = False
        self.key_state = set()
        self.variables = dict(project.get("variables", {}))
        self.sprites = {}
        self.threads = []
        self.lock = threading.RLock()

        self.root = tk.Tk()
        self.root.title(project.get("name", "Exported Visual Project"))
        self.canvas = tk.Canvas(self.root, width=self.width, height=self.height, bg="#f4fbff")
        self.canvas.pack(fill="both", expand=True)
        self.root.bind("<KeyPress>", self._on_key_press)
        self.root.bind("<KeyRelease>", self._on_key_release)
        self.root.protocol("WM_DELETE_WINDOW", self.stop_and_close)

        for spr in project.get("sprites", []):
            shape = str(spr.get("shape", "circle")).lower()
            if shape not in {"circle", "square", "triangle"}:
                shape = "circle"
            self.sprites[str(spr["name"])] = {
                "x": float(spr.get("x", 0)),
                "y": float(spr.get("y", 0)),
                "heading": float(spr.get("heading", 90)),
                "color": str(spr.get("color", "#2563eb")),
                "size": max(6.0, min(220.0, float(spr.get("size", 28)))),
                "shape": shape,
                "say": "",
                "say_until": 0.0,
            }

    def _on_key_press(self, event):
        self.key_state.add(str(event.keysym).lower())
        if event.char:
            self.key_state.add(str(event.char).lower())

    def _on_key_release(self, event):
        self.key_state.discard(str(event.keysym).lower())
        if event.char:
            self.key_state.discard(str(event.char).lower())

    def to_number(self, value, fallback=0.0):
        try:
            return float(value)
        except Exception:
            return float(fallback)

    def to_value(self, value):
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
        except Exception:
            pass
        try:
            return float(text)
        except Exception:
            return text

    def interpolate(self, text):
        return re.sub(r"\\$\\{([A-Za-z_][A-Za-z0-9_]*)\\}", lambda m: str(self.variables.get(m.group(1), "")), str(text))

    def move(self, name, steps):
        s = self.sprites.get(name)
        if not s:
            return
        rad = math.radians(s["heading"])
        n = self.to_number(steps, 0)
        s["x"] += math.cos(rad) * n
        s["y"] += math.sin(rad) * n

    def turn(self, name, degrees):
        s = self.sprites.get(name)
        if s:
            s["heading"] = (s["heading"] + self.to_number(degrees, 0)) % 360

    def set_heading(self, name, degrees):
        s = self.sprites.get(name)
        if s:
            s["heading"] = self.to_number(degrees, s["heading"]) % 360

    def go_to(self, name, x, y):
        s = self.sprites.get(name)
        if s:
            s["x"] = self.to_number(x, s["x"])
            s["y"] = self.to_number(y, s["y"])

    def change_x(self, name, delta):
        s = self.sprites.get(name)
        if s:
            s["x"] += self.to_number(delta, 0)

    def change_y(self, name, delta):
        s = self.sprites.get(name)
        if s:
            s["y"] += self.to_number(delta, 0)

    def set_color(self, name, color):
        s = self.sprites.get(name)
        if s:
            s["color"] = str(color)

    def set_size(self, name, size):
        s = self.sprites.get(name)
        if s:
            s["size"] = max(6.0, min(220.0, self.to_number(size, s["size"])))

    def set_shape(self, name, shape):
        s = self.sprites.get(name)
        shape = str(shape).lower()
        if s and shape in {"circle", "square", "triangle"}:
            s["shape"] = shape

    def random_position(self, name):
        s = self.sprites.get(name)
        if not s:
            return
        hx = self.width / 2 - s["size"] / 2
        hy = self.height / 2 - s["size"] / 2
        s["x"] = random.uniform(-hx, hx)
        s["y"] = random.uniform(-hy, hy)

    def point_to(self, name, target):
        a = self.sprites.get(name)
        b = self.sprites.get(target)
        if not a or not b:
            return
        dx = b["x"] - a["x"]
        dy = b["y"] - a["y"]
        if dx == 0 and dy == 0:
            return
        a["heading"] = math.degrees(math.atan2(dy, dx))

    def say(self, name, text, seconds=1.0):
        s = self.sprites.get(name)
        if s:
            s["say"] = str(text)
            s["say_until"] = time.time() + max(0.05, min(30.0, self.to_number(seconds, 1.0)))

    def wait(self, seconds):
        end = time.time() + max(0.0, min(60.0, self.to_number(seconds, 0)))
        while self.running and time.time() < end:
            time.sleep(0.01)

    def cooperate(self):
        time.sleep(0.01)

    def set_var(self, name, value):
        self.variables[str(name)] = value

    def change_var(self, name, delta):
        key = str(name)
        self.variables[key] = self.to_number(self.variables.get(key, 0), 0) + self.to_number(delta, 0)

    def compare_var(self, name, operator, value):
        left = self.variables.get(str(name), 0)
        if operator == "==":
            return left == value
        if operator == "!=":
            return left != value
        a = self.to_number(left, 0)
        b = self.to_number(value, 0)
        if operator == ">":
            return a > b
        if operator == "<":
            return a < b
        if operator == ">=":
            return a >= b
        if operator == "<=":
            return a <= b
        return False

    def is_key_pressed(self, key):
        k = str(key).lower()
        return k in self.key_state

    def touching_edge(self, name):
        s = self.sprites.get(name)
        if not s:
            return False
        half = s["size"] / 2
        return (
            s["x"] - half <= -self.width / 2 or
            s["x"] + half >= self.width / 2 or
            s["y"] - half <= -self.height / 2 or
            s["y"] + half >= self.height / 2
        )

    def bounce_edge(self, name):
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
            s["heading"] = 180 - s["heading"]
        if by:
            s["heading"] = -s["heading"]

    def touching_sprite(self, name, target):
        a = self.sprites.get(name)
        b = self.sprites.get(target)
        if not a or not b:
            return False
        return math.hypot(a["x"] - b["x"], a["y"] - b["y"]) <= (a["size"] + b["size"]) / 2

    def log(self, message):
        print(message)

    def _render(self):
        c = self.canvas
        c.delete("all")
        c.create_rectangle(0, 0, self.width, self.height, fill="#eef7ff", outline="")
        cx = self.width / 2
        cy = self.height / 2
        c.create_line(cx, 0, cx, self.height, fill="#c8d9ec")
        c.create_line(0, cy, self.width, cy, fill="#c8d9ec")
        now = time.time()
        for name, s in self.sprites.items():
            x = cx + s["x"]
            y = cy - s["y"]
            half = s["size"] / 2
            if s["shape"] == "square":
                c.create_rectangle(x-half, y-half, x+half, y+half, fill=s["color"], outline="#1e2a3c")
            elif s["shape"] == "triangle":
                angle = math.radians(s["heading"])
                points = []
                for off in (0, 140, 220):
                    rad = angle + math.radians(off)
                    points += [x + math.cos(rad) * half, y - math.sin(rad) * half]
                c.create_polygon(points, fill=s["color"], outline="#1e2a3c")
            else:
                c.create_oval(x-half, y-half, x+half, y+half, fill=s["color"], outline="#1e2a3c")
            rad = math.radians(s["heading"])
            c.create_line(x, y, x + math.cos(rad) * (half + 8), y - math.sin(rad) * (half + 8), fill="#102a43", width=2)
            c.create_text(x, y + half + 12, text=name, fill="#1f2933", font=("Consolas", 9))
            if s["say"] and s["say_until"] > now:
                c.create_text(x, y - half - 12, text=s["say"], fill="#111827", font=("Consolas", 9))

        if self.variables:
            txt = "\\n".join(f"{k} = {v}" for k, v in self.variables.items())
            c.create_text(8, 8, anchor="nw", text=txt, fill="#334e68", font=("Consolas", 9))

    def _run_sprite(self, name, fn):
        try:
            fn(self, name)
        except Exception as exc:
            self.log(f"[Script Error] {name}: {exc}")

    def run(self, scripts):
        self.running = True
        for name, fn in scripts.items():
            if name not in self.sprites:
                continue
            th = threading.Thread(target=self._run_sprite, args=(name, fn), daemon=True)
            self.threads.append(th)
            th.start()

        def loop():
            self._render()
            if self.running:
                self.root.after(int(1000 / max(10, self.fps)), loop)
        loop()
        self.root.mainloop()

    def stop_and_close(self):
        self.running = False
        self.root.destroy()
`;

function generatePythonScript(projectInput) {
  const project = normalizeProject(deepClone(projectInput));
  const { source, mapping } = compilePythonFunctions(project);
  const projectJson = JSON.stringify(project, null, 2);

  const lines = [
    "#!/usr/bin/env python3",
    '"""Generated by Scratch Python Studio (Electron)."""',
    "",
    "import json",
    "import math",
    "import random",
    "import re",
    "import threading",
    "import time",
    "import tkinter as tk",
    "",
    "PROJECT = json.loads(r'''",
    projectJson,
    "''')",
    "",
    PYTHON_RUNTIME_SOURCE.trim(),
    "",
    source.trimEnd(),
    "",
    "def main():",
    "    runtime = Runtime(PROJECT)",
    "    scripts = {"
  ];
  for (const [spriteName, fnName] of Object.entries(mapping)) {
    lines.push(`        ${JSON.stringify(spriteName)}: ${fnName},`);
  }
  lines.push(
    "    }",
    "    runtime.run(scripts)",
    "",
    "if __name__ == '__main__':",
    "    main()",
    ""
  );
  return lines.join("\n");
}

class BlockEditor {
  constructor(host, onChange) {
    this.host = host;
    this.onChange = onChange;
    this.blocks = [];
    this.selectedPaletteOpcode = BLOCK_TEMPLATES[0].opcode;
    this.selectedScriptIndex = null;
    this.renderShell();
  }

  renderShell() {
    this.host.innerHTML = "";
    this.root = document.createElement("div");
    this.root.className = "block-editor";

    this.palettePanel = document.createElement("section");
    this.palettePanel.className = "panel-mini";
    this.palettePanel.innerHTML = "<h3>Palette</h3>";
    this.paletteList = document.createElement("ul");
    this.paletteList.className = "palette-list";
    this.palettePanel.appendChild(this.paletteList);
    const addButton = document.createElement("button");
    addButton.textContent = "Add Block";
    addButton.addEventListener("click", () => this.addFromPalette());
    this.palettePanel.appendChild(addButton);

    this.scriptPanel = document.createElement("section");
    this.scriptPanel.className = "panel-mini";
    this.scriptPanel.innerHTML = "<h3>Script</h3>";
    this.scriptList = document.createElement("ul");
    this.scriptList.className = "script-list";
    this.scriptPanel.appendChild(this.scriptList);
    const actions = document.createElement("div");
    actions.className = "actions-row compact";
    actions.innerHTML = `
      <button data-action="up">Up</button>
      <button data-action="down">Down</button>
      <button data-action="dup">Duplicate</button>
      <button data-action="delete" class="danger">Delete</button>
      <button data-action="clear" class="muted">Clear</button>
    `;
    actions.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) {
        return;
      }
      const action = button.dataset.action;
      if (action === "up") this.moveUp();
      if (action === "down") this.moveDown();
      if (action === "dup") this.duplicate();
      if (action === "delete") this.delete();
      if (action === "clear") this.clear();
    });
    this.scriptPanel.appendChild(actions);

    this.argsPanel = document.createElement("section");
    this.argsPanel.className = "panel-mini";
    this.argsPanel.innerHTML = "<h3>Parameters</h3>";
    this.argsWrap = document.createElement("div");
    this.argsWrap.className = "param-grid";
    this.argsPanel.appendChild(this.argsWrap);

    this.root.append(this.palettePanel, this.scriptPanel, this.argsPanel);
    this.host.appendChild(this.root);

    this.renderPalette();
    this.renderScript();
    this.renderArgs();
  }

  setBlocks(blocks) {
    this.blocks = deepClone(blocks || []);
    if (this.blocks.length === 0) {
      this.selectedScriptIndex = null;
    } else if (this.selectedScriptIndex === null || this.selectedScriptIndex >= this.blocks.length) {
      this.selectedScriptIndex = 0;
    }
    this.renderScript();
    this.renderArgs();
  }

  emitChange() {
    if (typeof this.onChange === "function") {
      this.onChange(deepClone(this.blocks));
    }
  }

  renderPalette() {
    this.paletteList.innerHTML = "";
    const grouped = {};
    for (const template of BLOCK_TEMPLATES) {
      grouped[template.category] ||= [];
      grouped[template.category].push(template);
    }
    for (const [category, templates] of Object.entries(grouped)) {
      const header = document.createElement("li");
      header.className = "palette-item";
      header.textContent = `— ${category}`;
      header.style.opacity = "0.7";
      header.style.cursor = "default";
      this.paletteList.appendChild(header);

      for (const template of templates) {
        const li = document.createElement("li");
        li.className = `palette-item cat-${template.category}`;
        if (template.opcode === this.selectedPaletteOpcode) {
          li.classList.add("active");
        }
        li.textContent = template.label;
        li.addEventListener("click", () => {
          this.selectedPaletteOpcode = template.opcode;
          this.renderPalette();
        });
        this.paletteList.appendChild(li);
      }
    }
  }

  renderScript() {
    this.scriptList.innerHTML = "";
    const indents = computeIndents(this.blocks);
    this.blocks.forEach((block, index) => {
      const li = document.createElement("li");
      li.className = `script-item cat-${blockCategory(block)}`;
      if (index === this.selectedScriptIndex) {
        li.classList.add("active");
      }
      li.style.paddingLeft = `${10 + indents[index] * 16}px`;
      li.textContent = blockLabel(block);
      li.addEventListener("click", () => {
        this.selectedScriptIndex = index;
        this.renderScript();
        this.renderArgs();
      });
      this.scriptList.appendChild(li);
    });
  }

  renderArgs() {
    this.argsWrap.innerHTML = "";
    if (this.selectedScriptIndex === null || !this.blocks[this.selectedScriptIndex]) {
      const info = document.createElement("div");
      info.textContent = "Select a script block to edit parameters.";
      info.className = "hint";
      this.argsWrap.appendChild(info);
      return;
    }
    const block = this.blocks[this.selectedScriptIndex];
    const template = TEMPLATE_BY_OPCODE[block.opcode];
    if (!template || template.args.length === 0) {
      const info = document.createElement("div");
      info.textContent = "This block has no parameters.";
      info.className = "hint";
      this.argsWrap.appendChild(info);
      return;
    }
    for (const [argName, argDefault] of template.args) {
      const field = document.createElement("label");
      field.className = "param-field";
      const title = document.createElement("span");
      title.textContent = argName;
      field.appendChild(title);

      const options = ARG_OPTIONS[argName];
      const value = String(block.args?.[argName] ?? argDefault);
      let input;
      if (options) {
        input = document.createElement("select");
        options.forEach((option) => {
          const el = document.createElement("option");
          el.value = option;
          el.textContent = option;
          input.appendChild(el);
        });
        input.value = value;
        input.addEventListener("change", () => this.updateArg(argName, input.value));
      } else {
        input = document.createElement("input");
        input.value = value;
        input.addEventListener("input", () => this.updateArg(argName, input.value));
      }
      field.appendChild(input);
      this.argsWrap.appendChild(field);
    }
  }

  updateArg(name, value) {
    if (this.selectedScriptIndex === null || !this.blocks[this.selectedScriptIndex]) {
      return;
    }
    this.blocks[this.selectedScriptIndex].args ||= {};
    this.blocks[this.selectedScriptIndex].args[name] = value;
    this.renderScript();
    this.emitChange();
  }

  addFromPalette() {
    const block = makeBlock(this.selectedPaletteOpcode);
    if (this.selectedScriptIndex === null) {
      this.blocks.push(block);
      this.selectedScriptIndex = this.blocks.length - 1;
    } else {
      const insertAt = this.selectedScriptIndex + 1;
      this.blocks.splice(insertAt, 0, block);
      this.selectedScriptIndex = insertAt;
    }
    this.renderScript();
    this.renderArgs();
    this.emitChange();
  }

  moveUp() {
    if (this.selectedScriptIndex === null || this.selectedScriptIndex <= 0) {
      return;
    }
    const i = this.selectedScriptIndex;
    [this.blocks[i - 1], this.blocks[i]] = [this.blocks[i], this.blocks[i - 1]];
    this.selectedScriptIndex = i - 1;
    this.renderScript();
    this.emitChange();
  }

  moveDown() {
    if (this.selectedScriptIndex === null || this.selectedScriptIndex >= this.blocks.length - 1) {
      return;
    }
    const i = this.selectedScriptIndex;
    [this.blocks[i + 1], this.blocks[i]] = [this.blocks[i], this.blocks[i + 1]];
    this.selectedScriptIndex = i + 1;
    this.renderScript();
    this.emitChange();
  }

  duplicate() {
    if (this.selectedScriptIndex === null) {
      return;
    }
    const i = this.selectedScriptIndex;
    this.blocks.splice(i + 1, 0, deepClone(this.blocks[i]));
    this.selectedScriptIndex = i + 1;
    this.renderScript();
    this.renderArgs();
    this.emitChange();
  }

  delete() {
    if (this.selectedScriptIndex === null) {
      return;
    }
    const i = this.selectedScriptIndex;
    this.blocks.splice(i, 1);
    if (this.blocks.length === 0) {
      this.selectedScriptIndex = null;
    } else {
      this.selectedScriptIndex = Math.min(i, this.blocks.length - 1);
    }
    this.renderScript();
    this.renderArgs();
    this.emitChange();
  }

  clear() {
    this.blocks = [];
    this.selectedScriptIndex = null;
    this.renderScript();
    this.renderArgs();
    this.emitChange();
  }
}

function byId(id) {
  return document.getElementById(id);
}

const projectState = createProjectState(defaultProject());

const globalStatusEl = byId("global-status");
function setGlobalStatus(text) {
  globalStatusEl.textContent = text;
}

const modeButtons = [...document.querySelectorAll(".mode-btn")];
const modePanels = [...document.querySelectorAll(".mode-panel")];
let activeMode = "game";

function switchMode(mode) {
  activeMode = mode;
  modeButtons.forEach((btn) => btn.classList.toggle("active", btn.dataset.mode === mode));
  modePanels.forEach((panel) => panel.classList.toggle("active", panel.id === `mode-${mode}`));
  if (mode === "sandbox") {
    refreshSandboxUI();
  } else if (mode === "editor") {
    refreshEditorUI();
  }
  setGlobalStatus(`${mode.charAt(0).toUpperCase()}${mode.slice(1)} mode`);
}

modeButtons.forEach((btn) => {
  btn.addEventListener("click", () => switchMode(btn.dataset.mode));
});

const GAME_LEVELS = [
  { name: "Level 1 - Warmup", goal: 4, lives: 4, enemyCount: 1, speedScale: 0.9, coinSize: 24 },
  { name: "Level 2 - Patrol Duo", goal: 6, lives: 4, enemyCount: 2, speedScale: 1.0, coinSize: 22 },
  { name: "Level 3 - Pressure", goal: 8, lives: 3, enemyCount: 3, speedScale: 1.2, coinSize: 20 },
  { name: "Level 4 - Fast Chase", goal: 11, lives: 3, enemyCount: 4, speedScale: 1.4, coinSize: 18 },
  { name: "Level 5 - Swarm", goal: 14, lives: 3, enemyCount: 5, speedScale: 1.6, coinSize: 16 },
  { name: "Level 6 - Master Trial", goal: 18, lives: 2, enemyCount: 6, speedScale: 1.85, coinSize: 14 }
];

const game = {
  canvas: byId("game-canvas"),
  logEl: byId("game-log"),
  statusEl: byId("game-status"),
  levelEl: byId("game-level"),
  scoreEl: byId("game-score"),
  scriptTargetEl: byId("game-script-target"),
  runtime: null,
  editor: null,
  playerScript: [],
  enemyTemplateScript: [],
  selectedScriptTarget: "player",
  currentLevelIndex: 0,
  totalCampaignCoins: 0,
  enemyNames: [],
  score: 0,
  lives: 4,
  goal: 4,
  running: false,
  transitioning: false,
  playerHitCooldownUntil: 0
};

function defaultPlayerControlScript() {
  return [
    makeBlock("forever_begin"),
    { opcode: "if_key_begin", args: { key: "Right" } },
    { opcode: "set_heading", args: { degrees: "0" } },
    { opcode: "move_steps", args: { steps: "6" } },
    makeBlock("end_block"),
    { opcode: "if_key_begin", args: { key: "Left" } },
    { opcode: "set_heading", args: { degrees: "180" } },
    { opcode: "move_steps", args: { steps: "6" } },
    makeBlock("end_block"),
    { opcode: "if_key_begin", args: { key: "Up" } },
    { opcode: "set_heading", args: { degrees: "90" } },
    { opcode: "move_steps", args: { steps: "6" } },
    makeBlock("end_block"),
    { opcode: "if_key_begin", args: { key: "Down" } },
    { opcode: "set_heading", args: { degrees: "270" } },
    { opcode: "move_steps", args: { steps: "6" } },
    makeBlock("end_block"),
    makeBlock("if_touching_edge_begin"),
    makeBlock("bounce_edge"),
    makeBlock("end_block"),
    { opcode: "wait", args: { seconds: "0.018" } },
    makeBlock("end_block")
  ];
}

function defaultEnemyTemplateScript() {
  return [
    makeBlock("forever_begin"),
    { opcode: "move_steps", args: { steps: "4" } },
    makeBlock("if_touching_edge_begin"),
    makeBlock("bounce_edge"),
    makeBlock("end_block"),
    { opcode: "turn_right", args: { degrees: "8" } },
    { opcode: "wait", args: { seconds: "0.02" } },
    makeBlock("end_block")
  ];
}

function levelConfig(levelIndex) {
  return GAME_LEVELS[Math.max(0, Math.min(levelIndex, GAME_LEVELS.length - 1))];
}

function scaleEnemyTemplate(script, speedScale) {
  const blocks = deepClone(script);
  for (const block of blocks) {
    if (block.opcode === "move_steps") {
      const current = toNumber(block.args?.steps, 4);
      block.args.steps = String(Math.max(1, Math.round(current * speedScale * 100) / 100));
    } else if (block.opcode === "wait") {
      const current = toNumber(block.args?.seconds, 0.02);
      block.args.seconds = String(Math.max(0.004, Math.round((current / speedScale) * 1000) / 1000));
    }
  }
  return blocks;
}

function enemySpawn(levelIndex, enemyIndex, enemyCount) {
  const angle = (Math.PI * 2 * enemyIndex) / Math.max(1, enemyCount);
  const radiusX = 180 + levelIndex * 34;
  const radiusY = 110 + levelIndex * 22;
  return {
    x: Math.round(Math.cos(angle) * radiusX),
    y: Math.round(Math.sin(angle) * radiusY),
    heading: Math.round(((angle + Math.PI) * 180) / Math.PI)
  };
}

function gameProject(levelIndex = game.currentLevelIndex) {
  const level = levelConfig(levelIndex);
  const enemies = [];
  for (let i = 0; i < level.enemyCount; i += 1) {
    const spawn = enemySpawn(levelIndex, i, level.enemyCount);
    const scale = level.speedScale * (1 + i * 0.07);
    enemies.push(
      sprite(
        `Enemy${i + 1}`,
        spawn.x,
        spawn.y,
        spawn.heading,
        i % 2 === 0 ? "#dc2626" : "#f97316",
        30 + Math.min(10, levelIndex),
        i % 3 === 0 ? "square" : "triangle",
        scaleEnemyTemplate(game.enemyTemplateScript, scale)
      )
    );
  }

  return normalizeProject({
    name: `Coin Dash - ${level.name}`,
    settings: { width: game.canvas.width, height: game.canvas.height, fps: 60 },
    variables: {
      level: levelIndex + 1,
      score: game.score,
      lives: game.lives,
      goal: game.goal,
      campaign_coins: game.totalCampaignCoins
    },
    sprites: [
      sprite("Player", -230, 0, 0, "#2563eb", 30, "circle", game.playerScript),
      ...enemies,
      sprite("Coin", 20, 0, 0, "#f59e0b", level.coinSize, "circle", [])
    ]
  });
}

function buildGamePrograms(project) {
  const programs = {};
  for (const spr of project.sprites) {
    if (!Array.isArray(spr.script) || spr.script.length === 0) {
      continue;
    }
    try {
      programs[spr.name] = parseScript(spr.script);
    } catch (error) {
      throw new Error(`${spr.name} script: ${error.message}`);
    }
  }
  return programs;
}

function syncGameEditorTarget() {
  const blocks = game.selectedScriptTarget === "player" ? game.playerScript : game.enemyTemplateScript;
  game.editor.setBlocks(blocks);
}

function setGameStatus(text) {
  game.statusEl.textContent = text;
}

function updateGameScore() {
  const level = levelConfig(game.currentLevelIndex);
  game.levelEl.textContent = `${level.name} (${game.currentLevelIndex + 1} / ${GAME_LEVELS.length})`;
  game.scoreEl.textContent = `Level: ${game.currentLevelIndex + 1} | Score: ${game.score}/${game.goal} | Lives: ${game.lives} | Campaign Coins: ${game.totalCampaignCoins}`;
}

function startLevel(levelIndex, resetCampaign = false) {
  const level = levelConfig(levelIndex);
  if (resetCampaign) {
    game.totalCampaignCoins = 0;
    game.logEl.innerHTML = "";
  }
  game.currentLevelIndex = levelIndex;
  game.goal = level.goal;
  game.score = 0;
  game.lives = level.lives;
  game.transitioning = false;
  game.playerHitCooldownUntil = 0;

  const project = gameProject(levelIndex);
  let programs;
  try {
    programs = buildGamePrograms(project);
  } catch (error) {
    alert(`Could not start level: ${error.message}`);
    return;
  }

  game.runtime.loadProject(project);
  game.runtime.randomPosition("Coin");
  game.runtime.start(programs);
  game.enemyNames = project.sprites.filter((spr) => spr.name.startsWith("Enemy")).map((spr) => spr.name);
  game.running = true;
  setGameStatus(`${level.name} started`);
  updateGameScore();
  addLogLine(game.logEl, `${level.name} started. Enemies: ${level.enemyCount}. Goal: ${level.goal}.`);
}

function startGame() {
  startLevel(0, true);
}

function restartCurrentLevel() {
  startLevel(game.currentLevelIndex, false);
}

function stopGame() {
  game.runtime.stop();
  game.running = false;
  game.transitioning = false;
  setGameStatus("Game stopped");
  addLogLine(game.logEl, "Game stopped.");
}

function applyEnemyScript() {
  try {
    parseScript(game.playerScript);
    parseScript(game.enemyTemplateScript);
  } catch (error) {
    alert(`Script error: ${error.message}`);
    return;
  }
  restartCurrentLevel();
}

function resetEnemyScript() {
  if (game.selectedScriptTarget === "player") {
    game.playerScript = defaultPlayerControlScript();
    setGameStatus("Player script reset");
  } else {
    game.enemyTemplateScript = defaultEnemyTemplateScript();
    setGameStatus("Enemy template script reset");
  }
  syncGameEditorTarget();
}

function sendGameToSandbox() {
  const project = gameProject(game.currentLevelIndex);
  project.name = `Coin Dash Sandbox - Level ${game.currentLevelIndex + 1}`;
  projectState.setProject(project);
  setGameStatus("Current game level copied to sandbox");
  switchMode("sandbox");
}

const sandbox = {
  canvas: byId("sandbox-canvas"),
  logEl: byId("sandbox-log"),
  statusEl: byId("sandbox-status"),
  varsEl: byId("sandbox-vars"),
  spriteListEl: byId("sandbox-sprite-list"),
  varListEl: byId("sandbox-var-list"),
  runtime: null,
  editor: null,
  selectedSpriteIndex: 0
};

function sandboxProject() {
  return projectState.project;
}

function setSandboxStatus(text) {
  sandbox.statusEl.textContent = text;
}

function currentSandboxSprite() {
  const sprites = sandboxProject().sprites;
  if (!sprites.length) {
    return null;
  }
  sandbox.selectedSpriteIndex = Math.max(0, Math.min(sandbox.selectedSpriteIndex, sprites.length - 1));
  return sprites[sandbox.selectedSpriteIndex];
}

function refreshSandboxSpriteFields() {
  const spr = currentSandboxSprite();
  if (!spr) {
    return;
  }
  byId("sandbox-sprite-name").value = spr.name;
  byId("sandbox-sprite-x").value = String(spr.x);
  byId("sandbox-sprite-y").value = String(spr.y);
  byId("sandbox-sprite-heading").value = String(spr.heading);
  byId("sandbox-sprite-size").value = String(spr.size);
  byId("sandbox-sprite-color").value = String(spr.color);
  byId("sandbox-sprite-shape").value = String(spr.shape);
  sandbox.editor.setBlocks(spr.script || []);
}

function refreshSandboxVariables() {
  const project = sandboxProject();
  sandbox.varListEl.innerHTML = "";
  Object.entries(project.variables || {}).forEach(([key, value]) => {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = `${key} = ${value}`;
    sandbox.varListEl.appendChild(option);
  });
}

function refreshSandboxUI() {
  const project = sandboxProject();
  sandbox.spriteListEl.innerHTML = "";
  project.sprites.forEach((spr, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = spr.name;
    sandbox.spriteListEl.appendChild(option);
  });
  if (project.sprites.length > 0) {
    sandbox.selectedSpriteIndex = Math.max(0, Math.min(sandbox.selectedSpriteIndex, project.sprites.length - 1));
    sandbox.spriteListEl.value = String(sandbox.selectedSpriteIndex);
  }
  refreshSandboxSpriteFields();
  refreshSandboxVariables();
  if (!sandbox.runtime.running) {
    sandbox.runtime.loadProject(project);
  }
}

function sandboxAddSprite() {
  const project = sandboxProject();
  const name = uniqueName("Sprite", new Set(project.sprites.map((s) => s.name)));
  project.sprites.push(sprite(name, 0, 0, 90, "#6366f1", 28, "circle", []));
  sandbox.selectedSpriteIndex = project.sprites.length - 1;
  projectState.notify();
}

function sandboxDuplicateSprite() {
  const project = sandboxProject();
  const spr = currentSandboxSprite();
  if (!spr) {
    return;
  }
  const clone = deepClone(spr);
  clone.name = uniqueName(`${spr.name}_copy`, new Set(project.sprites.map((s) => s.name)));
  project.sprites.push(clone);
  sandbox.selectedSpriteIndex = project.sprites.length - 1;
  projectState.notify();
}

function sandboxRemoveSprite() {
  const project = sandboxProject();
  if (project.sprites.length <= 1) {
    return;
  }
  project.sprites.splice(sandbox.selectedSpriteIndex, 1);
  sandbox.selectedSpriteIndex = Math.max(0, sandbox.selectedSpriteIndex - 1);
  projectState.notify();
}

function sandboxApplySpriteProps() {
  const project = sandboxProject();
  const spr = currentSandboxSprite();
  if (!spr) {
    return;
  }
  const name = byId("sandbox-sprite-name").value.trim() || spr.name;
  const names = new Set(project.sprites.filter((candidate) => candidate !== spr).map((candidate) => candidate.name));
  if (names.has(name)) {
    alert(`Sprite name '${name}' already exists.`);
    return;
  }
  spr.name = name;
  spr.x = toNumber(byId("sandbox-sprite-x").value, spr.x);
  spr.y = toNumber(byId("sandbox-sprite-y").value, spr.y);
  spr.heading = toNumber(byId("sandbox-sprite-heading").value, spr.heading);
  spr.size = Math.max(6, Math.min(220, toNumber(byId("sandbox-sprite-size").value, spr.size)));
  spr.color = byId("sandbox-sprite-color").value || spr.color;
  const shape = byId("sandbox-sprite-shape").value;
  spr.shape = VALID_SHAPES.includes(shape) ? shape : spr.shape;
  projectState.notify();
}

function sandboxSetVariable() {
  const project = sandboxProject();
  const name = byId("sandbox-var-name").value.trim();
  if (!name) {
    return;
  }
  project.variables[name] = toValue(byId("sandbox-var-value").value);
  projectState.notify();
}

function sandboxRemoveVariable() {
  const selected = sandbox.varListEl.value;
  if (!selected) {
    return;
  }
  delete sandboxProject().variables[selected];
  projectState.notify();
}

async function sandboxSaveJson() {
  const project = sandboxProject();
  const defaultPath = `${sanitizeIdentifier(project.name)}.json`;
  const result = await electronAPI.saveText({
    title: "Save Project JSON",
    defaultPath,
    filters: [{ name: "JSON", extensions: ["json"] }],
    text: JSON.stringify(project, null, 2)
  });
  if (result?.filePath) {
    setSandboxStatus(`Saved: ${result.filePath.split(/[\\/]/).pop()}`);
  }
}

async function sandboxLoadJson() {
  const result = await electronAPI.openText({
    title: "Load Project JSON",
    filters: [{ name: "JSON", extensions: ["json"] }]
  });
  if (!result?.text) {
    return;
  }
  try {
    const loaded = JSON.parse(result.text);
    projectState.setProject(loaded);
    setSandboxStatus(`Loaded: ${result.filePath.split(/[\\/]/).pop()}`);
  } catch (error) {
    alert(`Could not load JSON: ${error.message}`);
  }
}

function sandboxRun() {
  const project = normalizeProject(deepClone(sandboxProject()));
  const programMap = {};
  try {
    for (const spr of project.sprites) {
      programMap[spr.name] = parseScript(spr.script || []);
    }
  } catch (error) {
    alert(`Compile error: ${error.message}`);
    return;
  }
  sandbox.runtime.loadProject(project);
  sandbox.runtime.start(programMap);
  setSandboxStatus("Sandbox running");
  addLogLine(sandbox.logEl, "Sandbox started.");
}

function sandboxStop() {
  sandbox.runtime.stop();
  setSandboxStatus("Sandbox stopped");
  addLogLine(sandbox.logEl, "Sandbox stopped.");
}

function sandboxReset() {
  sandbox.runtime.stop();
  sandbox.runtime.loadProject(sandboxProject());
  setSandboxStatus("Sandbox reset");
  addLogLine(sandbox.logEl, "Sandbox reset.");
}

const editor = {
  projectNameEl: byId("editor-project-name"),
  widthEl: byId("editor-project-width"),
  heightEl: byId("editor-project-height"),
  fpsEl: byId("editor-project-fps"),
  spriteListEl: byId("editor-sprite-list"),
  previewEl: byId("editor-preview"),
  editor: null,
  selectedSpriteIndex: 0
};

function currentEditorSprite() {
  const sprites = projectState.project.sprites;
  if (!sprites.length) {
    return null;
  }
  editor.selectedSpriteIndex = Math.max(0, Math.min(editor.selectedSpriteIndex, sprites.length - 1));
  return sprites[editor.selectedSpriteIndex];
}

function refreshEditorUI() {
  const project = projectState.project;
  editor.projectNameEl.value = project.name;
  editor.widthEl.value = String(project.settings.width);
  editor.heightEl.value = String(project.settings.height);
  editor.fpsEl.value = String(project.settings.fps);

  editor.spriteListEl.innerHTML = "";
  project.sprites.forEach((spr, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = spr.name;
    editor.spriteListEl.appendChild(option);
  });
  if (project.sprites.length > 0) {
    editor.selectedSpriteIndex = Math.max(0, Math.min(editor.selectedSpriteIndex, project.sprites.length - 1));
    editor.spriteListEl.value = String(editor.selectedSpriteIndex);
  }
  const spr = currentEditorSprite();
  editor.editor.setBlocks(spr?.script || []);
  refreshEditorPreview();
}

function editorApplySettings() {
  const project = projectState.project;
  project.name = editor.projectNameEl.value.trim() || project.name;
  project.settings.width = Math.max(320, Math.min(1920, Math.round(toNumber(editor.widthEl.value, project.settings.width))));
  project.settings.height = Math.max(240, Math.min(1200, Math.round(toNumber(editor.heightEl.value, project.settings.height))));
  project.settings.fps = Math.max(10, Math.min(240, Math.round(toNumber(editor.fpsEl.value, project.settings.fps))));
  projectState.notify();
}

function editorAddSprite() {
  const project = projectState.project;
  const name = uniqueName("Sprite", new Set(project.sprites.map((s) => s.name)));
  project.sprites.push(sprite(name, 0, 0, 90, "#2563eb", 28, "circle", []));
  editor.selectedSpriteIndex = project.sprites.length - 1;
  projectState.notify();
}

function editorDuplicateSprite() {
  const project = projectState.project;
  const spr = currentEditorSprite();
  if (!spr) {
    return;
  }
  const clone = deepClone(spr);
  clone.name = uniqueName(`${spr.name}_copy`, new Set(project.sprites.map((s) => s.name)));
  project.sprites.push(clone);
  editor.selectedSpriteIndex = project.sprites.length - 1;
  projectState.notify();
}

function editorRemoveSprite() {
  const project = projectState.project;
  if (project.sprites.length <= 1) {
    return;
  }
  project.sprites.splice(editor.selectedSpriteIndex, 1);
  editor.selectedSpriteIndex = Math.max(0, editor.selectedSpriteIndex - 1);
  projectState.notify();
}

async function editorSaveJson() {
  const project = projectState.project;
  const result = await electronAPI.saveText({
    title: "Save Project JSON",
    defaultPath: `${sanitizeIdentifier(project.name)}.json`,
    filters: [{ name: "JSON", extensions: ["json"] }],
    text: JSON.stringify(project, null, 2)
  });
  if (result?.filePath) {
    setGlobalStatus(`Saved ${result.filePath.split(/[\\/]/).pop()}`);
  }
}

async function editorLoadJson() {
  const result = await electronAPI.openText({
    title: "Load Project JSON",
    filters: [{ name: "JSON", extensions: ["json"] }]
  });
  if (!result?.text) {
    return;
  }
  try {
    projectState.setProject(JSON.parse(result.text));
    setGlobalStatus(`Loaded ${result.filePath.split(/[\\/]/).pop()}`);
  } catch (error) {
    alert(`Could not parse JSON: ${error.message}`);
  }
}

function refreshEditorPreview() {
  try {
    editor.previewEl.textContent = generatePythonScript(projectState.project);
  } catch (error) {
    editor.previewEl.textContent = `# Compile error\n# ${error.message}\n`;
  }
}

function editorValidate() {
  try {
    normalizeProject(projectState.project).sprites.forEach((spr) => parseScript(spr.script || []));
    generatePythonScript(projectState.project);
    setGlobalStatus("Validation successful");
    alert("All scripts compile successfully.");
  } catch (error) {
    setGlobalStatus("Validation failed");
    alert(`Validation failed: ${error.message}`);
  }
}

async function editorExportPython() {
  let text;
  try {
    text = generatePythonScript(projectState.project);
  } catch (error) {
    alert(`Export failed: ${error.message}`);
    return;
  }
  const result = await electronAPI.saveText({
    title: "Export Python Script",
    defaultPath: `${sanitizeIdentifier(projectState.project.name)}.py`,
    filters: [{ name: "Python", extensions: ["py"] }],
    text
  });
  if (result?.filePath) {
    setGlobalStatus(`Exported ${result.filePath.split(/[\\/]/).pop()}`);
  }
}

function wireEvents() {
  byId("game-start").addEventListener("click", startGame);
  byId("game-stop").addEventListener("click", stopGame);
  byId("game-apply-script").addEventListener("click", applyEnemyScript);
  byId("game-reset-selected-script").addEventListener("click", resetEnemyScript);
  byId("game-restart-level").addEventListener("click", restartCurrentLevel);
  byId("game-restart-campaign").addEventListener("click", startGame);
  byId("game-send-sandbox").addEventListener("click", sendGameToSandbox);
  game.scriptTargetEl.addEventListener("change", () => {
    game.selectedScriptTarget = game.scriptTargetEl.value === "enemy" ? "enemy" : "player";
    syncGameEditorTarget();
    setGameStatus(
      game.selectedScriptTarget === "player"
        ? "Editing player script (this controls the player)"
        : "Editing enemy template script"
    );
  });

  sandbox.spriteListEl.addEventListener("change", () => {
    sandbox.selectedSpriteIndex = Number(sandbox.spriteListEl.value || 0);
    refreshSandboxSpriteFields();
  });
  byId("sandbox-add-sprite").addEventListener("click", sandboxAddSprite);
  byId("sandbox-dup-sprite").addEventListener("click", sandboxDuplicateSprite);
  byId("sandbox-remove-sprite").addEventListener("click", sandboxRemoveSprite);
  byId("sandbox-apply-sprite").addEventListener("click", sandboxApplySpriteProps);
  byId("sandbox-var-set").addEventListener("click", sandboxSetVariable);
  byId("sandbox-var-remove").addEventListener("click", sandboxRemoveVariable);
  byId("sandbox-save-json").addEventListener("click", sandboxSaveJson);
  byId("sandbox-load-json").addEventListener("click", sandboxLoadJson);
  byId("sandbox-run").addEventListener("click", sandboxRun);
  byId("sandbox-stop").addEventListener("click", sandboxStop);
  byId("sandbox-reset").addEventListener("click", sandboxReset);

  editor.spriteListEl.addEventListener("change", () => {
    editor.selectedSpriteIndex = Number(editor.spriteListEl.value || 0);
    const spr = currentEditorSprite();
    editor.editor.setBlocks(spr?.script || []);
    refreshEditorPreview();
  });
  byId("editor-apply-settings").addEventListener("click", editorApplySettings);
  byId("editor-add-sprite").addEventListener("click", editorAddSprite);
  byId("editor-dup-sprite").addEventListener("click", editorDuplicateSprite);
  byId("editor-remove-sprite").addEventListener("click", editorRemoveSprite);
  byId("editor-load-json").addEventListener("click", editorLoadJson);
  byId("editor-save-json").addEventListener("click", editorSaveJson);
  byId("editor-validate").addEventListener("click", editorValidate);
  byId("editor-refresh-preview").addEventListener("click", refreshEditorPreview);
  byId("editor-export-python").addEventListener("click", editorExportPython);

  window.addEventListener("keydown", (event) => {
    game.runtime.handleKeyPress(event);
    sandbox.runtime.handleKeyPress(event);
  });
  window.addEventListener("keyup", (event) => {
    game.runtime.handleKeyRelease(event);
    sandbox.runtime.handleKeyRelease(event);
  });
}

function initControllers() {
  game.runtime = new VisualRuntime(game.canvas, (message) => addLogLine(game.logEl, message));
  game.editor = new BlockEditor(byId("game-editor"), (blocks) => {
    if (game.selectedScriptTarget === "player") {
      game.playerScript = blocks;
      setGameStatus("Player script changed");
    } else {
      game.enemyTemplateScript = blocks;
      setGameStatus("Enemy template script changed");
    }
  });
  game.playerScript = defaultPlayerControlScript();
  game.enemyTemplateScript = defaultEnemyTemplateScript();
  game.selectedScriptTarget = "player";
  game.scriptTargetEl.value = "player";
  syncGameEditorTarget();

  sandbox.runtime = new VisualRuntime(sandbox.canvas, (message) => addLogLine(sandbox.logEl, message));
  sandbox.editor = new BlockEditor(byId("sandbox-editor"), (blocks) => {
    const spr = currentSandboxSprite();
    if (!spr) {
      return;
    }
    spr.script = blocks;
    setSandboxStatus("Script changed");
  });

  editor.editor = new BlockEditor(byId("editor-script"), (blocks) => {
    const spr = currentEditorSprite();
    if (!spr) {
      return;
    }
    spr.script = blocks;
    refreshEditorPreview();
  });
}

function scheduleNextLevel() {
  if (game.currentLevelIndex >= GAME_LEVELS.length - 1) {
    game.runtime.stop();
    game.running = false;
    game.transitioning = false;
    setGameStatus("Campaign complete");
    addLogLine(game.logEl, `All ${GAME_LEVELS.length} levels cleared. Final campaign coins: ${game.totalCampaignCoins}.`);
    return;
  }

  const nextLevel = game.currentLevelIndex + 1;
  game.runtime.stop();
  game.running = false;
  game.transitioning = true;
  setGameStatus(`Level cleared. Loading ${levelConfig(nextLevel).name}...`);
  addLogLine(game.logEl, `Level ${game.currentLevelIndex + 1} complete. Advancing difficulty.`);
  window.setTimeout(() => {
    if (game.transitioning) {
      startLevel(nextLevel, false);
    }
  }, 1250);
}

function tick() {
  if (game.running && game.runtime.running) {
    game.runtime.bounceEdge("Player");

    if (game.runtime.touchingSprite("Player", "Coin")) {
      game.score += 1;
      game.totalCampaignCoins += 1;
      game.runtime.randomPosition("Coin");
      game.runtime.say("Player", `Score ${game.score}`, 0.45);
      addLogLine(game.logEl, `Coin collected. Level score ${game.score}/${game.goal}.`, 24);
    }

    const now = performance.now();
    let touchedEnemy = null;
    for (const enemyName of game.enemyNames) {
      if (game.runtime.touchingSprite("Player", enemyName)) {
        touchedEnemy = enemyName;
        break;
      }
    }
    if (touchedEnemy && now >= game.playerHitCooldownUntil) {
      game.lives -= 1;
      game.playerHitCooldownUntil = now + 700;
      game.runtime.setPosition("Player", -230, 0);
      game.runtime.say(touchedEnemy, "Tag!", 0.4);
      addLogLine(game.logEl, `Hit by ${touchedEnemy}. Lives = ${game.lives}.`, 24);
    }

    if (game.lives <= 0) {
      game.runtime.stop();
      game.running = false;
      game.transitioning = false;
      setGameStatus("Game over - restart campaign or level");
      addLogLine(game.logEl, "Game over.");
    } else if (game.score >= game.goal && !game.transitioning) {
      scheduleNextLevel();
    }

    game.runtime.setVar("level", game.currentLevelIndex + 1);
    game.runtime.setVar("score", game.score);
    game.runtime.setVar("goal", game.goal);
    game.runtime.setVar("lives", game.lives);
    game.runtime.setVar("campaign_coins", game.totalCampaignCoins);
    updateGameScore();
  }

  game.runtime.render();
  sandbox.runtime.render();
  const varEntries = Object.entries(sandbox.runtime.variablesSnapshot());
  sandbox.varsEl.textContent = varEntries.length > 0 ? varEntries.map(([k, v]) => `${k}=${v}`).join(" | ") : "No variables yet";

  requestAnimationFrame(tick);
}

function init() {
  initControllers();
  wireEvents();
  projectState.subscribe(() => {
    if (activeMode === "sandbox") {
      refreshSandboxUI();
    }
    if (activeMode === "editor") {
      refreshEditorUI();
    }
  });
  refreshSandboxUI();
  refreshEditorUI();
  updateGameScore();
  startGame();
  tick();
}

init();
