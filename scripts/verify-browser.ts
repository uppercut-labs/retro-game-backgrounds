// Run against `npm run dev`. Writes screenshots and a report to .local/browser-qa/.
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import type { Browser, ConsoleMessage, ElementHandle, Locator, Page } from "playwright-core";
import type { RetroGameBackgroundElement } from "../dist/element.js";
import type { SceneDefinition } from "../dist/scene.js";
import { launchChrome } from "./chrome.ts";

type SceneShot = Readonly<{ console: string; slug: string; camera: string; hash: string }>;
type MobileDimensions = Readonly<{
  scrollWidth: number;
  clientWidth: number;
  button: Readonly<{ width: number }>;
  error: string | null;
}>;
type MobileShot = MobileDimensions & Readonly<{ width: number; height: number; hash: string }>;
type QaReport = {
  defaultConsole?: string | undefined;
  scenes: SceneShot[];
  interaction: boolean;
  unknownScene: boolean;
  unknownConsole: boolean;
  switched: string[];
  restored: string[];
  reducedMotion: boolean;
  hiddenPaused: boolean;
  reconnect: boolean;
  mobile: MobileShot[];
};

let browser: Browser = await launchChrome();
let page: Page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
let errors: string[] = [];
let report: QaReport = {
  scenes: [],
  interaction: false,
  unknownScene: false,
  unknownConsole: false,
  switched: [],
  restored: [],
  reducedMotion: false,
  hiddenPaused: false,
  reconnect: false,
  mobile: [],
};
page.on("pageerror", (error: Error): void => {
  errors.push(error.message);
});
page.on("console", (message: ConsoleMessage): void => {
  if (message.type() === "error" && !/Backgrounds element:|WebGL context lost/.test(message.text())) {
    errors.push(message.text());
  }
});

function sha(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const baseUrl: string = process.env["BACKGROUNDS_URL"] ?? "http://127.0.0.1:5173/";
const world: Locator = page.locator("#world");

/** Waits until the background shows `look` with a drawn canvas and no error. */
async function settled(look: string): Promise<void> {
  await page.waitForFunction(
    (console: string): boolean => {
      const RetroGameBackground: CustomElementConstructor | undefined = customElements.get("retro-game-background");
      let found: Element | null = document.querySelector("#world");
      if (!RetroGameBackground || !(found instanceof RetroGameBackground)) return false;
      // The instanceof check above establishes that this is the background element.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- instanceof against the registered element class proves the type; the class itself cannot be imported into page code.
      let element: RetroGameBackgroundElement = found as RetroGameBackgroundElement;
      const canvas: HTMLCanvasElement | null | undefined = element.shadowRoot?.querySelector("canvas");
      return (
        canvas !== null &&
        canvas !== undefined &&
        canvas.width > 0 &&
        element.handle?.console === console &&
        !element.hasAttribute("data-error")
      );
    },
    look,
    { timeout: 30000 },
  );
  await page.waitForTimeout(150);
}

/** Runs `update`, then waits for the background to replace its canvas. */
async function newCanvas(update: () => Promise<unknown>): Promise<void> {
  await page.evaluate((): void => {
    window.__oldCanvas = document.querySelector("#world")?.shadowRoot?.querySelector("canvas");
  });
  await update();
  await page.waitForFunction(
    (): boolean => {
      let element: Element | null = document.querySelector("#world");
      let canvas: HTMLCanvasElement | null | undefined = element?.shadowRoot?.querySelector("canvas");
      return (
        element !== null &&
        canvas !== null &&
        canvas !== undefined &&
        canvas !== window.__oldCanvas &&
        canvas.width > 0 &&
        !element.hasAttribute("data-error")
      );
    },
    null,
    { timeout: 30000 },
  );
}

try {
  await mkdir(".local/browser-qa", { recursive: true });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await settled("dreamcast");
  report.defaultConsole = await world.evaluate((found: Element): string | undefined => {
    const RetroGameBackground: CustomElementConstructor | undefined = customElements.get("retro-game-background");
    if (!RetroGameBackground || !(found instanceof RetroGameBackground)) return undefined;
    // The instanceof check above establishes that this is the background element.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- instanceof against the registered element class proves the type; the class itself cannot be imported into page code.
    return (found as RetroGameBackgroundElement).handle?.console;
  });
  await page.getByRole("button", { name: /test the foreground/i }).click();
  report.interaction = (await page.locator("#proof-result").textContent())?.includes("clicked 1 time") ?? false;
  if (!report.interaction) throw new Error("Foreground button did not work");
  await page.selectOption("#motion", "still");
  await page.selectOption("#quality", "high");

  for (const look of ["dreamcast", "n64", "psx"]) {
    for (const slug of ["tape-terraces", "cassette-cathedral", "radio-observatory"]) {
      for (const camera of ["survey", "detail"]) {
        await page.selectOption("#console", look);
        if ((await world.getAttribute("scene")) !== slug || (await world.getAttribute("camera")) !== camera) {
          await newCanvas(async (): Promise<void> => {
            await page.selectOption("#scene", slug);
            await page.selectOption("#camera", camera);
          });
        }
        await settled(look);
        const screenshot: Buffer = await world.screenshot({ path: `.local/browser-qa/${look}-${slug}-${camera}.png` });
        const poster: string | undefined = await world.evaluate(
          (element: Element): string | undefined => element.shadowRoot?.querySelector("img")?.src,
        );
        const expected: unknown = await world.evaluate(async (element: Element, console: string): Promise<unknown> => {
          const scene: { readonly default: SceneDefinition } = await import(
            `/dist/scenes/generated/${element.getAttribute("scene")}.js`
          );
          return Object.entries(scene.default.posters ?? {}).find(
            ([key]: [string, string]): boolean => key === console,
          )?.[1];
        }, look);
        if (poster !== expected) throw new Error(`${look}/${slug} shows the wrong poster`);
        report.scenes.push({ console: look, slug, camera, hash: sha(screenshot) });
      }
    }
  }
  let hashes: Map<string, string[]> = new Map();
  for (const shot of report.scenes) {
    const key: string = `${shot.slug}/${shot.camera}`;
    hashes.set(key, [...(hashes.get(key) ?? []), shot.hash]);
  }
  for (const [key, list] of hashes) {
    if (new Set(list).size !== list.length) throw new Error(`${key} looks the same in two consoles`);
  }

  // Switching consoles keeps the same canvas and element.
  const hasCanvasBefore: boolean = await world.evaluate((element: Element): boolean => {
    window.__canvas = element.shadowRoot?.querySelector("canvas");
    return true;
  });
  for (const look of ["n64", "dreamcast"]) {
    await page.selectOption("#console", look);
    await settled(look);
    const isSameCanvas: boolean = await world.evaluate(
      (element: Element): boolean => element.shadowRoot?.querySelector("canvas") === window.__canvas,
    );
    if (!hasCanvasBefore || !isSameCanvas) throw new Error(`Switching to ${look} replaced the canvas`);
    report.switched.push(look);
  }

  await world.evaluate((element: Element): void => {
    element.setAttribute("scene", "does-not-exist");
  });
  await page.waitForFunction(
    (): boolean =>
      document.querySelector("#world")?.getAttribute("data-error")?.includes("Unknown retro game background scene") ??
      false,
  );
  report.unknownScene = true;
  await newCanvas((): Promise<void> =>
    world.evaluate((element: Element): void => {
      element.setAttribute("scene", "radio-observatory");
    }),
  );
  await world.evaluate((element: Element): void => {
    element.setAttribute("console", "saturn");
  });
  await page.waitForFunction(
    (): boolean => document.querySelector("#world")?.getAttribute("data-error")?.includes("Unknown console") ?? false,
  );
  report.unknownConsole = true;
  await page.selectOption("#console", "n64");
  await world.evaluate((element: Element): void => {
    element.setAttribute("console", "n64");
  });
  await settled("n64");

  for (const look of ["n64", "dreamcast", "psx"]) {
    await page.selectOption("#console", look);
    await settled(look);
    const wasContextLost: boolean = await world.evaluate((element: Element): boolean => {
      let canvas: HTMLCanvasElement | null | undefined = element.shadowRoot?.querySelector("canvas");
      if (!canvas) throw new Error("The background has no canvas");
      let extension: WEBGL_lose_context | null | undefined = (
        canvas.getContext("webgl2") ?? canvas.getContext("webgl")
      )?.getExtension("WEBGL_lose_context");
      if (extension) {
        window.__lostContext = extension;
        extension.loseContext();
      }
      return Boolean(extension);
    });
    if (!wasContextLost) throw new Error(`Chrome did not expose WEBGL_lose_context for ${look}`);
    await page.waitForFunction((): boolean => {
      let element: Element | null = document.querySelector("#world");
      return (
        element?.getAttribute("data-error") === "WebGL context lost" &&
        element.shadowRoot?.querySelector("img")?.style.display === "block"
      );
    });
    await page.evaluate((): void => {
      if (!window.__lostContext) throw new Error("No lost WebGL context to restore");
      window.__lostContext.restoreContext();
    });
    await page.waitForFunction((): boolean => {
      let element: Element | null = document.querySelector("#world");
      return (
        !element?.hasAttribute("data-error") && element?.shadowRoot?.querySelector("img")?.style.display === "none"
      );
    });
    report.restored.push(look);
  }

  await page.selectOption("#console", "dreamcast");
  await page.selectOption("#motion", "ambient");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(250);
  const first: string = sha(await world.screenshot());
  await page.waitForTimeout(400);
  report.reducedMotion = first === sha(await world.screenshot());
  if (!report.reducedMotion) throw new Error("Reduced-motion scene kept animating");

  const mobileViewports: readonly (readonly [number, number])[] = [
    [390, 844],
    [412, 915],
  ];
  for (const [width, height] of mobileViewports) {
    await page.setViewportSize({ width, height });
    const screenshot: Buffer = await page.screenshot({ path: `.local/browser-qa/mobile-${width}.png`, fullPage: true });
    const dimensions: MobileDimensions = await page.evaluate((): MobileDimensions => {
      let button: Element | null = document.querySelector("#proof");
      let background: Element | null = document.querySelector("#world");
      if (!button || !background) throw new Error("The demo page is missing #proof or #world");
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        button: button.getBoundingClientRect().toJSON(),
        error: background.getAttribute("data-error"),
      };
    });
    if (dimensions.scrollWidth > dimensions.clientWidth || dimensions.error || dimensions.button.width < 100) {
      throw new Error(`Mobile layout failed at ${width}: ${JSON.stringify(dimensions)}`);
    }
    report.mobile.push({ width, height, hash: sha(screenshot), ...dimensions });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate((): void => {
    const original: (callback: FrameRequestCallback) => number = window.requestAnimationFrame.bind(window);
    window.__rafCalls = 0;
    window.requestAnimationFrame = (callback: FrameRequestCallback): number => {
      window.__rafCalls = (window.__rafCalls ?? 0) + 1;
      return original(callback);
    };
  });
  await page.waitForTimeout(120);
  await page.evaluate((): void => {
    Object.defineProperty(document, "hidden", { configurable: true, get: (): boolean => true });
    document.dispatchEvent(new Event("visibilitychange"));
    window.__hiddenStart = window.__rafCalls;
  });
  await page.waitForTimeout(200);
  report.hiddenPaused = await page.evaluate((): boolean => window.__rafCalls === window.__hiddenStart);
  if (!report.hiddenPaused) throw new Error("Hidden page kept scheduling animation frames");
  await page.evaluate((): void => {
    Object.defineProperty(document, "hidden", { configurable: true, get: (): boolean => false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(100);
  if (!(await page.evaluate((): boolean => (window.__rafCalls ?? 0) > (window.__hiddenStart ?? 0)))) {
    throw new Error("Visible page did not resume animation");
  }

  let handle: ElementHandle<HTMLElement | SVGElement> = await world.elementHandle();
  await handle.evaluate((element: Element): void => {
    element.remove();
  });
  if (!(await handle.evaluate((element: Element): boolean => !element.shadowRoot?.querySelector("canvas")))) {
    throw new Error("Disconnected element kept its canvas");
  }
  await page.evaluate((element: HTMLElement | SVGElement): void => {
    document.body.prepend(element);
  }, handle);
  await page.waitForFunction(
    (): boolean => (document.querySelector("#world")?.shadowRoot?.querySelector("canvas")?.width ?? 0) > 0,
  );
  report.reconnect = true;
  if (errors.length) throw new Error(`Browser errors: ${errors.join(" | ")}`);
} finally {
  await writeFile(".local/browser-qa/report.json", JSON.stringify({ ...report, errors }, null, 2));
  await browser.close();
}
console.log(
  JSON.stringify(
    {
      defaultConsole: report.defaultConsole,
      scenes: report.scenes.length,
      interaction: report.interaction,
      unknownScene: report.unknownScene,
      unknownConsole: report.unknownConsole,
      switched: report.switched,
      restored: report.restored,
      reducedMotion: report.reducedMotion,
      hiddenPaused: report.hiddenPaused,
      reconnect: report.reconnect,
      mobile: report.mobile.map(({ width, height }: MobileShot): readonly [number, number] => [width, height]),
      errors,
    },
    null,
    2,
  ),
);
