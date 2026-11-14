// Run against `npm run dev`, then `npm run sync`. Rewrites src/posters/<console>/<scene>.webp.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { OutputInfo } from "sharp";
import type { Browser, ConsoleMessage, Page } from "playwright-core";
import type { RetroGameBackgroundElement } from "../dist/element.js";
import { launchChrome } from "./chrome.ts";

type PosterReport = Readonly<{ console: string; slug: string; colors: number; bytes: number }>;
type PosterTarget = Readonly<{ console: string; scene: string; needsReload: boolean }>;

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((slug: unknown): boolean => typeof slug === "string");
}

const sceneIds: unknown = JSON.parse(await readFile(new URL("../scene-ids.json", import.meta.url), "utf8"));
if (!isStringList(sceneIds)) {
  throw new Error("scene-ids.json must be a list of scene IDs");
}
const slugs: readonly string[] = sceneIds;
const only: readonly string[] | undefined = process.argv[2]?.split(",");
const looks: readonly string[] = only ?? ["dreamcast", "n64", "psx"];
const baseUrl: string = process.env["BACKGROUNDS_URL"] ?? "http://127.0.0.1:5173/";
let browser: Browser = await launchChrome();
let errors: string[] = [];
let report: PosterReport[] = [];
try {
  for (const look of looks) {
    let page: Page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    page.on("console", (message: ConsoleMessage): void => {
      if (message.type() === "error") errors.push(`${look}: ${message.text()}`);
    });
    page.on("pageerror", (error: Error): void => {
      errors.push(`${look}: ${error.message}`);
    });
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.addStyleTag({ content: ".veil,.shell{opacity:0!important;pointer-events:none!important}" });
    await page.selectOption("#console", look);
    await page.selectOption("#motion", "still");
    await page.selectOption("#quality", "high");
    await page.selectOption("#camera", "survey");
    const path: string = join("src", "posters", look);
    await mkdir(path, { recursive: true });
    for (const slug of slugs) {
      await page.evaluate((): void => {
        window.__oldCanvas = document.querySelector("#world")?.shadowRoot?.querySelector("canvas");
      });
      const needsReload: boolean = (await page.locator("#world").getAttribute("scene")) !== slug;
      await page.selectOption("#scene", slug);
      await page.waitForFunction(
        ({ console, scene, needsReload: shouldReload }: PosterTarget): boolean => {
          const RetroGameBackground: CustomElementConstructor | undefined = customElements.get("retro-game-background");
          let found: Element | null = document.querySelector("#world");
          if (!RetroGameBackground || !(found instanceof RetroGameBackground)) return false;
          // The instanceof check above establishes that this is the background element.
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- instanceof against the registered element class proves the type; the class itself cannot be imported into page code.
          let element: RetroGameBackgroundElement = found as RetroGameBackgroundElement;
          const canvas: HTMLCanvasElement | null | undefined = element.shadowRoot?.querySelector("canvas");
          return (
            element.getAttribute("scene") === scene &&
            element.handle?.console === console &&
            canvas !== null &&
            canvas !== undefined &&
            (!shouldReload || canvas !== window.__oldCanvas) &&
            canvas.width > 0 &&
            !element.hasAttribute("data-error")
          );
        },
        { console: look, scene: slug, needsReload },
        { timeout: 60000 },
      );
      await page.waitForTimeout(300);
      const screenshot: Buffer = await page.locator("#world").screenshot({ type: "png" });
      const { data: raw, info }: { data: Buffer; info: OutputInfo } = await sharp(screenshot)
        .resize(640, 360)
        .raw()
        .toBuffer({ resolveWithObject: true });
      let samples: Set<string> = new Set();
      for (let i: number = 0; i < raw.length; i += info.channels * 337)
        samples.add(`${raw[i]},${raw[i + 1]},${raw[i + 2]}`);
      if (samples.size < 8) throw new Error(`${look}/${slug} produced a near-uniform poster (${samples.size} colors)`);
      const bytes: Buffer = await sharp(screenshot).resize(640, 360).webp({ quality: 84 }).toBuffer();
      await writeFile(join(path, `${slug}.webp`), bytes);
      report.push({ console: look, slug, colors: samples.size, bytes: bytes.length });
      console.log(`${look}/${slug}: ${bytes.length} bytes, ${samples.size} sampled colors`);
    }
    await page.close();
  }
} finally {
  await browser.close();
}
await mkdir(".local", { recursive: true });
await writeFile(".local/poster-capture-report.json", JSON.stringify({ report, errors }, null, 2));
if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
