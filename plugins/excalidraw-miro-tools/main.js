const { Plugin, Notice, Scope } = require("obsidian");
const { MarkdownLabelEditor, renderMarkdownLabel, richToMarkdown, resizeStep, colorSwatch, TEXT_COLORS } = require("./markdown");
const { DrawingToolbar } = require("./toolbar");

const LABEL = "miroLabel";
const LINE = "miroLine";
const isLine = element => element && ["line", "arrow"].includes(element.type);
const center = element => ({ x: element.x + element.width / 2, y: element.y + element.height / 2 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const labelData = element => element?.customData?.[LABEL];
const lineData = element => element?.customData?.[LINE];
const markdownData = element => element?.customData?.miroMarkdown;
// A label's saved place on its line: a relative position, plus an offset for a free label beside the line.
const labelAnchor = data => data && JSON.stringify([data.position, data.offset]);
const CLEAN_STYLE = { currentItemFontFamily: 2, currentItemFontSize: 22, currentItemRoughness: 0,
  currentItemStrokeColor: "#252525", currentItemStrokeWidth: 2, currentItemStrokeStyle: "solid",
  currentItemFillStyle: "solid", currentItemBackgroundColor: "#e6f5ec", currentItemOpacity: 100,
  currentItemRoundness: "sharp", objectsSnapModeEnabled: true };
const SNAP_ANGLE = 5 * Math.PI / 180;
const absolute = line => line.points.map(([x, y]) => ({ x: line.x + x, y: line.y + y }));

function relative(points) {
  const [origin] = points, xs = points.map(p => p.x - origin.x), ys = points.map(p => p.y - origin.y);
  return { x: origin.x, y: origin.y, points: xs.map((x, i) => [x, ys[i]]),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

// Straighten segments whose direction the gesture changed when they end within SNAP_ANGLE of horizontal or vertical.
// `before` is the line's absolute points at pointer-down (absent for a new line); `fixed` holds bound endpoint indices.
function snapAngles(points, before, fixed) {
  const next = points.map(p => ({ ...p })), same = before?.length === next.length;
  let changed = false;
  for (let i = 1; i < next.length; i++) {
    const dx = next[i].x - next[i - 1].x, dy = next[i].y - next[i - 1].y;
    if (!dx || !dy) continue;
    if (same && Math.abs(Math.atan2(dy, dx) - Math.atan2(before[i].y - before[i - 1].y, before[i].x - before[i - 1].x)) < 1e-9) continue;
    const slope = Math.atan2(Math.abs(dy), Math.abs(dx));
    if (slope >= SNAP_ANGLE && Math.PI / 2 - slope >= SNAP_ANGLE) continue;
    // Move the point the user dragged (the later one of a new segment); a bound endpoint stays on its shape.
    let index = same && distance(before[i], next[i]) < 1e-9 ? i - 1 : i;
    if (!same && fixed.has(index)) index = i - 1;
    if (fixed.has(index)) continue;
    const anchor = next[index === i ? i - 1 : i];
    if (slope < SNAP_ANGLE) next[index].y = anchor.y; else next[index].x = anchor.x;
    changed = true;
  }
  return changed ? next : null;
}

// Scale the chosen elements uniformly about their common center. Text inside a chosen container and
// Markdown label data scale with it; unselected arrows keep their bound ends on the scaled shapes.
function scaleElements(elements, ids, factor, lib) {
  const members = new Set(elements.filter(el => ids.has(el.id) && !el.isDeleted && !el.locked).map(el => el.id));
  if (!members.size) return null;
  for (const el of elements) if (!el.isDeleted && members.has(el.containerId)) members.add(el.id);
  const scaled = elements.filter(el => members.has(el.id));
  const [minX, minY, maxX, maxY] = lib.getCommonBounds(scaled);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const at = (x, y) => ({ x: cx + (x - cx) * factor, y: cy + (y - cy) * factor });
  const next = new Map(elements.map(el => [el.id, el]));
  for (const el of scaled) {
    const changes = { ...at(el.x, el.y), width: el.width * factor, height: el.height * factor };
    if (el.points) changes.points = el.points.map(([x, y]) => [x * factor, y * factor]);
    if (el.type === "text") changes.fontSize = el.fontSize * factor;
    const md = markdownData(el);
    if (md) changes.customData = { ...el.customData, miroMarkdown: { ...md,
      fontSize: (md.fontSize || 22) * factor, width: md.width * factor, height: md.height * factor } };
    next.set(el.id, lib.newElementWith(el, changes));
  }
  for (const el of scaled) if (el.type === "text" && el.containerId) {
    const text = next.get(el.id);
    next.set(el.id, lib.newElementWith(text, lib.refreshTextDimensions(text, next.get(el.containerId), next, text.originalText || text.text)));
  }
  for (const arrow of elements) {
    if (arrow.isDeleted || members.has(arrow.id) || !isLine(arrow)) continue;
    const ends = [[arrow.startBinding, 0], [arrow.endBinding, arrow.points.length - 1]].filter(([binding]) => members.has(binding?.elementId));
    if (!ends.length) continue;
    const points = absolute(arrow);
    for (const [, i] of ends) points[i] = at(points[i].x, points[i].y);
    next.set(arrow.id, lib.newElementWith(arrow, relative(points)));
  }
  return [...next.values()];
}

const SHAPES = ["rectangle", "ellipse", "diamond"];
const CONNECT_GAP = 100;
const DOT_GAP = 40; // screen pixels between a shape's side and its connection dot, clear of Excalidraw's handles
const DIRECTIONS = { right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1] };
const OPPOSITE = { right: "left", left: "right", down: "up", up: "down" };

// The nearest shape in `direction` that overlaps the source's side band, lies within two gaps,
// and is not connected to the source yet. Clicking a connection dot links to it instead of adding a shape.
function connectTarget(elements, source, direction, connected) {
  const [dx, dy] = DIRECTIONS[direction];
  let best = null, bestGap = 2 * CONNECT_GAP;
  for (const el of elements) {
    if (el.isDeleted || el.id === source.id || !SHAPES.includes(el.type) || labelData(el) || connected.has(el.id)) continue;
    const gap = dx > 0 ? el.x - source.x - source.width : dx < 0 ? source.x - el.x - el.width
      : dy > 0 ? el.y - source.y - source.height : source.y - el.y - el.height;
    const overlap = dx ? Math.min(el.y + el.height, source.y + source.height) - Math.max(el.y, source.y)
      : Math.min(el.x + el.width, source.x + source.width) - Math.max(el.x, source.x);
    if (gap >= 0 && gap <= bestGap && overlap > 0) { best = el; bestGap = gap; }
  }
  return best;
}

// Where a copy of `source` goes: one gap away in `direction`, centered, and moved sideways past anything already there.
function freeSlot(elements, source, direction) {
  const [dx, dy] = DIRECTIONS[direction];
  let x = source.x + dx * (source.width + CONNECT_GAP), y = source.y + dy * (source.height + CONNECT_GAP);
  const taken = (x, y) => elements.some(el => !el.isDeleted && el.id !== source.id && !isLine(el) &&
    x < el.x + el.width && x + source.width > el.x && y < el.y + el.height && y + source.height > el.y);
  for (let i = 0; i < 20 && taken(x, y); i++) {
    if (dx) y += source.height + CONNECT_GAP / 2; else x += source.width + CONNECT_GAP / 2;
  }
  return { x, y };
}

// Connector from the side of `from` facing `direction` to the facing side of `to`: two points, except an
// orthogonal Z path for an elbow arrow between unaligned shapes. (Extra points on a curved arrow overshoot
// at the corners and stay behind when a bound shape moves.)
function connectorPoints(from, to, direction, arrowType, pad = 10) {
  const side = (el, dir) => ({ x: el.x + el.width / 2 + DIRECTIONS[dir][0] * (el.width / 2 + pad),
    y: el.y + el.height / 2 + DIRECTIONS[dir][1] * (el.height / 2 + pad) });
  const a = side(from, direction), b = side(to, OPPOSITE[direction]), horizontal = DIRECTIONS[direction][0] !== 0;
  if (arrowType !== "elbow" || Math.abs(horizontal ? a.y - b.y : a.x - b.x) < 0.5) return [a, b];
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  return horizontal ? [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b] : [a, { x: a.x, y: my }, { x: b.x, y: my }, b];
}

// Palette order with `color` moved (or, for a custom color, added) to the front; the palette keeps its size.
function recentFirst(colors, color) {
  const same = ([, value]) => value.toLowerCase() === color.toLowerCase();
  return [colors.find(same) || [color, color], ...colors.filter(item => !same(item))].slice(0, colors.length);
}

// A light tint of a palette color, used for shape fills.
const tint = (hex, amount = 0.85) => "#" + [1, 3, 5].map(i =>
  Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - amount) + 255 * amount).toString(16).padStart(2, "0")).join("");

// Text and lines take the color, closed shapes take its tint as fill, and line labels recolor their text.
// Returns the new elements and the Markdown labels that must be re-rendered in the new color.
function recolorElements(elements, ids, color, lib) {
  const next = new Map(elements.map(el => [el.id, el])), rerender = [];
  for (const el of elements.filter(el => ids.has(el.id) && !el.isDeleted && !el.locked)) {
    if (labelData(el)) {
      if (markdownData(el)) {
        next.set(el.id, lib.newElementWith(el, { customData: { ...el.customData, miroMarkdown: { ...markdownData(el), color } } }));
        rerender.push(el.id);
      }
      const text = el.boundElements?.map(ref => next.get(ref.id)).find(item => item?.type === "text");
      if (text) next.set(text.id, lib.newElementWith(text, { strokeColor: color }));
    } else if (["rectangle", "ellipse", "diamond"].includes(el.type)) {
      next.set(el.id, lib.newElementWith(el, { backgroundColor: tint(color), fillStyle: "solid" }));
    } else if (["text", "line", "arrow", "freedraw"].includes(el.type)) {
      next.set(el.id, lib.newElementWith(el, { strokeColor: color }));
    }
  }
  return { elements: [...next.values()], rerender };
}

function makePath(points) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
  return { points, lengths, total: lengths.at(-1) || 0 };
}

function pointAt(path, position) {
  const length = Math.max(0, Math.min(1, position)) * path.total;
  for (let i = 1; i < path.points.length; i++) {
    if (path.lengths[i] < length) continue;
    const fraction = (length - path.lengths[i - 1]) / (path.lengths[i] - path.lengths[i - 1] || 1);
    const a = path.points[i - 1], b = path.points[i];
    return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
  }
  return path.points.at(-1) || { x: 0, y: 0 };
}

function project(path, point) {
  let best = { position: 0, distance: Infinity };
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1], b = path.points[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const fraction = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    const d = distance(point, { x: a.x + fraction * dx, y: a.y + fraction * dy });
    if (d < best.distance) best = {
      position: (path.lengths[i - 1] + fraction * (path.lengths[i] - path.lengths[i - 1])) / (path.total || 1),
      distance: d,
    };
  }
  return best;
}

function geometryKey(line) {
  return JSON.stringify([line.x, line.y, line.width, line.height, line.angle, line.points, line.roundness, line.elbowed]);
}

// A line's rendered curve does not depend on its position, so paths are cached by shape and moved to the line.
function shapeKey(line) {
  return JSON.stringify([line.width, line.height, line.angle, line.points, line.roundness, line.elbowed]);
}
const movePath = (path, dx, dy) => dx || dy ? { ...path, points: path.points.map(p => ({ x: p.x + dx, y: p.y + dy })) } : path;

async function renderPath(lib, line) {
  // Ask the installed renderer for its exact curve, then use the browser's SVG geometry API.
  const clean = { ...line, roughness: 0, strokeStyle: "solid", startArrowhead: null, endArrowhead: null,
    boundElements: [], startBinding: null, endBinding: null, link: null };
  const svg = await lib.exportToSvg({ elements: [clean], appState: { exportBackground: false }, files: {}, exportPadding: 0 });
  const paths = [...svg.querySelectorAll("g path")];
  const path = paths.sort((a, b) => b.getTotalLength() - a.getTotalLength())[0];
  if (!path) return makePath([{ x: line.x, y: line.y }, { x: line.x, y: line.y }]);
  let matrix = svg.createSVGMatrix();
  for (let node = path; node && node !== svg; node = node.parentElement) {
    const transform = node.transform?.baseVal?.consolidate();
    if (transform) matrix = transform.matrix.multiply(matrix);
  }
  const [minX, minY] = lib.getCommonBounds([clean]);
  const points = [];
  let previousStroke;
  // RoughJS exports absolute-M subpaths, with duplicate strokes per segment.
  // Split only at those boundaries; let SVG parse and measure every curve.
  for (const data of path.getAttribute("d").match(/M[^M]*/g) || []) {
    const stroke = path.cloneNode(false);
    stroke.setAttribute("d", data);
    const length = stroke.getTotalLength();
    const start = stroke.getPointAtLength(0), end = stroke.getPointAtLength(length);
    if (previousStroke && distance(start, previousStroke.start) < 0.01 && distance(end, previousStroke.end) < 0.01) {
      previousStroke = null;
      continue;
    }
    previousStroke = { start, end };
    const count = Math.max(2, Math.min(2048, Math.ceil(length / 3)));
    for (let i = 0; i <= count; i++) {
      const point = stroke.getPointAtLength(length * i / count).matrixTransform(matrix);
      points.push({ x: point.x + minX, y: point.y + minY });
    }
  }
  return makePath(points);
}

class LabelController {
  constructor(plugin, view) {
    this.plugin = plugin;
    this.view = view;
    this.api = view.excalidrawAPI;
    this.win = view.containerEl.ownerDocument.defaultView;
    this.lib = this.win.ExcalidrawLib;
    this.paths = new Map();
    this.previous = new Map();
    this.closed = false;
    this.frame = 0;
    this.running = false;
    this.again = false;
    this.tools = new DrawingToolbar(this);
    this.unsubscribe = this.api.onChange(() => { this.tools.update(); this.updateDots(); this.schedule(); });
    this.doubleClick = event => this.onDoubleClick(event);
    this.view.containerEl.addEventListener("dblclick", this.doubleClick, true);
    // Line geometry at pointer-down tells the release which segments this gesture changed.
    this.pointerDown = event => {
      if (event.target.tagName !== "CANVAS") return;
      this.downAt = { x: event.clientX, y: event.clientY };
      this.gesture = new Map(this.api.getSceneElements().filter(isLine).map(line => [line.id, absolute(line)]));
      // Hide the dots as soon as a gesture starts; Excalidraw reports the drag only from the first move.
      this.pressed = true; this.updateDots();
    };
    this.view.containerEl.addEventListener("pointerdown", this.pointerDown, true);
    this.pointerUp = () => { this.pressed = false; };
    this.win.addEventListener("pointerup", this.pointerUp, true);
    this.keyDown = event => this.onKeyDown(event);
    // A global Ctrl+Cmd+W hotkey would take the key before any listener; this scope is pushed while the view is active.
    this.scope = new Scope(plugin.app.scope);
    this.scope.register(["Mod", "Ctrl"], "w", event => { this.onKeyDown(event); return !event.defaultPrevented; });
    this.win.document.addEventListener("keydown", this.keyDown, true);
    this.schedule();
  }

  // Selection shortcuts on the canvas. Physical key codes keep them working under Hangul input.
  onKeyDown(event) {
    if (event.isComposing || this.plugin.app.workspace.activeLeaf?.view !== this.view) return;
    if (this.palette) {
      const digit = /^Digit([1-8])$/.exec(event.code)?.[1];
      if (!digit && event.key !== "Escape") return;
      event.preventDefault(); event.stopPropagation();
      const ids = this.palette.ids; this.closePalette();
      if (digit) void this.recolor(ids, this.palette.colors[digit - 1][1]);
      return;
    }
    const state = this.api.getAppState();
    if (state.viewModeEnabled || state.editingTextElement || this.editor && !this.editor.closed ||
      event.target.closest?.("input, textarea, [contenteditable]")) return;
    const ids = new Set(this.api.getSceneElements().filter(el => state.selectedElementIds[el.id] && !el.locked).map(el => el.id));
    if (!ids.size) return;
    const step = resizeStep(event);
    if (step) {
      event.preventDefault(); event.stopPropagation();
      const elements = scaleElements(this.api.getSceneElementsIncludingDeleted(), ids, step, this.lib);
      if (elements) this.api.updateScene({ elements, captureUpdate: this.lib.CaptureUpdateAction.IMMEDIATELY });
    } else if (event.ctrlKey && event.metaKey && !event.altKey && !event.shiftKey && event.code === "KeyW") {
      event.preventDefault(); event.stopPropagation();
      this.openPalette(ids);
    }
  }

  openPalette(ids) {
    const doc = this.view.containerEl.ownerDocument, state = this.api.getAppState(), zoom = state.zoom.value;
    const [minX, minY, maxX] = this.lib.getCommonBounds(this.api.getSceneElements().filter(el => ids.has(el.id)));
    const palette = doc.body.createDiv({ attr: { role: "group", "aria-label": "Element colors" } });
    palette.style.cssText = "position:fixed;z-index:1000;display:grid;gap:5px;grid-template-columns:repeat(4,28px);padding:8px;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:4px;box-shadow:var(--shadow-s);";
    const colors = this.plugin.colors();
    colors.forEach(([name, color], index) => colorSwatch(palette, name, color, index, () => {
      this.closePalette(); void this.recolor(ids, color);
    }));
    const x = ((minX + maxX) / 2 + state.scrollX) * zoom + state.offsetLeft, y = (minY + state.scrollY) * zoom + state.offsetTop;
    palette.style.left = `${Math.max(8, x - palette.offsetWidth / 2)}px`;
    palette.style.top = `${Math.max(state.offsetTop + 8, y - palette.offsetHeight - 8)}px`;
    const outside = event => { if (!palette.contains(event.target)) this.closePalette(); };
    doc.addEventListener("pointerdown", outside, true);
    this.palette = { ids, colors, remove: () => { palette.remove(); doc.removeEventListener("pointerdown", outside, true); } };
    this.updateDots();
  }

  closePalette() {
    this.palette?.remove(); this.palette = null;
    this.updateDots();
  }

  // The selected shape that connection dots belong to.
  connectSource() {
    const shape = this.selectedOwner();
    return shape && SHAPES.includes(shape.type) && !shape.locked && !shape.angle && !labelData(shape) ? shape : null;
  }

  // Miro-style blue dots beside the selected shape; clicking one adds a connected shape in that direction.
  updateDots() {
    if (this.closed) return;
    const state = this.api.getAppState();
    const idle = !this.pressed && state.activeTool?.type === "selection" && !state.viewModeEnabled && !state.editingTextElement &&
      state.cursorButton !== "down" && !state.isResizing && !state.isRotating && !this.palette && !(this.editor && !this.editor.closed);
    const source = idle && this.connectSource();
    if (!source) { if (this.dots) this.dots.style.display = "none"; return; }
    if (!this.dots) {
      this.dots = this.view.containerEl.createDiv();
      this.dots.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;z-index:4;";
      for (const direction of Object.keys(DIRECTIONS)) {
        const dot = this.dots.createEl("button", { attr: { "aria-label": "Add connected shape", title: "연결된 도형 추가", "data-direction": direction } });
        // No transition: the theme animates every button property, which made moved dots glide like afterimages.
        dot.style.cssText = "position:fixed;width:14px;height:14px;padding:0;border:2px solid #fff;border-radius:50%;background:#4262ff;box-shadow:0 0 0 1px rgba(0,0,0,.2);cursor:pointer;transform:translate(-50%,-50%);transition:none;";
        dot.addEventListener("pointerdown", event => { event.preventDefault(); event.stopPropagation(); });
        dot.addEventListener("click", event => {
          event.stopPropagation();
          this.quickConnect(direction).catch(error => { console.error(error); new Notice("Could not add a connected shape."); });
        });
      }
    }
    this.dots.style.display = "";
    // The leaf container is the containing block for fixed children, so measure its origin.
    const origin = this.dots.getBoundingClientRect();
    const zoom = state.zoom.value, left = state.offsetLeft, top = state.offsetTop;
    const cx = (source.x + source.width / 2 + state.scrollX) * zoom + left, cy = (source.y + source.height / 2 + state.scrollY) * zoom + top;
    for (const dot of this.dots.children) {
      const [dx, dy] = DIRECTIONS[dot.dataset.direction];
      const x = cx + dx * (source.width * zoom / 2 + DOT_GAP), y = cy + dy * (source.height * zoom / 2 + DOT_GAP);
      dot.style.left = `${x - origin.left}px`; dot.style.top = `${y - origin.top}px`;
      dot.style.display = x < left || x > left + state.width || y < top || y > top + state.height ? "none" : "";
    }
  }

  async quickConnect(direction) {
    const source = this.connectSource(), state = this.api.getAppState();
    if (!source || state.viewModeEnabled) return;
    const elements = this.api.getSceneElements();
    const connected = new Set(elements.filter(isLine).flatMap(el => el.startBinding?.elementId === source.id ? [el.endBinding?.elementId]
      : el.endBinding?.elementId === source.id ? [el.startBinding?.elementId] : []));
    const target = connectTarget(elements, source, direction, connected);
    const ea = this.automate();
    if (!ea) return;
    try {
      ea.copyViewElementsToEAforEditing(target ? [source, target] : [source]);
      let targetId = target?.id;
      if (!targetId) {
        // An empty copy of the shape: same size and style, no text, Markdown, or link.
        const slot = freeSlot(elements, source, direction);
        Object.assign(ea.style, { strokeColor: source.strokeColor, backgroundColor: source.backgroundColor, fillStyle: source.fillStyle,
          strokeWidth: source.strokeWidth, strokeStyle: source.strokeStyle, roughness: source.roughness, opacity: source.opacity });
        targetId = ea[{ rectangle: "addRect", ellipse: "addEllipse", diamond: "addDiamond" }[source.type]](slot.x, slot.y, source.width, source.height);
        Object.assign(ea.getElement(targetId), { roundness: source.roundness, frameId: source.frameId });
      }
      const type = state.currentItemArrowType, elbowed = type === "elbow";
      Object.assign(ea.style, { strokeColor: state.currentItemStrokeColor, strokeWidth: state.currentItemStrokeWidth,
        strokeStyle: state.currentItemStrokeStyle, roughness: state.currentItemRoughness, opacity: 100 });
      const points = connectorPoints(source, ea.getElement(targetId), direction, type).map(p => [p.x, p.y]);
      const fixed = { right: [1, 0.5], left: [0, 0.5], down: [0.5, 1], up: [0.5, 0] };
      const arrowId = ea.addArrow(points, { startObjectId: source.id, endObjectId: targetId, startArrowHead: null, endArrowHead: "arrow",
        elbowed, ...elbowed && { startFixedPoint: fixed[direction], endFixedPoint: fixed[OPPOSITE[direction]] } });
      Object.assign(ea.getElement(arrowId), { roundness: type === "round" ? { type: 2 } : null, frameId: source.frameId });
      await ea.addElementsToView(false, false, true);
      if (this.closed) return;
      // Select the new shape outside the undo history, so one Cmd+Z removes the whole addition.
      if (this.api.getSceneElements().some(el => el.id === targetId)) this.api.updateScene({
        appState: { selectedElementIds: { [targetId]: true }, selectedGroupIds: {} },
        captureUpdate: this.lib.CaptureUpdateAction.NEVER,
      });
    } finally { ea.destroy(); }
  }

  async recolor(ids, color) {
    this.plugin.useColor(color);
    const { elements, rerender } = recolorElements(this.api.getSceneElementsIncludingDeleted(), ids, color, this.lib);
    this.api.updateScene({ elements, captureUpdate: this.lib.CaptureUpdateAction.IMMEDIATELY });
    for (const id of rerender) {
      const box = this.element(id);
      if (box) await this.setMarkdown(id, markdownData(box).source).catch(error => {
        console.error(error); new Notice("Could not recolor Markdown label.");
      });
    }
  }

  onDoubleClick(event) {
    const state = this.api.getAppState(), target = this.markdownTarget();
    if (event.target.tagName !== "CANVAS" || !target || state.viewModeEnabled || state.editingTextElement) return;
    // A click followed quickly by a drag also fires dblclick; the pointer moved, so it was a drag.
    if (this.downAt && Math.hypot(event.clientX - this.downAt.x, event.clientY - this.downAt.y) > 6) return;
    const point = { x: (event.clientX - state.offsetLeft) / state.zoom.value - state.scrollX,
      y: (event.clientY - state.offsetTop) / state.zoom.value - state.scrollY };
    if (isLine(target)) {
      // Cmd/Ctrl+double-click stays Excalidraw's point editor.
      if (event.metaKey || event.ctrlKey) return;
      const label = this.labelAt(target, point, state.zoom.value);
      // An arrow's native text keeps Excalidraw's own editor.
      if (label?.type === "text") return;
      event.preventDefault(); event.stopPropagation();
      const open = label ? this.openMarkdown(label)
        : this.path(target).then(path => {
          // The new label is free and sits exactly where the user double-clicked.
          const position = project(path, point).position, onLine = pointAt(path, position);
          return this.openMarkdown(target, position, { x: point.x - onLine.x, y: point.y - onLine.y });
        });
      open.catch(error => { console.error(error); new Notice("Could not open label editor."); });
      return;
    }
    const middle = center(target), dx = point.x - middle.x, dy = point.y - middle.y;
    const angle = -(target.angle || 0), x = dx * Math.cos(angle) - dy * Math.sin(angle), y = dx * Math.sin(angle) + dy * Math.cos(angle);
    if (Math.abs(x) > target.width / 2 || Math.abs(y) > target.height / 2) return;
    event.preventDefault(); event.stopPropagation(); void this.openMarkdown(target);
  }

  // The line's label box or native arrow text under a scene point, with 8 screen pixels of slack.
  labelAt(line, point, zoom) {
    const pad = 8 / zoom;
    return this.api.getSceneElements().find(el => (labelData(el)?.lineId === line.id || el.type === "text" && el.containerId === line.id) &&
      point.x >= el.x - pad && point.x <= el.x + el.width + pad && point.y >= el.y - pad && point.y <= el.y + el.height + pad) || null;
  }

  dispose() {
    this.closed = true;
    this.editor?.close(false);
    this.tools.dispose();
    this.view.containerEl.removeEventListener("dblclick", this.doubleClick, true);
    this.view.containerEl.removeEventListener("pointerdown", this.pointerDown, true);
    this.win.removeEventListener("pointerup", this.pointerUp, true);
    this.win.document.removeEventListener("keydown", this.keyDown, true);
    this.closePalette();
    this.dots?.remove();
    this.unsubscribe();
    this.win.cancelAnimationFrame(this.frame);
    this.paths.clear();
  }

  schedule() {
    if (this.closed || this.api.isDestroyed) return;
    if (this.running) { this.again = true; return; }
    if (this.frame) return;
    this.frame = this.win.requestAnimationFrame(() => {
      this.frame = 0;
      this.running = true;
      this.sync().catch(error => {
        console.error("Excalidraw Miro Tools: label update failed", error);
      }).finally(() => {
        this.running = false;
        if (this.again) { this.again = false; this.schedule(); }
      });
    });
  }

  path(line) {
    const key = shapeKey(line);
    let entry = this.paths.get(line.id);
    if (entry?.key !== key) {
      entry = { key, x: line.x, y: line.y, result: this.render(line) };
      this.paths.set(line.id, entry);
    }
    const { x, y } = entry;
    return entry.result.then(path => movePath(path, line.x - x, line.y - y));
  }

  render(line) {
    return renderPath(this.lib, line);
  }

  element(id) {
    return this.api.getSceneElements().find(el => el.id === id);
  }

  // A fresh ExcalidrawAutomate bound to this drawing, or null when the Excalidraw plugin is unavailable.
  automate() {
    const prototype = this.plugin.app.plugins.plugins["obsidian-excalidraw-plugin"]?.ea;
    return prototype ? new prototype.constructor(prototype.plugin, this.view) : null;
  }

  // The one element the selection stands for: a Markdown image or bound text counts as its owner.
  selectedOwner() {
    const state = this.api.getAppState(), elements = this.api.getSceneElements();
    const ids = new Set(elements.filter(el => state.selectedElementIds[el.id]).map(el => el.customData?.miroMarkdownOwner?.ownerId || el.containerId || el.id));
    return ids.size === 1 ? elements.find(el => el.id === [...ids][0]) || null : null;
  }

  remember(elements) {
    this.previous = new Map(elements.filter(el => isLine(el) || labelData(el)).map(el => [el.id, {
      center: center(el), key: isLine(el) ? geometryKey(el) : null,
      anchor: labelAnchor(labelData(el)), isDeleted: el.isDeleted,
    }]));
  }

  async addLabel(lineId, text, position = 0.5) {
    const line = this.element(lineId);
    if (!isLine(line) || line.locked || this.api.getAppState().viewModeEnabled) return;
    const point = pointAt(await this.path(line), position);
    if (this.closed || !this.element(lineId)) return;
    const ea = this.automate();
    if (!ea) return;
    ea.setView(this.view);
    try {
      const state = this.api.getAppState();
      ea.style.fontFamily = state.currentItemFontFamily;
      ea.style.fontSize = state.currentItemFontSize;
      ea.style.strokeColor = state.currentItemStrokeColor;
      ea.style.backgroundColor = state.viewBackgroundColor;
      ea.style.fillStyle = "solid";
      ea.style.roughness = 0;
      const id = ea.addText(point.x, point.y, text, { box: "box", boxPadding: 6, boxStrokeColor: "transparent", textAlign: "center" });
      const elements = ea.getElements();
      const box = elements.find(el => el.id === id);
      const origin = center(box), dx = point.x - origin.x, dy = point.y - origin.y;
      for (const el of elements) { el.x += dx; el.y += dy; el.frameId = line.frameId; }
      box.customData = { [LABEL]: { version: 1, originId: id, lineId, position } };
      const current = this.api.getSceneElementsIncludingDeleted();
      const source = current.find(el => el.id === lineId);
      const parent = this.lib.newElementWith(source, { customData: { ...source.customData,
        [LINE]: { version: 1, originId: lineId, labels: [...(lineData(source)?.labels || []), id] } } });
      const next = current.map(el => el.id === lineId ? parent : el).concat(elements);
      this.lib.syncInvalidIndices(next);
      this.remember(next);
      this.api.updateScene({ elements: next, captureUpdate: this.lib.CaptureUpdateAction.IMMEDIATELY });
      this.api.selectElements([box]);
      return id;
    } finally { ea.destroy(); }
  }

  // `options.fontSize` replaces the saved size; `options.offset` makes a new line label free: placed beside
  // the line at that offset, without a background covering the line.
  async setMarkdown(targetId, source, position = 0.5, options = {}) {
    let target = this.element(targetId);
    if (!target || target.locked || this.api.getAppState().viewModeEnabled) return;
    const fontSize = options.fontSize || markdownData(target)?.fontSize || 22;
    const color = markdownData(target)?.color || "#252525";
    const rendered = await renderMarkdownLabel(this.plugin.app, this.view, source, fontSize, color);
    if (this.closed) return;
    target = this.element(targetId);
    if (!target || target.locked || this.api.getAppState().viewModeEnabled) return;
    const ea = this.automate();
    if (!ea) return;
    try {
      let box;
      if (isLine(target)) {
        const onLine = pointAt(await this.path(target), position), offset = options.offset;
        const point = offset ? { x: onLine.x + offset.x, y: onLine.y + offset.y } : onLine;
        ea.style.strokeColor = "transparent";
        ea.style.backgroundColor = offset ? "transparent" : this.api.getAppState().viewBackgroundColor;
        ea.style.fillStyle = "solid"; ea.style.roughness = 0;
        const id = ea.addRect(point.x - (rendered.width + 12) / 2, point.y - (rendered.height + 12) / 2,
          rendered.width + 12, rendered.height + 12);
        box = ea.getElement(id); box.frameId = target.frameId;
        box.customData = { [LABEL]: { version: 1, originId: id, lineId: target.id, position, ...offset && { offset } } };
        ea.copyViewElementsToEAforEditing([target]);
        ea.getElement(target.id).customData = { ...target.customData,
          [LINE]: { version: 1, originId: target.id, labels: [...(lineData(target)?.labels || []), id] } };
      } else {
        ea.copyViewElementsToEAforEditing([target]); box = ea.getElement(target.id);
        const oldText = target.boundElements?.map(ref => this.element(ref.id)).find(el => el?.type === "text");
        const oldImage = this.element(markdownData(target)?.imageId);
        for (const old of [oldText, oldImage].filter(Boolean)) {
          ea.copyViewElementsToEAforEditing([old]); ea.getElement(old.id).isDeleted = true;
        }
        box.boundElements = box.boundElements?.filter(ref => ref.type !== "text") || [];
        const middle = center(box), padding = labelData(box) ? 12 : 36;
        box.width = labelData(box) ? rendered.width + padding : Math.max(box.width, rendered.width + padding);
        box.height = labelData(box) ? rendered.height + padding : Math.max(box.height, rendered.height + padding);
        box.x = middle.x - box.width / 2; box.y = middle.y - box.height / 2;
      }
      const imageId = await ea.addImage(box.x + 6, box.y + 6, rendered.dataURL, false, false);
      const image = ea.getElement(imageId), group = markdownData(box)?.groupId || this.win.crypto.randomUUID();
      const middle = center(box);
      image.width = rendered.width; image.height = rendered.height;
      image.x = middle.x - image.width / 2; image.y = middle.y - image.height / 2;
      image.angle = box.angle; image.frameId = box.frameId;
      image.groupIds = box.groupIds = [...box.groupIds.filter(id => id !== group), group];
      image.customData = { miroMarkdownOwner: { ownerId: box.id } };
      box.customData = { ...box.customData, miroMarkdown: { version: 1, originId: box.id, source, imageId,
        width: rendered.width, height: rendered.height, fontSize, color, groupId: group } };
      if (this.closed) return;
      const latest = this.element(target.id);
      if (!latest || latest.versionNonce !== target.versionNonce || this.api.getAppState().viewModeEnabled) {
        new Notice("The target changed while saving. Please edit the label again."); return;
      }
      await ea.addElementsToView(false, true, true);
      this.api.selectElements(this.api.getSceneElements().filter(el => [box.id, imageId].includes(el.id)));
      return box.id;
    } finally { ea.destroy(); }
  }

  markdownTarget() {
    const target = this.selectedOwner();
    return target && !target.locked && (isLine(target) || SHAPES.includes(target.type)) ? target : null;
  }

  async addMarkdownShape() {
    const state = this.api.getAppState();
    if (state.viewModeEnabled || state.isLoading) return;
    this.editor?.close(true);
    const ea = this.automate();
    if (!ea) return;
    try {
      ea.style.strokeColor = "#252525"; ea.style.backgroundColor = "#e6f5ec";
      ea.style.fillStyle = "solid"; ea.style.roughness = 0; ea.style.strokeWidth = 2;
      const x = state.width / state.zoom.value / 2 - state.scrollX;
      const y = state.height / state.zoom.value / 2 - state.scrollY;
      const id = ea.addRect(x - 110, y - 48, 220, 96);
      await ea.addElementsToView(false, true, true);
      if (this.closed) return;
      const shape = this.element(id);
      this.api.setActiveTool({ type: "selection" }); this.api.selectElements([shape]);
      await this.openMarkdown(shape);
    } finally { ea.destroy(); }
  }

  async openSelectedMarkdown() {
    const target = this.markdownTarget();
    if (!target) return;
    if (!isLine(target)) { await this.openMarkdown(target); return; }
    const point = this.view.currentPosition, state = this.api.getAppState();
    const hit = point && project(await this.path(target), point);
    const position = hit && hit.distance * state.zoom.value < 40 ? hit.position : 0.5;
    await this.openMarkdown(target, position);
  }

  // Where the inline editor sits, and what it must cover so only the editable copy is visible.
  editorAnchor(targetId, point) {
    const elements = this.api.getSceneElements(), background = this.api.getAppState().viewBackgroundColor;
    const live = elements.find(el => el.id === targetId);
    if (!live || isLine(live)) return { ...point, background };
    const shown = elements.find(el => el.id === markdownData(live)?.imageId) ||
      live.boundElements?.map(ref => elements.find(el => el.id === ref.id)).find(el => el?.type === "text");
    const filled = !labelData(live) && live.fillStyle === "solid" && live.backgroundColor !== "transparent";
    return { ...center(live), width: live.width, background: filled ? live.backgroundColor : background,
      cover: shown && { width: shown.width, height: shown.height } };
  }

  // `offset` (line targets only) opens a free label at that distance from the line point.
  async openMarkdown(target, position = 0.5, offset) {
    this.editor?.close(false);
    const boundText = target.boundElements?.map(ref => this.element(ref.id)).find(el => el?.type === "text");
    // A line target always adds a new label, so an arrow's native text must not prefill it.
    const source = isLine(target) ? "" : markdownData(target)?.source || boundText?.originalText || boundText?.text || "";
    const onLine = isLine(target) && pointAt(await this.path(target), position);
    const point = !onLine ? center(target) : offset ? { x: onLine.x + offset.x, y: onLine.y + offset.y } : onLine;
    if (this.closed) return;
    this.editor = new MarkdownLabelEditor(this.plugin.app, this.view, source, () => this.editorAnchor(target.id, point), (text, fontSize) => {
      void this.setMarkdown(target.id, text, position, { fontSize, offset }).catch(error => {
        console.error(error); new Notice("Could not save Markdown label.");
      });
    }, { fontSize: markdownData(target)?.fontSize || 22, color: markdownData(target)?.color || "#252525" },
    { colors: () => this.plugin.colors(), use: color => this.plugin.useColor(color) });
    try { await this.editor.open(); this.updateDots(); }
    catch (error) { this.editor.close(false); console.error(error); new Notice("Could not open label editor."); }
  }

  async sync() {
    if (this.closed || this.api.isDestroyed) return;
    const original = this.api.getSceneElementsIncludingDeleted();
    const state = this.api.getAppState();
    if (state.isLoading || state.viewModeEnabled) return;
    if (!this.defaultsApplied) {
      this.defaultsApplied = true;
      this.api.updateScene({ appState: CLEAN_STYLE, captureUpdate: this.lib.CaptureUpdateAction.NEVER });
    }
    const map = new Map(original.map(el => [el.id, el]));
    let changed = false;
    const update = (element, changes) => {
      const next = this.lib.newElementWith(map.get(element.id), changes);
      map.set(element.id, next);
      changed = true;
      return next;
    };
    const metadata = (element, key, data) => {
      const customData = { ...map.get(element.id).customData };
      if (data) customData[key] = data; else delete customData[key];
      return update(element, { customData });
    };
    const gesture = this.gesture;
    const released = gesture && state.cursorButton === "up" && !state.newElement && !state.multiElement;
    if (released) {
      for (const line of original.filter(el => isLine(el) && !el.isDeleted && !el.locked && !el.angle && !el.elbowed)) {
        const fixed = new Set([line.startBinding ? 0 : -1, line.endBinding ? line.points.length - 1 : -1]);
        const points = snapAngles(absolute(line), gesture.get(line.id), fixed);
        if (points) update(line, relative(points));
      }
    }
    const clonedLines = new Map();
    for (const line of original.filter(el => isLine(el) && !el.isDeleted && lineData(el))) {
      const data = lineData(line);
      if (data.originId === line.id) continue;
      clonedLines.set(data.originId, line.id);
      const ids = [];
      for (const oldId of data.labels) {
        let box = original.find(el => !el.isDeleted && labelData(el)?.originId === oldId && el.id !== oldId);
        if (!box) {
          const oldBox = map.get(oldId);
          const oldText = oldBox?.boundElements?.map(ref => map.get(ref.id)).find(el => el?.type === "text");
          if (!oldBox || (!oldText && !markdownData(oldBox)) || oldBox.isDeleted) continue;
          const boxId = this.win.crypto.randomUUID(), textId = this.win.crypto.randomUUID();
          box = this.lib.newElementWith(oldBox, { id: boxId, groupIds: [], boundElements: oldText ? [{ id: textId, type: "text" }] : [], index: null });
          map.set(boxId, box);
          if (oldText) map.set(textId, this.lib.newElementWith(oldText, { id: textId, containerId: boxId, groupIds: [], index: null }));
          changed = true;
        }
        metadata(box, LABEL, { ...labelData(box), originId: box.id, lineId: line.id, deletedWithParent: false });
        ids.push(box.id);
      }
      metadata(line, LINE, { ...data, originId: line.id, labels: ids });
    }
    for (const initial of [...map.values()].filter(el => labelData(el))) {
      let box = map.get(initial.id), data = labelData(box);
      if (data.originId !== box.id) {
        data = { ...data, originId: box.id, lineId: clonedLines.get(data.lineId) || data.lineId, deletedWithParent: false };
        box = metadata(box, LABEL, data);
      }
      const line = map.get(data.lineId);
      if (!isLine(line)) { metadata(box, LABEL, null); continue; }
      const text = box.boundElements?.map(ref => map.get(ref.id)).find(el => el?.type === "text");
      if (line.isDeleted && !box.isDeleted) {
        box = metadata(box, LABEL, { ...data, deletedWithParent: true });
        update(box, { isDeleted: true });
        if (text) update(text, { isDeleted: true });
        continue;
      }
      if (!line.isDeleted && box.isDeleted && data.deletedWithParent) {
        data = { ...data, deletedWithParent: false };
        box = metadata(box, LABEL, data);
        box = update(box, { isDeleted: false });
        if (text) update(text, { isDeleted: false });
      }
      if (box.isDeleted || line.isDeleted) continue;
      const parentData = lineData(map.get(line.id));
      if (!parentData?.labels.includes(box.id)) metadata(line, LINE, {
        version: 1, originId: line.id, labels: [...(parentData?.labels || []), box.id],
      });
      if (state.editingTextElement?.containerId === box.id) continue;
      const path = await this.path(line);
      const before = this.previous.get(box.id), beforeLine = this.previous.get(line.id);
      const moved = before && distance(before.center, center(box)) > 0.05;
      const lineMoved = beforeLine && beforeLine.key !== geometryKey(line);
      const savedPositionChanged = before && before.anchor !== labelAnchor(data);
      if (moved && !lineMoved && !savedPositionChanged) {
        const position = project(path, center(box)).position, onLine = pointAt(path, position);
        // A free label stays where it is dropped; a covering label slides along the line.
        const offset = data.offset && { x: center(box).x - onLine.x, y: center(box).y - onLine.y };
        if (Math.abs(position - data.position) > 0.00001 || offset && distance(offset, data.offset) > 0.05) {
          data = { ...data, position, ...offset && { offset } };
          box = metadata(box, LABEL, data);
        }
      }
      const onLine = pointAt(path, data.position), offset = data.offset || { x: 0, y: 0 }, current = center(box);
      const dx = onLine.x + offset.x - current.x, dy = onLine.y + offset.y - current.y;
      if (Math.hypot(dx, dy) > 0.05) {
        update(box, { x: box.x + dx, y: box.y + dy });
        if (text) update(text, { x: text.x + dx, y: text.y + dy });
      }
      if (!data.offset && box.backgroundColor !== state.viewBackgroundColor) update(box, { backgroundColor: state.viewBackgroundColor });
    }
    for (const initial of [...map.values()].filter(el => markdownData(el))) {
      let box = map.get(initial.id), data = markdownData(box), image = map.get(data.imageId);
      if (data.originId !== box.id && !box.isDeleted) {
        const copied = [...map.values()].find(el => !el.isDeleted && el.id !== data.imageId &&
          el.customData?.miroMarkdownOwner?.ownerId === data.originId && el.groupIds?.some(id => box.groupIds?.includes(id)));
        if (copied) image = copied;
        else if (image) {
          image = this.lib.newElementWith(image, { id: this.win.crypto.randomUUID(), isDeleted: false, index: null });
          map.set(image.id, image); changed = true;
        }
        if (!image) continue;
        const groupId = this.win.crypto.randomUUID(), groupIds = [...(box.groupIds || []), groupId];
        box = update(box, { groupIds }); image = update(image, { groupIds });
        data = { ...data, originId: box.id, imageId: image.id, groupId };
        box = metadata(box, "miroMarkdown", data);
        image = metadata(image, "miroMarkdownOwner", { ownerId: box.id });
      }
      if (!image) continue;
      if (box.isDeleted && !image.isDeleted) {
        image = metadata(image, "miroMarkdownOwner", { ownerId: box.id, deletedWithParent: true });
        update(image, { isDeleted: true }); continue;
      }
      if (!box.isDeleted && image.isDeleted && image.customData?.miroMarkdownOwner?.deletedWithParent) {
        image = metadata(image, "miroMarkdownOwner", { ownerId: box.id }); image = update(image, { isDeleted: false });
      }
      if (box.isDeleted || image.isDeleted) continue;
      const padding = labelData(box) ? 12 : 24;
      const inset = ["diamond", "ellipse"].includes(box.type) ? 0.65 : 1;
      const scale = Math.max(0.01, Math.min(1, (box.width * inset - padding) / data.width, (box.height * inset - padding) / data.height));
      const width = data.width * scale, height = data.height * scale, middle = center(box);
      const changes = { x: middle.x - width / 2, y: middle.y - height / 2, width, height,
        angle: box.angle, frameId: box.frameId };
      if (Object.entries(changes).some(([key, value]) => typeof value === "number" ? Math.abs(image[key] - value) > 0.05 : image[key] !== value)) {
        update(image, changes);
      }
    }
    if (this.closed || this.api.isDestroyed) return;
    const live = this.api.getSceneElementsIncludingDeleted();
    if (live.length !== original.length || live.some((el, i) => el.id !== original[i].id || el.versionNonce !== original[i].versionNonce)) {
      this.again = true;
      return;
    }
    const next = [...map.values()];
    if (released && this.gesture === gesture) this.gesture = null;
    this.remember(next);
    for (const id of this.paths.keys()) if (!map.has(id) || map.get(id).isDeleted) this.paths.delete(id);
    if (changed) {
      this.lib.syncInvalidIndices(next);
      // Positions are derived from the user's line/label edit; they must not add undo steps.
      this.api.updateScene({ elements: next, captureUpdate: this.lib.CaptureUpdateAction.NEVER });
    }
  }
}

module.exports = class ExcalidrawMiroTools extends Plugin {
  onload() {
    this.controllers = new Map();
    this.pending = new Map();
    this.stopped = false;
    void this.loadData().then(data => {
      const saved = data?.recentColors;
      if (Array.isArray(saved) && saved.length === TEXT_COLORS.length &&
        saved.every(item => typeof item?.[0] === "string" && /^#[0-9a-f]{6}$/i.test(item[1]))) this.recentColors = saved;
    });
    this.addCommand({ id: "add-line-label", name: "Add or edit Markdown label", checkCallback: checking => {
      const controller = this.activeController();
      const state = controller?.api.getAppState();
      if (!controller || state.viewModeEnabled || state.editingTextElement || state.activeEmbeddable?.state === "active") return false;
      const target = controller.markdownTarget();
      if (!target) return false;
      if (!checking) void controller.openSelectedMarkdown();
      return true;
    } });
    this.addCommand({ id: "apply-clean-style", name: "Apply Miro Practice style to selection", checkCallback: checking => {
      const controller = this.activeController(), state = controller?.api.getAppState();
      if (!controller || state.viewModeEnabled || state.editingTextElement || state.activeEmbeddable?.state === "active") return false;
      if (!checking) {
        let elements = controller.api.getSceneElementsIncludingDeleted().map(el => {
          if (!state.selectedElementIds[el.id] || el.isDeleted || el.locked || !["line", "arrow", "text", "rectangle", "ellipse", "diamond"].includes(el.type)) return el;
          const changes = { roughness: 0, strokeWidth: 2, strokeStyle: "solid", fillStyle: "solid", strokeColor: "#252525" };
          if (el.type === "text") { changes.fontFamily = 2; changes.fontSize = 22; }
          else if (!isLine(el) && !labelData(el)) changes.backgroundColor = "#e6f5ec";
          if (labelData(el)) changes.strokeColor = "transparent";
          return controller.lib.newElementWith(el, changes);
        });
        const map = new Map(elements.map(el => [el.id, el]));
        elements = elements.map(el => el.type === "text" && !el.isDeleted && !el.locked && state.selectedElementIds[el.id]
          ? controller.lib.newElementWith(el, controller.lib.refreshTextDimensions(el, map.get(el.containerId), map, el.originalText || el.text)) : el);
        controller.api.updateScene({ elements, appState: CLEAN_STYLE, captureUpdate: controller.lib.CaptureUpdateAction.IMMEDIATELY });
      }
      return true;
    } });
    const scan = () => this.scan();
    this.registerEvent(this.app.workspace.on("layout-change", scan));
    this.registerEvent(this.app.workspace.on("active-leaf-change", scan));
    this.registerEvent(this.app.workspace.on("file-open", scan));
    this.app.workspace.onLayoutReady(scan);
  }

  // Palette colors shared by the label editor and the element palette, most recently used first.
  colors() {
    return this.recentColors || TEXT_COLORS;
  }

  useColor(color) {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return;
    this.recentColors = recentFirst(this.colors(), color);
    void this.saveData({ recentColors: this.recentColors });
  }

  activeController() {
    this.scan();
    return this.controllers.get(this.app.workspace.activeLeaf?.view);
  }

  scan() {
    if (this.stopped) return;
    const views = new Set(this.app.workspace.getLeavesOfType("excalidraw").map(leaf => leaf.view));
    for (const [view, controller] of this.controllers) {
      if (!views.has(view) || view.excalidrawAPI !== controller.api || controller.api.isDestroyed) {
        controller.dispose(); this.controllers.delete(view);
      }
    }
    for (const view of views) {
      if (this.controllers.has(view)) continue;
      if (view.excalidrawAPI && !view.excalidrawAPI.isDestroyed && view.containerEl.ownerDocument.defaultView.ExcalidrawLib) {
        clearTimeout(this.pending.get(view)); this.pending.delete(view);
        this.controllers.set(view, new LabelController(this, view));
      } else if (!this.pending.has(view)) {
        this.pending.set(view, setTimeout(() => { this.pending.delete(view); this.scan(); }, 300));
      }
    }
    for (const [view, timer] of this.pending) if (!views.has(view)) { clearTimeout(timer); this.pending.delete(view); }
    this.useScope(this.controllers.get(this.app.workspace.activeLeaf?.view)?.scope);
  }

  // Only the active drawing's shortcut scope sits on Obsidian's keymap stack.
  useScope(scope) {
    if (scope === this.scope) return;
    if (this.scope) this.app.keymap.popScope(this.scope);
    if (scope) this.app.keymap.pushScope(scope);
    this.scope = scope;
  }

  onunload() {
    this.useScope(null);
    this.stopped = true;
    for (const controller of this.controllers.values()) controller.dispose();
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.controllers.clear(); this.pending.clear();
  }
};

module.exports.testing = { makePath, pointAt, project, geometryKey, renderPath, snapAngles, scaleElements, recolorElements, tint,
  recentFirst, connectTarget, freeSlot, connectorPoints, LabelController, CLEAN_STYLE, renderMarkdownLabel, richToMarkdown };
