import type { Arguments } from "./types.ts";
export function fields(args: Arguments, names: string[]): void {
  if (Object.keys(args).some(key => !names.includes(key)) || names.some(key => typeof args[key] !== "string" || !(args[key] as string).trim())) throw new Error(`Expected nonempty string arguments: ${names.join(", ")}.`);
}
