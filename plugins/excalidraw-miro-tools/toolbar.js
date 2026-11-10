const { setIcon, Notice } = require("obsidian");

class DrawingToolbar {
  constructor(controller) {
    this.controller = controller;
    const root = controller.view.containerEl;
    this.style = root.createEl("style");
    this.style.textContent = `
      .excalidraw .App-toolbar .miro-toolstrip-host { display:flex; flex-wrap:wrap; align-items:center; justify-content:center; width:max-content; max-width:var(--miro-toolbar-width); }
      .miro-top-tools { display:flex; align-items:center; gap:4px; border-left:1px solid var(--default-border-color,var(--background-modifier-border)); padding-left:8px; margin-left:4px; flex-shrink:0; }
      .miro-top-tools button { flex:none; width:2rem; height:2rem; padding:5px; border:0; border-radius:6px; background:transparent; color:var(--icon-fill-color,var(--text-normal)); box-shadow:none; }
      .miro-top-tools button:hover:enabled { background:var(--button-hover-bg,var(--background-modifier-hover)); }
      .miro-top-tools button:disabled { opacity:.35; }
      .miro-top-tools svg { width:16px; height:16px; stroke-width:1.5; }
    `;
    this.observer = new controller.win.MutationObserver(() => this.mount());
    this.observer.observe(root, { childList: true, subtree: true });
    this.mount();
  }
  mount() {
    const c = this.controller;
    const stack = c.view.containerEl.querySelector('[data-testid="toolbar-selection"]')?.parentElement?.parentElement;
    if (!stack || stack === this.stack && this.group?.isConnected) return;
    this.stack?.classList.remove("miro-toolstrip-host"); this.group?.remove();
    this.stack = stack; stack.classList.add("miro-toolstrip-host");
    this.group = stack.createDiv({ cls: "miro-top-tools", attr: { role: "group", "aria-label": "Markdown drawing tools" } });
    this.buttons = [];
    for (const [id, icon, title, action] of [
      ["shape", "square-pen", "마크다운 도형 추가", () => c.addMarkdownShape()],
      ["label", "text-cursor-input", "마크다운 라벨 편집 (Cmd+Shift+L)", () => c.openSelectedMarkdown()],
      ["card", "sticky-note", "마크다운 카드 추가 (Cmd+Shift+M)", () => {
        c.plugin.app.workspace.setActiveLeaf(c.view.leaf, { focus: true });
        c.plugin.app.commands.executeCommandById("obsidian-excalidraw-plugin:universal-card");
      }],
    ]) {
      const button = this.group.createEl("button", { attr: { type: "button", title, "aria-label": title, "data-miro-tool": id } });
      setIcon(button, icon); button.addEventListener("pointerdown", event => event.stopPropagation());
      button.addEventListener("click", event => {
        event.stopPropagation();
        Promise.resolve(action()).catch(error => { console.error(error); new Notice("Could not open Markdown drawing tool."); });
      });
      this.buttons.push({ id, button });
    }
    this.update();
  }
  update() {
    if (!this.group?.isConnected) return;
    const c = this.controller, state = c.api.getAppState();
    const unavailable = state.viewModeEnabled || state.isLoading || state.editingTextElement || state.activeEmbeddable?.state === "active";
    for (const { id, button } of this.buttons) button.disabled = !!unavailable || id === "label" && !c.markdownTarget();
    this.stack.style.setProperty("--miro-toolbar-width", `${Math.max(150, state.width - 48)}px`);
  }
  dispose() {
    this.observer.disconnect(); this.group?.remove(); this.style.remove();
    this.stack?.classList.remove("miro-toolstrip-host"); this.stack?.style.removeProperty("--miro-toolbar-width");
  }
}

module.exports = { DrawingToolbar };
