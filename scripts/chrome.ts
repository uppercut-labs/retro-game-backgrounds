import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";

const candidates: Readonly<Partial<Record<NodeJS.Platform, readonly string[]>>> = {
  darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
  win32: ["C:/Program Files/Google/Chrome/Application/chrome.exe"],
  linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"],
};

/** Launch installed Chrome headless with deterministic software WebGL. */
export function launchChrome(): Promise<Browser> {
  const executablePath: string | undefined =
    process.env["CHROME_PATH"] ??
    (candidates[process.platform] ?? []).find((path: string): boolean => existsSync(path));
  if (!executablePath) throw new Error("Google Chrome was not found; set CHROME_PATH");
  return chromium.launch({
    executablePath,
    headless: true,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--mute-audio"],
  });
}
