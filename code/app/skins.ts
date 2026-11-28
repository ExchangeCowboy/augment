import { configText } from "./config-text.ts";
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parse, stringify } from "smol-toml";
import { isDeepStrictEqual } from "node:util";
import { commitConfiguration } from "./config-transaction.ts";
import type { ConsoleUI } from "./console.ts";

export const SKINS = [
  { hex: "169CAC", name: "Augment Blue" }, { hex: "FF6666", name: "War Mode" },
  { hex: "FF9100", name: "Augment Orange" }, { hex: "008B99", name: "Ocean Blue" },
  { hex: "FF8366", name: "Pumpkin" }, { hex: "66FFA4", name: "Mint" },
] as const;
export function skinBlock(numbered = true): string {
  const cells = SKINS.map((skin, index) => `${numbered ? `${index + 1}. ` : ""}${skin.hex} - "${skin.name}"`);
  return [0, 2, 4].map(index => cells[index].padEnd(34) + cells[index + 1]).join("\n");
}

export function skinConfigText(source: string, accent: string): string {
  const expected = parse(source);
  expected.terminal = Object.assign(Object.create(null), expected.terminal ?? {}, { accent });
  return configText(source,expected);
}

export async function handleSkin(message: string, ui: ConsoleUI, file: string): Promise<boolean> {
  if (!/^\/skin(?:\s|$)/.test(message)) return false;
  if (message === "/skin") {
    ui.notice(skinBlock() + "\nSelect a skin number with /skin #.");
    return true;
  }
  const match = /^\/skin\s+([1-6])$/.exec(message);
  if (!match) { ui.notice("Select a skin number with /skin #. Choose 1–6."); return true; }
  const skin = SKINS[Number(match[1]) - 1];
  try {
    let before: string | null;
    try { before = await readFile(file, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; before = null; }
    const content = skinConfigText(before ?? "", `#${skin.hex}`);
    await commitConfiguration([{ path: file, before, content }], dirname(file));
    ui.setAccent(`#${skin.hex}`);
    ui.notice(`Skin: ${skin.name}.`);
  } catch (error) { ui.error(error); }
  return true;
}
