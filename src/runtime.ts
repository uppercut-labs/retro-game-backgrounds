import * as THREE from "three";
import { assertNever } from "./assert-never.js";
import { makeCompositeMaterial } from "./composite.js";
import { consoleName, defaultConsole, parseConsole } from "./consoles.js";
import type { Console } from "./consoles.js";
import { Kit } from "./kit.js";
import type { CameraPath, SceneDefinition, ScenePalette, Vec2, Vec3 } from "./scene.js";

export type MotionMode = "ambient" | "fixed" | "cinematic" | "still";
export type QualityMode = "auto" | "high" | "low";
export type CameraShot = "survey" | "detail";
export type BackgroundState = "running" | "paused" | "fallback" | "disposed";

export type BackgroundOptions = {
  /** Host element or CSS selector. Defaults to `document.body`, which gets a fixed full-page background. */
  readonly element?: HTMLElement | string;
  readonly scene: SceneDefinition;
  /** Console look. Defaults to `"dreamcast"`. */
  readonly console?: Console;
  readonly motion?: MotionMode;
  readonly quality?: QualityMode;
  readonly camera?: CameraShot;
  readonly speed?: number;
};

export interface BackgroundHandle {
  readonly state: BackgroundState;
  readonly console: Console;
  readonly canvas: HTMLCanvasElement;
  setConsole(console: Console): void;
  setMotion(mode: MotionMode): void;
  setQuality(mode: QualityMode): void;
  dispose(): void;
}

/** Event names dispatched on the host element. Both bubble and cross shadow roots. */
export const errorEvent: "retro-game-background-error" = "retro-game-background-error";
export const restoredEvent: "retro-game-background-restored" = "retro-game-background-restored";

const motionModes: readonly MotionMode[] = ["ambient", "fixed", "cinematic", "still"];
const qualityModes: readonly QualityMode[] = ["auto", "high", "low"];
let activeHosts: WeakMap<HTMLElement, Background> = new WeakMap<HTMLElement, Background>();

export function isMotion(value: string): value is MotionMode {
  return motionModes.some((mode: MotionMode): boolean => mode === value);
}
export function isQuality(value: string): value is QualityMode {
  return qualityModes.some((mode: QualityMode): boolean => mode === value);
}

function resolveElement(element: HTMLElement | string | undefined): HTMLElement {
  if (element === undefined) return document.body;
  if (typeof element === "string") {
    let match: Element | null = document.querySelector(element);
    if (!(match instanceof HTMLElement)) throw new Error(`Background element not found: ${element}`);
    return match;
  }
  if (!(element instanceof HTMLElement)) throw new Error("Background element must be an HTMLElement or CSS selector");
  return element;
}

function posterFor(scene: SceneDefinition, console: Console): string {
  const poster: string | undefined = scene.posters?.[console] ?? scene.poster;
  if (poster) return poster;
  const colors: ScenePalette = scene.palette;
  const title: string = scene.title.replace(
    /[&<>"']/g,
    (character: string): string =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[character] ?? character,
  );
  const svg: string = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${colors.sky}"/><stop offset="1" stop-color="${colors.body}"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><path d="M0 290 110 215 205 260 320 175 430 250 535 190 640 245V360H0Z" fill="${colors.stone}"/><path d="M0 325 140 265 250 310 370 238 505 295 640 260" fill="none" stroke="${colors.accent}" stroke-width="5"/><circle cx="505" cy="105" r="36" fill="${colors.light}"/><text x="26" y="330" fill="${colors.light}" font-family="monospace" font-size="24">${title}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function renderSize(width: number, height: number, pixels: number, maxDimension: number): readonly [number, number] {
  const aspect: number = width / Math.max(height, 1);
  const rawWidth: number = Math.sqrt(pixels * aspect);
  const rawHeight: number = rawWidth / aspect;
  const scale: number = Math.min(1, maxDimension / rawWidth, maxDimension / rawHeight);
  return [Math.max(1, Math.round(rawWidth * scale)), Math.max(1, Math.round(rawHeight * scale))];
}

type RenderSizes = {
  readonly world: readonly [number, number];
  readonly canvas: readonly [number, number];
};

/**
 * World target and output canvas sizes for each console. PSX honors a scene's authored
 * internal size; N64 renders a small world and resamples it to a larger canvas.
 */
function renderSizes(
  console: Console,
  quality: QualityMode,
  isLowered: boolean,
  scene: SceneDefinition,
  width: number,
  height: number,
): RenderSizes {
  switch (console) {
    case "psx": {
      const authored: Vec2 | undefined = scene.presentation?.internal_size;
      const authoredPixels: number = authored ? authored[0] * authored[1] : 384 * 216;
      const pixels: number = isLowered
        ? 320 * 180
        : quality === "high"
          ? authoredPixels
          : Math.min(authoredPixels, 640 * 360);
      const size: readonly [number, number] = renderSize(width, height, pixels, 960);
      return { world: size, canvas: size };
    }
    case "n64": {
      const outputPixels: number = isLowered ? 640 * 360 : quality === "high" ? 1920 * 1080 : 960 * 540;
      return {
        world: renderSize(width, height, isLowered ? 256 * 144 : 320 * 180, 320),
        canvas: renderSize(width, height, outputPixels, quality === "high" ? 1920 : 960),
      };
    }
    case "dreamcast": {
      const size: readonly [number, number] = renderSize(width, height, isLowered ? 320 * 180 : 640 * 360, 640);
      return { world: size, canvas: size };
    }
    default:
      return assertNever(console);
  }
}

function renderTarget(): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, {
    magFilter: THREE.NearestFilter,
    minFilter: THREE.NearestFilter,
    depthBuffer: true,
  });
}

function interpolate(a: Vec3, b: Vec3, amount: number): THREE.Vector3 {
  return new THREE.Vector3(...a).lerp(new THREE.Vector3(...b), amount);
}

function cameraAmount(mode: MotionMode, seconds: number, speed: number): number {
  switch (mode) {
    case "fixed":
    case "still":
      return 0;
    case "ambient":
      return 0.5 - 0.5 * Math.cos((seconds * speed * Math.PI) / 20);
    case "cinematic": {
      const frame: number = (((seconds * speed) % 8) + 8) % 8;
      const u: number = frame / 8;
      return u * u * (3 - 2 * u);
    }
    default:
      return assertNever(mode);
  }
}

class Background implements BackgroundHandle {
  readonly canvas: HTMLCanvasElement = document.createElement("canvas");
  private readonly host: HTMLElement;
  private readonly wrapper: HTMLDivElement = document.createElement("div");
  private readonly poster: HTMLImageElement = document.createElement("img");
  private readonly camera: THREE.PerspectiveCamera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 300);
  private compositionCamera: THREE.Camera = this.camera;
  private readonly compositeScene: THREE.Scene = new THREE.Scene();
  private readonly compositeCamera: THREE.OrthographicCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private compositeMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | undefined = undefined;
  private compositeMaterial: THREE.ShaderMaterial | undefined = undefined;
  private readonly reducedMotion: MediaQueryList = window.matchMedia("(prefers-reduced-motion: reduce)");
  private readonly resizeObserver: ResizeObserver;
  private readonly intersectionObserver?: IntersectionObserver;
  private kit: Kit;
  private readonly definition: SceneDefinition;
  private renderer?: THREE.WebGLRenderer;
  private target: THREE.WebGLRenderTarget | undefined = undefined;
  private look: Console;
  private mode: MotionMode;
  private quality: QualityMode;
  private isAutoLow: boolean = false;
  private readonly shot: CameraShot;
  private readonly speed: number;
  private readonly originalPosition: string;
  private hasChangedPosition: boolean = false;
  private isVisible: boolean = true;
  private isContextLost: boolean = false;
  private frameId: number = 0;
  private lastFrame: number = 0;
  private elapsed: number = 0;
  private slowFrames: number = 0;
  private currentState: BackgroundState = "paused";

  get state(): BackgroundState {
    return this.currentState;
  }
  get console(): Console {
    return this.look;
  }

  constructor(options: BackgroundOptions) {
    if (!options.scene || typeof options.scene.build !== "function") throw new Error("A valid scene is required");
    this.definition = options.scene;
    this.look = parseConsole(options.console ?? defaultConsole);
    this.mode = options.motion ?? "ambient";
    this.quality = options.quality ?? "auto";
    if (!isMotion(this.mode)) throw new Error(`Unknown motion mode: ${String(this.mode)}`);
    if (!isQuality(this.quality)) throw new Error(`Unknown quality mode: ${String(this.quality)}`);
    this.shot = options.camera ?? "survey";
    if (!options.scene.cameras[this.shot]) throw new Error(`Unknown camera: ${this.shot}`);
    this.speed = options.speed ?? 1;
    if (!Number.isFinite(this.speed) || this.speed <= 0) throw new Error("Background speed must be positive");
    this.host = resolveElement(options.element);
    this.originalPosition = this.host.style.position;
    if (this.host !== document.body && getComputedStyle(this.host).position === "static") {
      this.host.style.position = "relative";
      this.hasChangedPosition = true;
    }
    this.wrapper.style.cssText =
      this.host === document.body
        ? "position:fixed;inset:0;z-index:-1;overflow:hidden;pointer-events:none;"
        : "position:absolute;inset:0;z-index:0;overflow:hidden;pointer-events:none;";
    this.wrapper.setAttribute("aria-hidden", "true");
    this.canvas.style.cssText = "display:block;width:100%;height:100%;pointer-events:none;";
    this.canvas.setAttribute("aria-hidden", "true");
    this.poster.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:none;pointer-events:none;";
    this.poster.alt = "";
    this.applyLook();
    this.wrapper.append(this.canvas, this.poster);
    this.host.prepend(this.wrapper);
    this.kit = this.makeKit();
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: "low-power" });
      this.renderer.setPixelRatio(1);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.target = renderTarget();
      this.replaceComposite();
    } catch (error: unknown) {
      this.showFallback(error);
    }
    if (this.renderer) {
      try {
        options.scene.build(this.kit);
      } catch (error: unknown) {
        this.kit.dispose();
        this.target?.dispose();
        this.disposeComposite();
        this.renderer.dispose();
        this.wrapper.remove();
        if (this.hasChangedPosition) this.host.style.position = this.originalPosition;
        throw error;
      }
    }
    this.resizeObserver = new ResizeObserver((): void => this.resize());
    this.resizeObserver.observe(this.host);
    if (typeof IntersectionObserver !== "undefined") {
      this.intersectionObserver = new IntersectionObserver((entries: IntersectionObserverEntry[]): void => {
        this.isVisible = entries[0]?.isIntersecting ?? false;
        this.schedule();
      });
      this.intersectionObserver.observe(this.host);
    }
    this.reducedMotion.addEventListener("change", this.onVisibility);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.canvas.addEventListener("webglcontextlost", this.onContextLost);
    this.canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    this.resize();
    this.schedule();
  }

  /** N64 output is smoothly resampled; the other looks keep hard pixel edges. */
  private applyLook(): void {
    this.canvas.style.imageRendering = this.look === "n64" ? "auto" : "pixelated";
    this.poster.src = posterFor(this.definition, this.look);
  }

  private makeKit(): Kit {
    let kit: Kit = new Kit(
      this.look,
      this.definition,
      (): void => {
        if (this.kit === kit && this.currentState === "paused" && this.isVisible && !document.hidden) this.draw();
      },
      (error: unknown): void => {
        if (this.kit === kit && this.currentState !== "disposed") this.showFallback(error);
      },
    );
    return kit;
  }

  private replaceComposite(): void {
    if (!this.target) return;
    this.compositeMaterial?.dispose();
    this.compositeMaterial = makeCompositeMaterial(
      this.look,
      this.target.texture,
      this.definition.presentation?.composite === "clean",
    );
    if (this.compositeMesh) {
      this.compositeMesh.material = this.compositeMaterial;
    } else {
      this.compositeMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMaterial);
      this.compositeScene.add(this.compositeMesh);
    }
  }

  private disposeComposite(): void {
    if (this.compositeMesh) {
      this.compositeMesh.geometry.dispose();
      this.compositeScene.remove(this.compositeMesh);
      this.compositeMesh = undefined;
    }
    this.compositeMaterial?.dispose();
    this.compositeMaterial = undefined;
  }

  private showFallback(error: unknown): void {
    this.currentState = "fallback";
    this.poster.style.display = "block";
    const detail: Error = error instanceof Error ? error : new Error(String(error));
    this.host.dispatchEvent(new CustomEvent(errorEvent, { detail, bubbles: true, composed: true }));
    console.error(`Retro Game Backgrounds could not render this scene in the ${consoleName(this.look)} look:`, detail);
  }

  private leaveFallback(): void {
    const wasFallback: boolean = this.currentState === "fallback";
    this.poster.style.display = "none";
    this.currentState = "paused";
    if (wasFallback) this.host.dispatchEvent(new CustomEvent(restoredEvent, { bubbles: true, composed: true }));
  }

  private readonly onVisibility = (): void => {
    this.schedule();
  };
  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.isContextLost = true;
    this.kit.dispose();
    this.target?.dispose();
    this.target = undefined;
    this.disposeComposite();
    this.showFallback(new Error("WebGL context lost"));
    this.schedule();
  };
  private readonly onContextRestored = (): void => {
    this.isContextLost = false;
    this.rebuild();
  };

  /** Build a fresh kit and composite for the current look, then resume rendering. */
  private rebuild(): void {
    let kit: Kit = this.makeKit();
    try {
      this.definition.build(kit);
    } catch (error: unknown) {
      kit.dispose();
      this.showFallback(error);
      return;
    }
    this.kit.dispose();
    this.kit = kit;
    if (!this.target) this.target = renderTarget();
    this.replaceComposite();
    this.leaveFallback();
    this.resize();
    this.schedule();
  }

  private resize(): void {
    if (!this.renderer || !this.target || this.currentState === "disposed") return;
    const width: number = this.host === document.body ? window.innerWidth : this.host.clientWidth;
    const height: number = this.host === document.body ? window.innerHeight : this.host.clientHeight;
    if (width < 1 || height < 1) return;
    const isLowered: boolean = this.quality === "low" || (this.quality === "auto" && this.isAutoLow);
    const { world, canvas }: RenderSizes = renderSizes(
      this.look,
      this.quality,
      isLowered,
      this.definition,
      width,
      height,
    );
    this.renderer.setSize(canvas[0], canvas[1], false);
    this.target.setSize(world[0], world[1]);
    this.camera.aspect = world[0] / world[1];
    this.camera.updateProjectionMatrix();
    if (this.mode === "still" || this.reducedMotion.matches) this.draw();
  }

  private updateCamera(path: CameraPath, amount: number): void {
    const eased: number = amount * amount * (3 - 2 * amount);
    if (path.projection === "orthogonal") {
      const height: number = path.size ?? 30;
      const width: number = height * this.camera.aspect;
      let active: THREE.OrthographicCamera;
      if (this.compositionCamera instanceof THREE.OrthographicCamera) {
        active = this.compositionCamera;
      } else {
        active = new THREE.OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, 0.1, 300);
        this.compositionCamera = active;
      }
      active.left = -width / 2;
      active.right = width / 2;
      active.top = height / 2;
      active.bottom = -height / 2;
      active.position.copy(interpolate(path.from, path.to, eased));
      active.lookAt(interpolate(path.target_from, path.target_to, eased));
      active.updateProjectionMatrix();
    } else {
      this.compositionCamera = this.camera;
      this.camera.position.copy(interpolate(path.from, path.to, eased));
      this.camera.lookAt(interpolate(path.target_from, path.target_to, eased));
      this.camera.fov = path.fov ?? 50;
      this.camera.updateProjectionMatrix();
    }
  }

  private draw(): void {
    if (
      !this.renderer ||
      !this.target ||
      !this.compositeMaterial ||
      this.isContextLost ||
      this.currentState === "disposed"
    )
      return;
    const mode: MotionMode = this.reducedMotion.matches ? "still" : this.mode;
    const seconds: number = mode === "still" ? 0 : this.elapsed;
    const amount: number = cameraAmount(mode, seconds, this.speed);
    this.updateCamera(this.definition.cameras[this.shot], amount);
    this.kit.sky?.position.copy(this.compositionCamera.position);
    this.kit.setTime(seconds);
    try {
      this.renderer.setRenderTarget(this.target);
      this.renderer.render(this.kit.scene, this.compositionCamera);
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.compositeScene, this.compositeCamera);
    } catch (error: unknown) {
      this.showFallback(error);
    }
  }

  private readonly tick = (now: number): void => {
    this.frameId = 0;
    if (!this.canRun()) {
      this.schedule();
      return;
    }
    const previous: number = this.lastFrame;
    const delta: number = previous ? Math.min(100, now - previous) : 0;
    const cap: number = this.quality === "low" || this.isAutoLow ? 30 : 60;
    if (previous && delta < 1000 / cap - 1) {
      this.frameId = requestAnimationFrame(this.tick);
      return;
    }
    this.lastFrame = now;
    this.elapsed += delta / 1000;
    if (this.quality === "auto" && !this.isAutoLow && delta > 45) {
      this.slowFrames++;
      if (this.slowFrames >= 20) {
        this.isAutoLow = true;
        this.resize();
      }
    } else if (delta < 35) {
      this.slowFrames = 0;
    }
    this.draw();
    this.frameId = requestAnimationFrame(this.tick);
  };

  private canRun(): boolean {
    return Boolean(
      this.renderer &&
      !this.isContextLost &&
      this.isVisible &&
      !document.hidden &&
      !this.reducedMotion.matches &&
      this.mode !== "still" &&
      this.currentState !== "disposed" &&
      this.currentState !== "fallback",
    );
  }

  private schedule(): void {
    if (this.frameId) {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
    }
    if (this.currentState === "disposed" || this.currentState === "fallback") return;
    if (this.canRun()) {
      this.currentState = "running";
      this.lastFrame = 0;
      this.frameId = requestAnimationFrame(this.tick);
    } else {
      this.currentState = "paused";
      if (this.renderer && !this.isContextLost && this.isVisible && !document.hidden) this.draw();
    }
  }

  setConsole(console: Console): void {
    if (this.currentState === "disposed") throw new Error("Background is disposed");
    const next: Console = parseConsole(console);
    if (next === this.look) return;
    this.look = next;
    this.applyLook();
    // Without a live context the poster is all that can change; a restore rebuilds in the new look.
    if (!this.renderer || this.isContextLost) return;
    this.rebuild();
  }

  setMotion(mode: MotionMode): void {
    if (this.currentState === "disposed") throw new Error("Background is disposed");
    if (!isMotion(mode)) throw new Error(`Unknown motion mode: ${String(mode)}`);
    this.mode = mode;
    this.schedule();
  }

  setQuality(mode: QualityMode): void {
    if (this.currentState === "disposed") throw new Error("Background is disposed");
    if (!isQuality(mode)) throw new Error(`Unknown quality mode: ${String(mode)}`);
    this.quality = mode;
    this.isAutoLow = false;
    this.resize();
    this.schedule();
  }

  dispose(): void {
    if (this.currentState === "disposed") return;
    this.currentState = "disposed";
    if (activeHosts.get(this.host) === this) activeHosts.delete(this.host);
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.resizeObserver.disconnect();
    this.intersectionObserver?.disconnect();
    this.reducedMotion.removeEventListener("change", this.onVisibility);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.kit.dispose();
    this.target?.dispose();
    this.disposeComposite();
    this.renderer?.dispose();
    this.wrapper.remove();
    if (this.hasChangedPosition) this.host.style.position = this.originalPosition;
  }
}

/** Render a scene behind the host element. Call `dispose()` when the host is removed. */
export function createBackground(options: BackgroundOptions): BackgroundHandle {
  let host: HTMLElement = resolveElement(options.element);
  if (activeHosts.has(host)) throw new Error("Background element already has an active scene");
  let background: Background = new Background({ ...options, element: host });
  activeHosts.set(host, background);
  return background;
}
