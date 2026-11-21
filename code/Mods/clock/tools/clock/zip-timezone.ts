import { createRequire } from "node:module";
// Resolve the engine's locked dependency tree in both source and installed layouts.
const database = createRequire(new URL("../../../../app/package.json", import.meta.url))("zipcode-to-timezone") as { lookup(zip:string): string|null };
export function zipTimezone(zip:string):string|null { return database.lookup(zip); }
