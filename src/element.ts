import { sceneLoaders } from "./catalog.js";
import { defaultConsole, isConsole } from "./consoles.js";
import type { Console } from "./consoles.js";
import { createBackground, errorEvent, isMotion, isQuality, restoredEvent } from "./runtime.js";
import type { BackgroundHandle, MotionMode, QualityMode } from "./runtime.js";
import type { SceneDefinition } from "./scene.js";

export const tagName: "retro-game-background" = "retro-game-background";

/**
 * `<retro-game-background scene="tape-terraces" console="dreamcast">` renders a built-in scene.
 * It accepts `scene`, `console`, `camera`, `motion` and `quality`, reports problems through a
 * `data-error` attribute and a `retro-game-background-error` event, and clears them on
 * `retro-game-background-restored`.
 */
export class RetroGameBackgroundElement extends HTMLElement {
  static get observedAttributes(): string[] {
    return ["scene", "console", "camera", "motion", "quality"];
  }

  private readonly container: HTMLDivElement;
  private background: BackgroundHandle | undefined = undefined;
  private generation: number = 0;

  constructor() {
    super();
    let root: ShadowRoot = this.attachShadow({ mode: "open" });
    let style: HTMLStyleElement = document.createElement("style");
    style.textContent =
      ":host{display:block;position:relative;overflow:hidden;pointer-events:none}div{position:absolute;inset:0}";
    this.container = document.createElement("div");
    this.container.setAttribute("aria-hidden", "true");
    this.container.addEventListener(errorEvent, (event: Event): void => {
      if (event instanceof CustomEvent && event.detail instanceof Error) {
        this.setAttribute("data-error", event.detail.message);
      }
    });
    this.container.addEventListener(restoredEvent, (): void => this.removeAttribute("data-error"));
    root.append(style, this.container);
  }

  /** The live background, once the scene has loaded. */
  get handle(): BackgroundHandle | undefined {
    return this.background;
  }

  connectedCallback(): void {
    this.startLoad();
  }

  disconnectedCallback(): void {
    this.generation++;
    this.background?.dispose();
    this.background = undefined;
  }

  attributeChangedCallback(name: string): void {
    if (!this.isConnected) return;
    if (this.background && (name === "motion" || name === "quality" || name === "console")) {
      try {
        if (name === "motion") this.background.setMotion(this.motionAttribute());
        else if (name === "quality") this.background.setQuality(this.qualityAttribute());
        else this.background.setConsole(this.consoleAttribute());
        if (this.background.state !== "fallback") this.removeAttribute("data-error");
      } catch (error: unknown) {
        this.report(error instanceof Error ? error : new Error(String(error)));
      }
      return;
    }
    this.startLoad();
  }

  private motionAttribute(): MotionMode {
    const value: string = this.getAttribute("motion") ?? "ambient";
    if (!isMotion(value)) throw new Error(`Unknown motion mode: ${value}`);
    return value;
  }

  private qualityAttribute(): QualityMode {
    const value: string = this.getAttribute("quality") ?? "auto";
    if (!isQuality(value)) throw new Error(`Unknown quality mode: ${value}`);
    return value;
  }

  private consoleAttribute(): Console {
    const value: string = this.getAttribute("console") ?? defaultConsole;
    if (!isConsole(value)) throw new Error(`Unknown console: ${value}. Use dreamcast, n64 or psx`);
    return value;
  }

  /** Runs load() and reports anything that escapes it, so the Promise never floats. */
  private startLoad(): void {
    this.load().catch((error: unknown): void => {
      this.report(error instanceof Error ? error : new Error(String(error)));
    });
  }

  private async load(): Promise<void> {
    const generation: number = ++this.generation;
    this.background?.dispose();
    this.background = undefined;
    const slug: string | null = this.getAttribute("scene");
    if (!slug || !Object.hasOwn(sceneLoaders, slug)) {
      this.report(new Error(`Unknown retro game background scene: ${slug ?? "(missing)"}`));
      return;
    }
    const motion: string = this.getAttribute("motion") ?? "ambient";
    const quality: string = this.getAttribute("quality") ?? "auto";
    const camera: string = this.getAttribute("camera") ?? "survey";
    if (!isMotion(motion)) {
      this.report(new Error(`Unknown motion mode: ${motion}`));
      return;
    }
    if (!isQuality(quality)) {
      this.report(new Error(`Unknown quality mode: ${quality}`));
      return;
    }
    if (camera !== "survey" && camera !== "detail") {
      this.report(new Error(`Unknown camera: ${camera}`));
      return;
    }
    try {
      const look: Console = this.consoleAttribute();
      const loadScene: (() => Promise<SceneDefinition>) | undefined = sceneLoaders[slug];
      if (loadScene === undefined) throw new Error(`Unknown retro game background scene: ${slug}`);
      const scene: SceneDefinition = await loadScene();
      if (!this.isConnected || generation !== this.generation) return;
      this.removeAttribute("data-error");
      this.background = createBackground({
        element: this.container,
        scene,
        console: look,
        motion,
        quality,
        camera,
      });
    } catch (error: unknown) {
      if (generation === this.generation) this.report(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private report(error: Error): void {
    this.setAttribute("data-error", error.message);
    this.dispatchEvent(new CustomEvent(errorEvent, { detail: error, bubbles: true, composed: true }));
    console.error("Retro Game Backgrounds element:", error);
  }
}

if (!customElements.get(tagName)) {
  customElements.define(tagName, RetroGameBackgroundElement);
}

declare global {
  interface HTMLElementTagNameMap {
    "retro-game-background": RetroGameBackgroundElement;
  }
}
