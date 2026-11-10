const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const obsidian = { Plugin: class {}, Modal: class {} };
const markdown = { module: { exports: {} }, require: () => obsidian };
vm.runInNewContext(fs.readFileSync(__dirname + "/markdown.js", "utf8"), markdown);
const sandbox = { module: { exports: {} }, require: name => name === "./markdown" ? markdown.module.exports : obsidian, console,
  setTimeout, clearTimeout };
vm.runInNewContext(fs.readFileSync(__dirname + "/main.js", "utf8"), sandbox);
const { makePath, pointAt, project, snapAngles, scaleElements, recolorElements, tint, recentFirst,
  connectTarget, freeSlot, connectorPoints, LabelController } = sandbox.module.exports.testing;
const json = value => JSON.parse(JSON.stringify(value));

function fixture() {
  return [
    { id: "line", type: "arrow", x: 0, y: 0, width: 200, height: 0, angle: 0, points: [[0, 0], [200, 0]],
      customData: { other: true, miroLine: { version: 1, originId: "line", labels: ["box"] } } },
    { id: "box", type: "rectangle", x: 30, y: -10, width: 40, height: 20, backgroundColor: "#fff",
      boundElements: [{ type: "text", id: "text" }], customData: { miroLabel: { version: 1, originId: "box", lineId: "line", position: 0.25 } } },
    { id: "text", type: "text", x: 35, y: -5, width: 30, height: 10, containerId: "box", text: "Label" },
  ].map((el, i) => ({ isDeleted: false, versionNonce: i, version: 1, ...el }));
}

function setup(elements = fixture()) {
  let serial = 100;
  const c = Object.create(LabelController.prototype);
  c.previous = new Map(); c.paths = new Map(); c.closed = false; c.defaultsApplied = true;
  c.win = { crypto: { randomUUID: () => "new-" + serial++ } };
  c.lib = { newElementWith: (el, changes) => ({ ...el, ...changes, version: el.version + 1, versionNonce: serial++ }),
    syncInvalidIndices() {}, CaptureUpdateAction: { NEVER: "NEVER" } };
  const state = { viewBackgroundColor: "#fff" };
  c.api = { getSceneElementsIncludingDeleted: () => elements, getAppState: () => state,
    updateScene: change => { elements = change.elements; assert.equal(change.captureUpdate, "NEVER"); } };
  c.path = async line => makePath(line.points.map(([x, y]) => ({ x: line.x + x, y: line.y + y })));
  c.remember(elements);
  return { c, state, get: id => elements.find(el => el.id === id), all: () => elements,
    edit(id, updates) { elements = elements.map(el => el.id === id ? c.lib.newElementWith(el, updates) : el); },
    append(...els) { elements = elements.concat(els); } };
}

test("arc-length positions cover every segment and clamp at endpoints", () => {
  const path = makePath([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 300 }]);
  assert.deepEqual(json(pointAt(path, 0.5)), { x: 100, y: 100 });
  assert.equal(project(path, { x: 90, y: 200 }).position, 0.75);
  assert.deepEqual(json(pointAt(path, -1)), { x: 0, y: 0 });
  assert.deepEqual(json(pointAt(path, 2)), { x: 100, y: 300 });
});

test("zero-length and repeated points produce finite positions", () => {
  const path = makePath([{ x: 5, y: 7 }, { x: 5, y: 7 }]);
  assert.deepEqual(json(pointAt(path, 0.5)), { x: 5, y: 7 });
  assert.equal(project(path, { x: 100, y: 10 }).position, 0);
});

test("moving a line moves its box and text without changing relative position", async () => {
  const s = setup(); s.edit("line", { x: 100, y: 70 }); await s.c.sync();
  assert.equal(s.get("box").x, 130); assert.equal(s.get("box").y, 60);
  assert.equal(s.get("text").x, 135); assert.equal(s.get("text").y, 65);
  assert.equal(s.get("box").customData.miroLabel.position, 0.25);
  const versions = s.all().map(el => el.versionNonce); await s.c.sync();
  assert.deepEqual(s.all().map(el => el.versionNonce), versions, "settled scenes must not keep updating");
});

test("dragging a label snaps to the line and changes its relative position", async () => {
  const s = setup(); s.edit("box", { x: 130, y: 25 }); s.edit("text", { x: 135, y: 30 });
  await s.c.sync(); assert.equal(s.get("box").customData.miroLabel.position, 0.75);
  assert.equal(s.get("box").y, -10); assert.equal(s.get("text").y, -5);
  s.edit("line", { width: 400, points: [[0, 0], [400, 0]] }); await s.c.sync();
  assert.equal(s.get("box").x, 280);
});

test("a user undo of label coordinates recovers the old anchor", async () => {
  const s = setup(); s.edit("box", { x: 130 }); s.edit("text", { x: 135 }); await s.c.sync();
  s.edit("box", { x: 30 }); s.edit("text", { x: 35 }); await s.c.sync();
  assert.equal(s.get("box").customData.miroLabel.position, 0.25);
});

test("moving both selected line and label preserves the anchor", async () => {
  const s = setup(); s.edit("line", { x: 50 }); s.edit("box", { x: 80 }); s.edit("text", { x: 85 });
  await s.c.sync(); assert.equal(s.get("box").x, 80);
  assert.equal(s.get("box").customData.miroLabel.position, 0.25);
});

test("line deletion and restoration include dependent labels", async () => {
  const s = setup(); s.edit("line", { isDeleted: true }); await s.c.sync();
  assert.equal(s.get("box").isDeleted, true); assert.equal(s.get("text").isDeleted, true);
  s.edit("line", { isDeleted: false }); await s.c.sync();
  assert.equal(s.get("box").isDeleted, false); assert.equal(s.get("text").isDeleted, false);
});

test("a separately deleted label is not resurrected by a line update", async () => {
  const s = setup(); s.edit("box", { isDeleted: true }); s.edit("text", { isDeleted: true });
  s.edit("line", { x: 20 }); await s.c.sync(); assert.equal(s.get("box").isDeleted, true);
});

test("duplicating only a line copies its labels and remaps bindings", async () => {
  const s = setup(); s.append({ ...s.get("line"), id: "copy", y: 100 }); await s.c.sync();
  const id = s.get("copy").customData.miroLine.labels[0], box = s.get(id);
  assert.notEqual(id, "box"); assert.equal(box.customData.miroLabel.lineId, "copy");
  assert.equal(box.y, 90); assert.equal(s.get(box.boundElements[0].id).containerId, id);
  assert.equal(s.get("line").customData.other, true); assert.equal(s.get("box").y, -10);
  await s.c.sync(); assert.equal(s.all().length, 6);
});

test("duplicating a selection reuses the copied labels", async () => {
  const s = setup(); s.append({ ...s.get("line"), id: "copy", y: 100 },
    { ...s.get("box"), id: "box-copy", y: 90, boundElements: [{ type: "text", id: "text-copy" }] },
    { ...s.get("text"), id: "text-copy", y: 95, containerId: "box-copy" });
  await s.c.sync(); assert.equal(s.all().length, 6);
  assert.equal(s.get("box-copy").customData.miroLabel.lineId, "copy");
  assert.deepEqual(json(s.get("copy").customData.miroLine.labels), ["box-copy"]);
});

test("a pasted label without its source remains ordinary editable text", async () => {
  const s = setup(fixture().slice(1)); await s.c.sync();
  assert.equal(s.get("box").customData.miroLabel, undefined);
  assert.equal(s.get("text").text, "Label");
});

test("a text edit does not reposition the active text editor", async () => {
  const s = setup(); s.state.editingTextElement = { containerId: "box" };
  s.edit("box", { width: 100 }); await s.c.sync(); assert.equal(s.get("box").x, 30);
});

test("a free label keeps its offset as the line moves, stays where dropped, and keeps no background", async () => {
  const elements = fixture();
  Object.assign(elements[1], { y: -40, backgroundColor: "transparent" }); elements[2].y = -35;
  elements[1].customData.miroLabel.offset = { x: 0, y: -30 };
  const s = setup(elements); s.edit("line", { x: 100, y: 70 }); await s.c.sync();
  assert.deepEqual([s.get("box").x, s.get("box").y, s.get("text").y, s.get("box").backgroundColor], [130, 30, 35, "transparent"]);
  s.edit("box", { x: 180, y: 50 }); s.edit("text", { x: 185, y: 55 }); await s.c.sync();
  assert.deepEqual([s.get("box").x, s.get("box").y], [180, 50], "a dragged free label is not pulled back onto the line");
  assert.deepEqual(json(s.get("box").customData.miroLabel), { version: 1, originId: "box", lineId: "line", position: 0.5, offset: { x: 0, y: -10 } });
});

function richFixture() {
  const elements = fixture().slice(0, 2);
  elements[1].boundElements = [];
  elements[1].groupIds = ["group"];
  elements[1].customData.miroMarkdown = { originId: "box", imageId: "image", source: "**Bold** ==mark==", width: 28, height: 8 };
  elements.push({ id: "image", type: "image", x: 36, y: -4, width: 28, height: 8, angle: 0,
    groupIds: ["group"], fileId: "file", version: 1, versionNonce: 50, isDeleted: false,
    customData: { miroMarkdownOwner: { ownerId: "box" } } });
  return elements;
}

test("Markdown image follows its line label and remains stable", async () => {
  const s = setup(richFixture()); s.edit("line", { y: 100 }); await s.c.sync();
  assert.equal(s.get("image").y, 96);
  const versions = s.all().map(el => el.versionNonce); await s.c.sync();
  assert.deepEqual(s.all().map(el => el.versionNonce), versions);
});

test("Markdown image follows a shape resize and rotation", async () => {
  const elements = richFixture().slice(1); delete elements[0].customData.miroLabel;
  const s = setup(elements); s.edit("box", { width: 100, height: 80, angle: 0.5 }); await s.c.sync();
  assert.equal(s.get("image").x, 66); assert.equal(s.get("image").y, 26);
  assert.equal(s.get("image").angle, 0.5);
});

test("Markdown line deletion and undo include its rendered image", async () => {
  const s = setup(richFixture()); s.edit("line", { isDeleted: true }); await s.c.sync();
  assert.equal(s.get("image").isDeleted, true);
  s.edit("line", { isDeleted: false }); await s.c.sync(); assert.equal(s.get("image").isDeleted, false);
});

test("line-only duplication creates an independent Markdown label sharing only its image file", async () => {
  const s = setup(richFixture()); s.append({ ...s.get("line"), id: "copy", y: 100 }); await s.c.sync();
  const box = s.get(s.get("copy").customData.miroLine.labels[0]);
  const image = s.get(box.customData.miroMarkdown.imageId);
  assert.notEqual(image.id, "image"); assert.equal(image.fileId, "file");
  assert.equal(image.customData.miroMarkdownOwner.ownerId, box.id); assert.equal(image.y, 96);
  assert.equal(box.customData.miroMarkdown.source, "**Bold** ==mark==");
  await s.c.sync(); assert.equal(s.all().length, 6);
});

test("copying a Markdown shape and its image reuses the copied image", async () => {
  const s = setup(richFixture());
  s.append({ ...s.get("box"), id: "box-copy", groupIds: ["copied-group"] },
    { ...s.get("image"), id: "image-copy", groupIds: ["copied-group"] });
  await s.c.sync(); assert.equal(s.get("box-copy").customData.miroMarkdown.imageId, "image-copy");
  assert.equal(s.all().length, 5);
});

test("Markdown formatting toggles only the selected text", () => {
  const scope = { module: { exports: {} }, require: () => ({ Modal: class {} }) };
  vm.runInNewContext(fs.readFileSync(__dirname + "/markdown.js", "utf8"), scope);
  const input = { value: "before word after", selectionStart: 7, selectionEnd: 11,
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    setRangeText(text, a, b) { this.value = this.value.slice(0, a) + text + this.value.slice(b); this.setSelectionRange(a, a + text.length); } };
  scope.module.exports.wrapSelection(input, "=="); assert.equal(input.value, "before ==word== after");
  scope.module.exports.wrapSelection(input, "=="); assert.equal(input.value, "before word after");
});

test("drawing toolbar gates label editing and disables every action in read-only mode", () => {
  const scope = { module: { exports: {} }, require: () => ({}) };
  vm.runInNewContext(fs.readFileSync(__dirname + "/toolbar.js", "utf8"), scope);
  const toolbar = Object.create(scope.module.exports.DrawingToolbar.prototype);
  const state = { width: 320 }, properties = {};
  let selected = null;
  toolbar.controller = { api: { getAppState: () => state }, markdownTarget: () => selected };
  toolbar.group = { isConnected: true };
  toolbar.stack = { style: { setProperty: (key, value) => { properties[key] = value; } } };
  toolbar.buttons = ["shape", "label", "card"].map(id => ({ id, button: {} }));
  toolbar.update(); assert.deepEqual(toolbar.buttons.map(item => item.button.disabled), [false, true, false]);
  assert.equal(properties["--miro-toolbar-width"], "272px");
  selected = {}; toolbar.update(); assert.equal(toolbar.buttons[1].button.disabled, false);
  state.viewModeEnabled = true; toolbar.update(); assert.ok(toolbar.buttons.every(item => item.button.disabled));
});

test("the text color palette has eight distinct valid colors and source wrapping preserves surrounding words", () => {
  const scope = { module: { exports: {} }, require: () => ({}) };
  vm.runInNewContext(fs.readFileSync(__dirname + "/markdown.js", "utf8"), scope);
  const { TEXT_COLORS, wrapSelection } = scope.module.exports;
  assert.equal(TEXT_COLORS.length, 8); assert.equal(new Set(TEXT_COLORS.map(item => item[1])).size, 8);
  assert.ok(TEXT_COLORS.every(([, color]) => /^#[0-9a-f]{6}$/.test(color)));
  const input = { value: "before word after", selectionStart: 7, selectionEnd: 11,
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    setRangeText(text, a, b) { this.value = this.value.slice(0, a) + text + this.value.slice(b); } };
  wrapSelection(input, '<span style="color:#2563eb">', "</span>");
  assert.equal(input.value, 'before <span style="color:#2563eb">word</span> after');
});

async function doubleClickLine(s, x, y, modifiers = {}) {
  const calls = [], event = { target: { tagName: "CANVAS" }, clientX: x, clientY: y, prevented: false,
    preventDefault() { this.prevented = true; }, stopPropagation() {}, ...modifiers };
  Object.assign(s.state, { zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, scrollX: 0, scrollY: 0 });
  s.c.api.getSceneElements = () => s.all().filter(el => !el.isDeleted);
  s.c.markdownTarget = () => s.get("line");
  s.c.openMarkdown = async (target, position, offset) => { calls.push([target.id, position, offset && json(offset)]); };
  s.c.onDoubleClick(event);
  await new Promise(resolve => setImmediate(resolve));
  return { prevented: event.prevented, calls };
}

test("double-clicking a line away from its labels adds a label at the clicked point", async () => {
  assert.deepEqual(await doubleClickLine(setup(), 150, 2), { prevented: true, calls: [["line", 0.75, { x: 0, y: 2 }]] },
    "the new free label sits exactly at the double-clicked point");
});

test("double-clicking beside an existing line label edits that label", async () => {
  assert.deepEqual(await doubleClickLine(setup(), 73, 0), { prevented: true, calls: [["box", undefined, undefined]] });
});

test("a deleted label does not capture a line double-click", async () => {
  const s = setup(); s.edit("box", { isDeleted: true });
  assert.deepEqual(await doubleClickLine(s, 50, 0), { prevented: true, calls: [["line", 0.25, { x: 0, y: 0 }]] });
});

test("native arrow text and Cmd+double-click stay with Excalidraw", async () => {
  const s = setup();
  s.append({ id: "native", type: "text", x: 90, y: -12, width: 40, height: 24, containerId: "line", isDeleted: false, version: 1, versionNonce: 9 });
  assert.deepEqual(await doubleClickLine(s, 110, 0), { prevented: false, calls: [] });
  assert.deepEqual(await doubleClickLine(s, 150, 0, { metaKey: true }), { prevented: false, calls: [] });
});

test("a dblclick that ends a quick click-then-drag does not open the editor", async () => {
  const s = setup(); s.c.downAt = { x: 20, y: 0 };
  assert.deepEqual(await doubleClickLine(s, 150, 2), { prevented: false, calls: [] });
  s.c.downAt = { x: 148, y: 2 };
  assert.deepEqual(await doubleClickLine(s, 150, 2), { prevented: true, calls: [["line", 0.75, { x: 0, y: 2 }]] });
});

const pts = (...xy) => xy.map(([x, y]) => ({ x, y }));

test("a new near-horizontal or near-vertical segment snaps; a clear diagonal does not", () => {
  assert.deepEqual(json(snapAngles(pts([0, 0], [200, 10]), undefined, new Set())), pts([0, 0], [200, 0]));
  assert.deepEqual(json(snapAngles(pts([0, 0], [8, -150]), undefined, new Set())), pts([0, 0], [0, -150]));
  assert.equal(snapAngles(pts([0, 0], [200, 40]), undefined, new Set()), null);
  assert.equal(snapAngles(pts([0, 0], [200, 0]), undefined, new Set()), null);
});

test("only the dragged point moves and bound endpoints stay put", () => {
  const before = pts([0, 0], [200, 0]);
  assert.deepEqual(json(snapAngles(pts([0, 12], [200, 0]), before, new Set())), pts([0, 0], [200, 0]));
  assert.deepEqual(json(snapAngles(pts([0, 12], [200, 0]), undefined, new Set([1]))), pts([0, 0], [200, 0]));
  assert.equal(snapAngles(pts([0, 12], [200, 0]), undefined, new Set([0, 1])), null);
  assert.equal(snapAngles(pts([0, 0], [200, 12]), before, new Set([1])), null, "a bound end dragged by its shape stays");
});

test("moving a whole tilted line keeps its angle, and an L corner snaps both segments", () => {
  assert.equal(snapAngles(pts([50, 50], [250, 60]), pts([0, 0], [200, 10]), new Set()), null);
  assert.deepEqual(json(snapAngles(pts([0, 0], [195, 8], [200, 150]), pts([0, 0], [200, 0], [200, 150]), new Set())),
    pts([0, 0], [200, 0], [200, 150]));
});

test("a released gesture straightens its line once; undo without a gesture is left alone", async () => {
  const s = setup(); s.state.cursorButton = "down";
  s.c.gesture = new Map([["line", pts([0, 0], [200, 0])]]);
  s.edit("line", { points: [[0, 0], [200, 9]], height: 9 }); await s.c.sync();
  assert.equal(s.get("line").points[1][1], 9, "no snapping while the pointer is down");
  s.state.cursorButton = "up"; await s.c.sync();
  assert.deepEqual(json(s.get("line").points), [[0, 0], [200, 0]]);
  assert.equal(s.get("line").height, 0); assert.equal(s.c.gesture, null);
  s.edit("line", { points: [[0, 0], [200, 9]], height: 9 }); await s.c.sync();
  assert.equal(s.get("line").points[1][1], 9);
});

test("Hangul key events match label shortcuts by exact modifiers", () => {
  const scope = { module: { exports: {} }, require: () => ({}) };
  vm.runInNewContext(fs.readFileSync(__dirname + "/markdown.js", "utf8"), scope);
  const { modifiersMatch } = scope.module.exports;
  const keys = mods => ({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });
  assert.ok(modifiersMatch(["Mod", "Ctrl"], keys({ metaKey: true, ctrlKey: true }), true));
  assert.ok(!modifiersMatch(["Mod"], keys({ metaKey: true, ctrlKey: true }), true));
  assert.ok(modifiersMatch(["Mod", "Shift"], keys({ metaKey: true, shiftKey: true }), true));
  assert.ok(modifiersMatch(["Mod"], keys({ ctrlKey: true }), false));
});

const fakeLib = () => ({
  newElementWith: (el, changes) => ({ ...el, ...changes, version: (el.version || 1) + 1 }),
  getCommonBounds: els => [Math.min(...els.map(e => e.x)), Math.min(...els.map(e => e.y)),
    Math.max(...els.map(e => e.x + e.width)), Math.max(...els.map(e => e.y + e.height))],
  refreshTextDimensions: (text, box) => ({ x: box.x + (box.width - text.width) / 2, y: box.y + (box.height - text.height) / 2 }),
  CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY" },
});

test("scaling grows the selection about its center with its text, and bound arrow ends follow", () => {
  const elements = [
    { id: "box", type: "rectangle", x: 0, y: 0, width: 100, height: 50, boundElements: [{ id: "t", type: "text" }, { id: "a", type: "arrow" }] },
    { id: "t", type: "text", x: 30, y: 15, width: 40, height: 20, fontSize: 20, containerId: "box" },
    { id: "a", type: "arrow", x: 100, y: 25, width: 100, height: 0, points: [[0, 0], [100, 0]], startBinding: { elementId: "box" } },
  ];
  const out = new Map(scaleElements(elements, new Set(["box"]), 2, fakeLib()).map(el => [el.id, el]));
  assert.deepEqual([out.get("box").x, out.get("box").y, out.get("box").width, out.get("box").height], [-50, -25, 200, 100]);
  assert.deepEqual([out.get("t").fontSize, out.get("t").x, out.get("t").y], [40, 10, 5]);
  assert.deepEqual([out.get("a").x, json(out.get("a").points)], [150, [[0, 0], [50, 0]]], "the free arrow end stays put");
});

test("scaling a Markdown label keeps its source, scales its font, and ignores an empty selection", () => {
  const elements = [
    { id: "m", type: "rectangle", x: 0, y: 0, width: 60, height: 30, customData: { miroMarkdown: { source: "**a**", fontSize: 22, width: 48, height: 18 } } },
    { id: "l", type: "line", x: 100, y: 0, width: 100, height: 0, points: [[0, 0], [100, 0]] },
  ];
  const out = new Map(scaleElements(elements, new Set(["m"]), 1 / 1.1, fakeLib()).map(el => [el.id, el]));
  assert.equal(Math.round(out.get("m").customData.miroMarkdown.fontSize * 1.1), 22);
  assert.equal(out.get("m").customData.miroMarkdown.source, "**a**");
  assert.equal(out.get("l"), elements[1], "unselected elements are untouched");
  assert.equal(scaleElements(elements, new Set(), 1.1, fakeLib()), null);
});

test("recoloring gives text and lines the color, shapes a tinted fill, and re-renders Markdown line labels", () => {
  const elements = [
    { id: "t", type: "text", strokeColor: "#000" }, { id: "l", type: "arrow", strokeColor: "#000" },
    { id: "r", type: "rectangle", backgroundColor: "transparent", fillStyle: "hachure" },
    { id: "label", type: "rectangle", backgroundColor: "#fff", customData: { miroLabel: { lineId: "l" }, miroMarkdown: { source: "x", color: "#252525" } } },
    { id: "other", type: "text", strokeColor: "#000" },
  ];
  const { elements: out, rerender } = recolorElements(elements, new Set(["t", "l", "r", "label"]), "#2563eb", fakeLib());
  const get = id => out.find(el => el.id === id);
  assert.deepEqual([get("t").strokeColor, get("l").strokeColor, get("other").strokeColor], ["#2563eb", "#2563eb", "#000"]);
  assert.deepEqual([get("r").backgroundColor, get("r").fillStyle], [tint("#2563eb"), "solid"]);
  assert.deepEqual([get("label").customData.miroMarkdown.color, get("label").backgroundColor, json(rerender)], ["#2563eb", "#fff", ["label"]]);
  assert.deepEqual([tint("#000000"), tint("#ffffff")], ["#d9d9d9", "#ffffff"]);
});

test("Ctrl+=/- scale and Ctrl+Cmd+W, also typed as Hangul ㅈ, opens the palette only for a canvas selection", () => {
  const harness = selected => {
    const c = Object.create(LabelController.prototype), calls = [];
    const elements = [{ id: "r", type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: false, version: 1 }];
    c.view = {}; c.plugin = { app: { workspace: { activeLeaf: { view: c.view } } } }; c.lib = fakeLib();
    c.api = { getAppState: () => ({ selectedElementIds: selected ? { r: true } : {} }), getSceneElements: () => elements,
      getSceneElementsIncludingDeleted: () => elements,
      updateScene: change => calls.push(["update", change.captureUpdate, Math.round(change.elements[0].width * 100) / 100]) };
    c.openPalette = ids => calls.push(["palette", [...ids]]);
    const press = (init, target = { closest: () => null }) => {
      const event = { ...init, target, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} };
      c.onKeyDown(event); return event.prevented;
    };
    return { press, calls };
  };
  const k = harness(true);
  assert.equal(k.press({ code: "Equal", key: "=", ctrlKey: true }), true);
  assert.equal(k.press({ code: "Minus", key: "-", ctrlKey: true, metaKey: true }), false, "Cmd+Ctrl+- is not ours");
  assert.equal(k.press({ code: "KeyW", key: "ㅈ", ctrlKey: true, metaKey: true }), true);
  assert.equal(k.press({ code: "Equal", key: "=", ctrlKey: true }, { closest: () => ({}) }), false, "typing targets are left alone");
  assert.deepEqual(k.calls, [["update", "IMMEDIATELY", 11], ["palette", ["r"]]]);
  assert.equal(harness(false).press({ code: "Equal", key: "=", ctrlKey: true }), false);
});

test("a used color moves to slot 1; a custom color enters at 1 and the least recent drops out", () => {
  const colors = [["Black", "#252525"], ["Red", "#d32f2f"], ["Blue", "#2563eb"]];
  assert.deepEqual(json(recentFirst(colors, "#2563EB")), [["Blue", "#2563eb"], ["Black", "#252525"], ["Red", "#d32f2f"]]);
  assert.deepEqual(json(recentFirst(colors, "#252525")), json(colors), "using slot 1 again keeps the order");
  assert.deepEqual(json(recentFirst(colors, "#123456")), [["#123456", "#123456"], ["Black", "#252525"], ["Red", "#d32f2f"]]);
});

test("a moved line reuses its cached curve, shifted; a reshaped line renders again", async () => {
  const c = Object.create(LabelController.prototype); c.paths = new Map(); let renders = 0;
  c.render = async line => { renders++; return makePath(line.points.map(([x, y]) => ({ x: line.x + x, y: line.y + y }))); };
  const line = { id: "l", x: 0, y: 0, width: 100, height: 0, angle: 0, points: [[0, 0], [100, 0]], roundness: { type: 2 } };
  await c.path(line);
  const moved = await c.path({ ...line, x: 30, y: 40 });
  assert.equal(renders, 1);
  assert.deepEqual([json(moved.points), moved.total], [[{ x: 30, y: 40 }, { x: 130, y: 40 }], 100]);
  await c.path({ ...line, width: 120, points: [[0, 0], [120, 0]] }); assert.equal(renders, 2);
});

const shape = (id, x, y, extra = {}) => ({ id, type: "rectangle", x, y, width: 100, height: 60, isDeleted: false, ...extra });

test("a connection dot links to the nearest unconnected shape in its direction and side band", () => {
  const source = shape("s", 0, 0);
  const elements = [source, shape("near", 180, 20), shape("far", 500, 0), shape("off", 150, 200),
    shape("label", 120, 0, { customData: { miroLabel: { lineId: "l" } } }), shape("gone", 110, 0, { isDeleted: true })];
  assert.equal(connectTarget(elements, source, "right", new Set()).id, "near");
  assert.equal(connectTarget(elements, source, "right", new Set(["near"])), null, "far is beyond two gaps; off is outside the band");
  assert.equal(connectTarget(elements, source, "left", new Set()), null);
});

test("a new connected shape goes one gap away and centered, or past whatever already sits there", () => {
  const source = shape("s", 0, 0);
  assert.deepEqual(json(freeSlot([source], source, "right")), { x: 200, y: 0 });
  assert.deepEqual(json(freeSlot([source], source, "up")), { x: 0, y: -160 });
  const taken = [source, shape("b", 200, 0), { id: "arrow", type: "arrow", x: 100, y: 0, width: 200, height: 200, isDeleted: false, points: [] }];
  assert.deepEqual(json(freeSlot(taken, source, "right")), { x: 200, y: 110 }, "a sibling goes below; connectors do not block");
});

test("connectors run side to side in two points, with a Z path only for an unaligned elbow arrow", () => {
  const a = shape("a", 0, 0), c = shape("c", 200, 100);
  assert.deepEqual(json(connectorPoints(a, shape("b", 200, 0), "right", "elbow")), [{ x: 110, y: 30 }, { x: 190, y: 30 }]);
  assert.deepEqual(json(connectorPoints(a, c, "right", "elbow")), [{ x: 110, y: 30 }, { x: 150, y: 30 }, { x: 150, y: 130 }, { x: 190, y: 130 }]);
  assert.deepEqual(json(connectorPoints(a, c, "right", "round")), [{ x: 110, y: 30 }, { x: 190, y: 130 }]);
  assert.equal(connectorPoints(a, c, "right", "sharp").length, 2);
  assert.deepEqual(json(connectorPoints(a, shape("d", 0, 200), "down", "round")), [{ x: 50, y: 70 }, { x: 50, y: 190 }]);
});
