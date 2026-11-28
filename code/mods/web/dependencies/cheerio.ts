import { createRequire } from "node:module";
const require = createRequire(new URL("../../../app/package.json", import.meta.url));
export const { load } = require("cheerio/slim") as typeof import("cheerio/slim");
