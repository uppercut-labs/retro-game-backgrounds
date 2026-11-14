// oxlint-disable-next-line import/no-unassigned-import -- registers <retro-game-background>; a bootstrap side-effect import (D023).
import "../dist/element.js";
import { sceneIds } from "../dist/index.js";

function requireElement(id: string): HTMLElement {
  let element: HTMLElement | null = document.getElementById(id);
  if (!element) throw new Error(`The demo page has no #${id} element`);
  return element;
}

function requireSelect(id: string): HTMLSelectElement {
  let element: HTMLElement = requireElement(id);
  if (!(element instanceof HTMLSelectElement)) throw new Error(`#${id} must be a select element`);
  return element;
}

type ControlName = "console" | "scene" | "camera" | "motion" | "quality";

const names: Readonly<Record<string, string>> = { dreamcast: "Dreamcast", n64: "N64", psx: "PSX" };
const ATTRIBUTE_ORDER: readonly ControlName[] = ["scene", "console", "camera", "motion", "quality"];
const sceneIdList: readonly string[] = sceneIds;
let controls: Readonly<Record<ControlName, HTMLSelectElement>> = {
  console: requireSelect("console"),
  scene: requireSelect("scene"),
  camera: requireSelect("camera"),
  motion: requireSelect("motion"),
  quality: requireSelect("quality"),
};
let world: HTMLElement = requireElement("world");
let status: HTMLElement = requireElement("status");
let number: HTMLElement = requireElement("scene-number");

/** Turns a scene ID such as "tape-terraces" into "Tape Terraces". */
function title(slug: string): string {
  return slug.replace(
    /(^|-)([a-z0-9])/g,
    (_: string, separator: string, letter: string): string => `${separator ? " " : ""}${letter.toUpperCase()}`,
  );
}
for (const slug of sceneIdList) controls.scene.add(new Option(title(slug), slug));
controls.scene.value = "tape-terraces";

/** Copies the controls onto the background element and updates the captions. */
function update(): void {
  for (const attr of ATTRIBUTE_ORDER) {
    if (world.getAttribute(attr) !== controls[attr].value) world.setAttribute(attr, controls[attr].value);
  }
  number.textContent = `${sceneIdList.indexOf(controls.scene.value) + 1} of ${sceneIdList.length}`;
  status.textContent = `${title(controls.scene.value)} is playing in the ${names[controls.console.value]} look.`;
}
for (const control of Object.values(controls)) control.addEventListener("change", update);
world.addEventListener("retro-game-background-error", (event: Event): void => {
  if (event instanceof CustomEvent && event.detail instanceof Error) status.textContent = event.detail.message;
});
world.addEventListener("retro-game-background-restored", update);

let clicks: number = 0;
requireElement("proof").addEventListener("click", (): void => {
  clicks++;
  requireElement("proof-result").textContent =
    `Foreground button clicked ${clicks} ${clicks === 1 ? "time" : "times"}.`;
});
update();
