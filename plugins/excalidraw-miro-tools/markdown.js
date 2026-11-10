const { Scope, Component, MarkdownRenderer, htmlToMarkdown, setIcon, Platform } = require("obsidian");

const TEXT_COLORS = [
  ["Black", "#252525"], ["Red", "#d32f2f"], ["Orange", "#b85c00"], ["Green", "#237a43"],
  ["Teal", "#147d83"], ["Blue", "#2563eb"], ["Purple", "#8b3fb0"], ["Gray", "#667085"],
];

// A palette swatch that shows the number key choosing it, in a color readable on the swatch.
function colorSwatch(parent, name, color, index, pick) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const button = parent.createEl("button", { text: String(index + 1), attr: { title: `${name} (${index + 1})`, "aria-label": `${name} (${index + 1})` } });
  button.style.cssText = `width:28px;height:28px;padding:0;border:1px solid var(--background-modifier-border);border-radius:3px;background:${color};box-shadow:none;` +
    `color:${0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#252525" : "#ffffff"};font:600 13px/1 Arial,Helvetica,sans-serif;`;
  button.addEventListener("mousedown", e => e.preventDefault());
  button.addEventListener("click", pick);
  return button;
}

function richToMarkdown(rich, doc) {
  const clone = rich.cloneNode(true), replacements = [];
  const token = "inline" + doc.defaultView.crypto.randomUUID().replaceAll("-", "");
  const retain = (element, open, close) => {
    const id = replacements.length;
    replacements.push([token + id + "open", open], [token + id + "close", close]);
    element.prepend(doc.createTextNode(token + id + "open"));
    element.append(doc.createTextNode(token + id + "close"));
  };
  for (const element of clone.querySelectorAll("[style],font[color]")) {
    const background = element.style.backgroundColor;
    if (background && !["transparent", "rgba(0, 0, 0, 0)"].includes(background)) {
      const mark = doc.createElement("mark"); mark.append(...element.childNodes); element.append(mark);
    }
    const color = element.style.color || element.getAttribute("color");
    if (color) {
      const span = doc.createElement("span"); span.style.color = color;
      if (span.style.color) retain(element, span.outerHTML.replace("</span>", ""), "</span>");
    }
  }
  // Obsidian's converter drops underline and text color; retain those inline HTML tags.
  for (const underline of clone.querySelectorAll("u")) retain(underline, "<u>", "</u>");
  let markdown = htmlToMarkdown(clone.innerHTML);
  for (const [placeholder, value] of replacements) markdown = markdown.replaceAll(placeholder, value);
  return markdown;
}

const CSS = `
.label { display:inline-block; box-sizing:border-box; max-width:440px; padding:2px;
  font:22px/1.4 Arial,Helvetica,sans-serif; color:#252525; text-align:center;
  overflow-wrap:anywhere; white-space:normal; letter-spacing:0; }
.label * { box-sizing:border-box; }
.label p { margin:0; } .label p+p { margin-top:.35em; }
.label strong { font-weight:700; } .label em { font-style:italic; }
.label mark { background:#fff099; color:inherit; border-radius:2px; padding:0 .08em; }
.label a { color:#19716b; text-decoration:underline; }
.label h1,.label h2,.label h3,.label h4,.label h5,.label h6 { margin:.25em 0; line-height:1.25; }
.label h1 { font-size:1.6em; } .label h2 { font-size:1.35em; }
.label h3 { font-size:1.15em; } .label h4,.label h5,.label h6 { font-size:1em; }
.label ul,.label ol { margin:.2em 0; padding-left:1.4em; text-align:left; }
.label li { margin:0; } .label blockquote { margin:.2em 0; padding-left:.5em; border-left:3px solid #93bdb5; }
.label code { font:.9em Menlo,monospace; background:#edf0f1; padding:0 .15em; }
.label pre { margin:.2em 0; white-space:pre-wrap; text-align:left; }
.label table { border-collapse:collapse; margin:.2em 0; }
.label th,.label td { border:1px solid #bcc6c3; padding:.15em .4em; }
.label .copy-code-button,.label .heading-collapse-indicator,.label .list-collapse-indicator { display:none; }
`;

// Markdown is parsed and sanitized by Obsidian, not by a second Markdown parser.
async function renderMarkdownLabel(app, view, source, fontSize = 22, color = "#252525") {
  const doc = view.containerEl.ownerDocument, win = doc.defaultView;
  const host = doc.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;";
  const shadow = host.attachShadow({ mode: "open" });
  const style = doc.createElement("style"); style.textContent = CSS; shadow.append(style);
  const content = doc.createElement("div"); content.className = "label";
  content.style.fontSize = `${fontSize}px`; content.style.color = color;
  shadow.append(content); doc.body.append(host);
  const component = new Component(); component.load();
  try {
    await MarkdownRenderer.render(app, source, content, view.file.path, component);
    // Labels are text. Keep embedded media out of the portable image snapshot.
    for (const media of content.querySelectorAll("img,iframe,video,audio,object,embed,.internal-embed")) {
      media.replaceWith(doc.createTextNode(media.getAttribute("alt") || media.getAttribute("src") || ""));
    }
    for (const checkbox of content.querySelectorAll('input[type="checkbox"]')) {
      checkbox.replaceWith(doc.createTextNode(checkbox.checked ? "[x] " : "[ ] "));
    }
    const rect = content.getBoundingClientRect();
    const width = Math.max(8, Math.ceil(rect.width)), height = Math.max(fontSize + 4, Math.ceil(rect.height));
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", width); svg.setAttribute("height", height);
    const foreign = doc.createElementNS(svg.namespaceURI, "foreignObject");
    foreign.setAttribute("width", width); foreign.setAttribute("height", height);
    const wrapper = doc.createElement("div");
    wrapper.append(style.cloneNode(true), content.cloneNode(true)); foreign.append(wrapper); svg.append(foreign);
    const serialized = new win.XMLSerializer().serializeToString(svg);
    const image = new win.Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve; image.onerror = () => reject(new Error("Markdown label image could not be rendered"));
      image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(serialized);
    });
    const canvas = doc.createElement("canvas"); canvas.width = width * 3; canvas.height = height * 3;
    const context = canvas.getContext("2d"); context.scale(3, 3); context.drawImage(image, 0, 0);
    return { dataURL: canvas.toDataURL("image/png"), width, height };
  } finally { component.unload(); host.remove(); }
}

function wrapSelection(input, start, end = start) {
  const a = input.selectionStart, b = input.selectionEnd, value = input.value;
  const selected = value.slice(a, b);
  const wrapped = value.slice(Math.max(0, a - start.length), a) === start && value.slice(b, b + end.length) === end;
  if (wrapped) {
    input.setRangeText(selected, a - start.length, b + end.length, "select");
  } else {
    input.setRangeText(start + selected + end, a, b, "end");
    input.setSelectionRange(a + start.length, b + start.length);
  }
}

// Ctrl+= / Ctrl+- (main or keypad keys) as a scale factor, or 0 for any other key.
function resizeStep(event) {
  if (!event.ctrlKey || event.metaKey || event.altKey) return 0;
  return ["Equal", "NumpadEqual", "NumpadAdd"].includes(event.code) ? 1.1 : ["Minus", "NumpadSubtract"].includes(event.code) ? 1 / 1.1 : 0;
}

// Exact modifier match for Obsidian's names; "Mod" is Cmd on macOS and Ctrl elsewhere.
function modifiersMatch(modifiers, event, mac = Platform.isMacOS) {
  return (mac ? event.metaKey : event.ctrlKey) === modifiers.includes("Mod") &&
    (!mac || event.ctrlKey === modifiers.includes("Ctrl")) &&
    event.shiftKey === modifiers.includes("Shift") && event.altKey === modifiers.includes("Alt");
}

class MarkdownLabelEditor {
  // `palette.colors()` lists the swatches (most recently used first); `palette.use(color)` records a choice.
  constructor(app, view, source, anchor, submit, look = {}, palette = { colors: () => TEXT_COLORS, use() {} }) {
    this.app = app; this.view = view; this.source = source; this.anchor = anchor; this.submit = submit;
    this.look = { fontSize: 22, color: "#252525", ...look };
    this.colors = palette.colors; this.useColor = palette.use;
  }
  async open() {
    const doc = this.view.containerEl.ownerDocument;
    this.doc = doc;
    this.component = new Component(); this.component.load();
    this.root = doc.body.createDiv({ cls: "miro-inline-label-editor" });
    this.root.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;z-index:1000;";
    const toolbar = this.root.createDiv();
    this.toolbar = toolbar;
    toolbar.style.cssText = "position:fixed;display:flex;gap:2px;background:var(--background-primary);padding:3px;border:1px solid var(--background-modifier-border);border-radius:4px;";
    const input = this.root.createEl("textarea", { attr: { rows: "1", "aria-label": "Markdown label source" } });
    this.input = input; input.hidden = true;
    input.style.cssText = "position:fixed;display:block;resize:none;min-height:38px;border:0;border-radius:3px;padding:6px;line-height:1.4;font-family:Arial,Helvetica,sans-serif;text-align:center;background:white;color:#252525;box-shadow:0 0 0 1px #31887b;";
    input.style.display = "none"; input.value = this.source;
    // The rich editor uses the label image's layout and canvas scale, so editing looks like the saved label.
    this.stage = this.root.createDiv();
    this.stage.style.cssText = "position:fixed;display:flex;align-items:center;justify-content:center;padding:6px;transform-origin:center;outline:1px solid var(--interactive-accent);";
    const rich = this.stage.createDiv({ cls: "label", attr: { contenteditable: "true", role: "textbox", "aria-label": "Edit label", "aria-multiline": "true" } });
    this.rich = rich;
    rich.style.cssText = `outline:none;min-width:1em;font-size:${this.look.fontSize}px;color:${this.look.color};`;
    const style = this.root.createEl("style");
    style.textContent = CSS.replaceAll(".label", ".miro-inline-label-editor .label") + ".miro-inline-label-editor .label :is(strong,b,em,i,h1,h2,h3,h4,h5,h6){color:inherit;font-family:inherit}.miro-inline-label-editor [contenteditable] mark{background:#fff099;color:inherit}.miro-inline-label-editor button[aria-pressed=true]{background:var(--interactive-accent);color:var(--text-on-accent)}";
    this.formatButtons = [];
    const format = (command, start, end) => {
      if (this.sourceMode) wrapSelection(input, start, end);
      else {
        this.captureSelection();
        rich.focus();
        if (this.selection) { const s = doc.getSelection(); s.removeAllRanges(); s.addRange(this.selection); }
        if (command === "hiliteColor") {
          const color = doc.queryCommandValue("backColor");
          doc.execCommand(command, false, color === "rgb(255, 240, 153)" ? "transparent" : "#fff099");
        } else doc.execCommand(command, false);
        this.captureSelection();
      }
      this.position();
    };
    for (const [icon, title, command, a, b] of [
      ["bold", "Bold (Cmd+B)", "bold", "**"], ["italic", "Italic (Cmd+I)", "italic", "*"],
      ["underline", "Underline (Cmd+U)", "underline", "<u>", "</u>"],
      ["strikethrough", "Strikethrough (Cmd+Shift+X)", "strikeThrough", "~~"],
      ["highlighter", "Highlight (Cmd+Shift+H)", "hiliteColor", "=="],
    ]) {
      const button = toolbar.createEl("button", { attr: { "aria-label": title, title } });
      setIcon(button, icon); button.addEventListener("mousedown", e => e.preventDefault());
      button.setAttribute("aria-pressed", "false"); this.formatButtons.push({ button, command });
      button.style.cssText = "padding:4px;width:28px;height:28px;box-shadow:none;";
      button.addEventListener("click", () => format(command, a, b));
    }
    this.colorButton = toolbar.createEl("button", { attr: { "aria-label": "Text color (Ctrl+Cmd+W)", title: "Text color (Ctrl+Cmd+W)", "aria-expanded": "false" } });
    this.colorButton.style.cssText = "position:relative;padding:4px;width:28px;height:28px;box-shadow:none;";
    setIcon(this.colorButton, "baseline");
    this.colorIndicator = this.colorButton.createSpan();
    this.colorIndicator.style.cssText = "position:absolute;bottom:2px;left:6px;right:6px;height:3px;background:#252525;";
    this.colorButton.addEventListener("mousedown", e => e.preventDefault());
    this.colorButton.addEventListener("click", () => this.toggleColors());
    this.palette = this.root.createDiv({ attr: { role: "group", "aria-label": "Text colors" } });
    this.palette.style.cssText = "position:fixed;display:none;gap:5px;grid-template-columns:repeat(4,28px);padding:8px;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:4px;box-shadow:var(--shadow-s);";
    // Swatches are rebuilt on each opening so their numbers follow the most recent order.
    this.swatches = this.palette.createDiv();
    this.swatches.style.display = "contents";
    const custom = this.palette.createEl("input", { attr: { type: "color", "aria-label": "Custom text color", title: "Custom text color" } });
    custom.value = "#252525"; custom.style.cssText = "grid-column:1/-1;width:100%;height:26px;padding:0;";
    // Dragging in the picker previews colors; only the final choice becomes a recent color.
    custom.addEventListener("input", () => this.applyColor(custom.value, false));
    custom.addEventListener("change", () => this.useColor(custom.value));
    const mode = toolbar.createEl("button", { attr: { "aria-label": "Markdown source", title: "Markdown source", "aria-pressed": "false" } });
    mode.style.cssText = "padding:4px;width:28px;height:28px;box-shadow:none;"; setIcon(mode, "code-xml");
    mode.addEventListener("mousedown", e => e.preventDefault());
    mode.addEventListener("click", async () => {
      if (this.sourceMode) {
        await this.renderRich(input.value); this.sourceMode = false;
        input.style.display = "none"; this.stage.style.display = "flex"; this.selectRich();
      } else {
        input.value = this.markdown(); this.sourceMode = true;
        this.stage.style.display = "none"; input.hidden = false; input.style.display = "block"; input.focus();
      }
      mode.setAttribute("aria-pressed", String(this.sourceMode)); this.position();
    });
    for (const [icon, title, save] of [["check", "Save (Cmd+Enter, Esc)", true], ["x", "Cancel", false]]) {
      const button = toolbar.createEl("button", { attr: { "aria-label": title, title } });
      button.style.cssText = "padding:4px;width:28px;height:28px;box-shadow:none;"; setIcon(button, icon);
      button.addEventListener("mousedown", e => e.preventDefault()); button.addEventListener("click", () => this.close(save));
    }
    // Isolate label shortcuts from commands targeting an editor behind the canvas.
    this.scope = new Scope();
    this.app.keymap.pushScope(this.scope);
    const letters = [];
    const bind = (modifiers, key, action) => {
      if (/^[a-z]$/.test(key)) letters.push({ modifiers, key, code: "Key" + key.toUpperCase(), action });
      this.scope.register(modifiers, key, event => {
        if (event.isComposing) return; action(); return false;
      });
    };
    bind(["Mod"], "b", () => format("bold", "**")); bind(["Mod"], "i", () => format("italic", "*"));
    bind(["Mod"], "u", () => format("underline", "<u>", "</u>")); bind(["Mod", "Shift"], "x", () => format("strikeThrough", "~~"));
    bind(["Mod", "Shift"], "h", () => format("hiliteColor", "==")); bind(["Mod", "Ctrl"], "h", () => format("hiliteColor", "=="));
    bind(["Mod", "Ctrl"], "w", () => this.toggleColors());
    TEXT_COLORS.forEach((_, index) => this.scope.register([], String(index + 1), () => {
      if (!this.colorsOpen) return true;
      this.applyColor(this.shownColors[index][1]); return false;
    }));
    bind(["Mod"], "Enter", () => this.close(true));
    // Like Excalidraw and Miro, Escape finishes editing and keeps the text; the X button cancels.
    bind([], "Escape", () => this.colorsOpen ? this.hideColors() : this.close(true));
    input.addEventListener("input", () => this.position());
    rich.addEventListener("input", () => this.position());
    this.root.addEventListener("keydown", event => {
      if (event.isComposing || event.defaultPrevented) return;
      // Hangul input reports jamo (W arrives as "ㅈ"), which the scope's key match misses; use the physical key.
      const shortcut = letters.find(s => s.code === event.code && event.key.toLowerCase() !== s.key && modifiersMatch(s.modifiers, event));
      if (shortcut) { event.preventDefault(); shortcut.action(); return; }
      // Ctrl+= / Ctrl+- resize the label text, as they do for a selected element on the canvas.
      const step = resizeStep(event);
      if (step) { event.preventDefault(); event.stopPropagation(); this.resize(step); return; }
      // Let the Obsidian scope handle shortcuts, but keep plain typing off canvas tools.
      if (!event.metaKey && !event.ctrlKey && event.key !== "Escape" && !this.colorsOpen) event.stopPropagation();
    });
    this.outside = event => { if (!this.root.contains(event.target)) this.close(true); };
    doc.addEventListener("pointerdown", this.outside, true);
    this.selectionChange = () => { this.captureSelection(); this.positionToolbar(); };
    doc.addEventListener("selectionchange", this.selectionChange);
    this.unsubscribe = this.view.excalidrawAPI.onChange(() => this.position());
    await this.renderRich(this.source);
    if (this.closed) return;
    this.position(); this.selectRich();
  }
  async renderRich(source) {
    this.rich.empty();
    await MarkdownRenderer.render(this.app, source, this.rich, this.view.file.path, this.component);
    for (const mark of this.rich.querySelectorAll("mark")) {
      const span = this.doc.createElement("span"); span.style.backgroundColor = "#fff099";
      span.append(...mark.childNodes); mark.replaceWith(span);
    }
  }
  selectRich() {
    this.rich.focus(); const range = this.doc.createRange(); range.selectNodeContents(this.rich);
    const selection = this.doc.getSelection(); selection.removeAllRanges(); selection.addRange(range); this.captureSelection();
  }
  captureSelection() {
    const selection = this.doc.getSelection();
    if (selection.rangeCount && this.rich.contains(selection.anchorNode) && this.rich.contains(selection.focusNode)) {
      this.selection = selection.getRangeAt(0).cloneRange();
      for (const { button, command } of this.formatButtons) button.setAttribute("aria-pressed", String(
        command === "hiliteColor" ? this.doc.queryCommandValue("backColor") === "rgb(255, 240, 153)" : this.doc.queryCommandState(command)));
      if (this.colorIndicator) this.colorIndicator.style.backgroundColor = this.doc.queryCommandValue("foreColor") || "#252525";
    }
  }
  toggleColors() {
    if (this.colorsOpen) { this.hideColors(); return; }
    this.captureSelection();
    this.colorSelection = this.selection?.cloneRange();
    this.colorSourceSelection = [this.input.selectionStart, this.input.selectionEnd];
    this.swatches.empty(); this.shownColors = this.colors();
    this.shownColors.forEach(([name, color], index) => colorSwatch(this.swatches, name, color, index, () => this.applyColor(color)));
    this.colorsOpen = true; this.palette.style.display = "grid";
    this.colorButton.setAttribute("aria-expanded", "true"); this.positionToolbar();
    this.palette.querySelector("button").focus();
  }
  hideColors() {
    this.colorsOpen = false; this.palette.style.display = "none"; this.colorButton.setAttribute("aria-expanded", "false");
    if (this.sourceMode) { this.input.focus(); this.input.setSelectionRange(...this.colorSourceSelection); }
    else {
      this.rich.focus();
      if (this.colorSelection) { const selection = this.doc.getSelection(); selection.removeAllRanges(); selection.addRange(this.colorSelection); }
    }
  }
  resize(factor) {
    this.look.fontSize = Math.max(6, Math.min(200, this.look.fontSize * factor));
    this.rich.style.fontSize = `${this.look.fontSize}px`;
    this.position();
  }
  applyColor(color, record = true) {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return;
    this.hideColors();
    if (this.sourceMode) wrapSelection(this.input, `<span style="color:${color}">`, "</span>");
    else this.doc.execCommand("foreColor", false, color);
    this.captureSelection(); this.position();
    if (record) this.useColor(color);
  }
  markdown() {
    if (this.sourceMode) return this.input.value;
    return richToMarkdown(this.rich, this.doc);
  }
  positionToolbar() {
    if (!this.root?.isConnected) return;
    const bounds = (this.sourceMode ? this.input : this.stage).getBoundingClientRect();
    const selection = !this.sourceMode && this.selection && !this.selection.collapsed ? this.selection.getBoundingClientRect() : bounds;
    const width = this.toolbar.offsetWidth;
    this.toolbar.style.left = `${Math.max(8, Math.min(selection.x + selection.width / 2 - width / 2, this.doc.defaultView.innerWidth - width - 8))}px`;
    this.toolbar.style.top = `${Math.max(8, selection.top - this.toolbar.offsetHeight - 6)}px`;
    if (this.colorsOpen) {
      const button = this.colorButton.getBoundingClientRect();
      this.palette.style.left = `${Math.max(8, Math.min(button.left, this.doc.defaultView.innerWidth - this.palette.offsetWidth - 8))}px`;
      this.palette.style.top = `${Math.min(button.bottom + 6, this.doc.defaultView.innerHeight - this.palette.offsetHeight - 8)}px`;
    }
  }
  position() {
    if (!this.root?.isConnected) return;
    const state = this.view.excalidrawAPI.getAppState(), point = this.anchor(), zoom = state.zoom.value;
    const x = (point.x + state.scrollX) * zoom + state.offsetLeft;
    const y = (point.y + state.scrollY) * zoom + state.offsetTop;
    // Rich text sits exactly on the label; its background and minimum size hide the current rendering.
    Object.assign(this.stage.style, { left: `${x}px`, top: `${y}px`, transform: `translate(-50%, -50%) scale(${zoom})`,
      background: point.background || "transparent", minWidth: `${point.cover?.width || 0}px`, minHeight: `${point.cover?.height || 0}px` });
    // Markdown source stays at a readable size instead of canvas scale.
    const width = Math.max(160, Math.min(440, state.width - 24, Math.max(point.width || 0, 230) * zoom));
    this.input.style.width = `${width}px`;
    this.input.style.fontSize = `${Math.max(14, Math.min(30, 22 * zoom))}px`;
    this.input.style.height = "0px";
    this.input.style.height = `${Math.min(this.input.scrollHeight + 2, state.height * 0.6)}px`;
    const height = this.input.offsetHeight;
    this.input.style.left = `${Math.max(state.offsetLeft + 8, Math.min(x - width / 2, state.offsetLeft + state.width - width - 8))}px`;
    this.input.style.top = `${Math.max(state.offsetTop + 44, Math.min(y - height / 2, state.offsetTop + state.height - height - 8))}px`;
    this.positionToolbar();
  }
  close(save = false) {
    if (this.closed) return;
    this.closed = true;
    const value = save ? this.markdown() : "";
    this.unsubscribe?.(); this.root.ownerDocument.removeEventListener("pointerdown", this.outside, true);
    this.doc.removeEventListener("selectionchange", this.selectionChange); this.component.unload();
    this.app.keymap.popScope(this.scope); this.root.remove();
    if (save && value.trim()) this.submit(value, this.look.fontSize);
  }
}

module.exports = { MarkdownLabelEditor, renderMarkdownLabel, wrapSelection, richToMarkdown, modifiersMatch, resizeStep, colorSwatch, TEXT_COLORS };
