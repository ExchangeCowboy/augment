import { createRequire } from "node:module";
// Installed locked dependencies live beneath app/, not alongside mods/.
const require = createRequire(new URL("../../../app/package.json", import.meta.url));
export const { Readability } = require("@mozilla/readability") as typeof import("@mozilla/readability");
export const { JSDOM } = require("jsdom") as typeof import("jsdom");
