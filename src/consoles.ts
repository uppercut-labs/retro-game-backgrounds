import { assertNever } from "./assert-never.js";

/** The console looks a background can render with. */
export type Console = "dreamcast" | "n64" | "psx";

/** Every supported console, highest fidelity first. */
export const consoles: readonly Console[] = ["dreamcast", "n64", "psx"];

/** Dreamcast is the default because it has the highest resolution and fidelity. */
export const defaultConsole: Console = "dreamcast";

export function isConsole(value: unknown): value is Console {
  return typeof value === "string" && consoles.some((candidate: Console): boolean => candidate === value);
}

export function parseConsole(value: unknown): Console {
  if (!isConsole(value)) {
    throw new Error(`Unknown console: ${String(value)}. Use one of: ${consoles.join(", ")}`);
  }
  return value;
}

/** Human-readable name, used in error messages. */
export function consoleName(console: Console): string {
  switch (console) {
    case "dreamcast":
      return "Dreamcast";
    case "n64":
      return "N64";
    case "psx":
      return "PSX";
    default:
      return assertNever(console);
  }
}
