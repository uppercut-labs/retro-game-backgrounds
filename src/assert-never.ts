/** Ends a switch that handles every variant of an owned union. An unhandled variant fails type checking. */
export function assertNever(_value: never): never {
  throw new Error("Unexpected union variant");
}
