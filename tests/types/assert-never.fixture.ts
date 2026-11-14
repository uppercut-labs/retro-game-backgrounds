// Static fixture checked by `npm run check` (tsconfig.tools.json). It is never executed.
// It proves that the shared assertNever rejects a switch that misses a variant.
import { assertNever } from "../../dist/assert-never.js";
import type { Console } from "../../dist/consoles.js";

export function incompleteConsoleName(console: Console): string {
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- this switch is incomplete on purpose; the fixture proves assertNever catches it.
  switch (console) {
    case "dreamcast":
      return "Dreamcast";
    case "n64":
      return "N64";
    default:
      // @ts-expect-error "psx" is unhandled, so `console` is not `never` here.
      return assertNever(console);
  }
}

export function completeConsoleName(console: Console): string {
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
