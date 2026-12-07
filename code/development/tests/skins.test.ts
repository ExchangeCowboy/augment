import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parse } from "smol-toml";
import { ConsoleUI } from "../../app/console.ts";
import { ConsoleDock } from "../../app/console-dock.ts";
import { SKINS, skinBlock, skinConfigText, handleSkin } from "../../app/skins.ts";
import { loadConfig } from "../../app/config.ts";

test("six skins render in three numbered, paired rows matching config comments", async () => {
  const rows = skinBlock().split("\n"); assert.equal(rows.length, 3);
  for(const row of rows)assert.equal([...row.matchAll(/\d+\.\s+[0-9A-F]{6}/g)].length,2);
  const entries=[...skinBlock().matchAll(/(\d+)\.\s+([0-9A-F]{6})\s*-\s*"([^"]+)"/g)].map(match=>({number:Number(match[1]),hex:match[2],name:match[3]}));
  assert.deepEqual(entries,SKINS.map((skin,index)=>({number:index+1,hex:skin.hex,name:skin.name})));
  const source = await readFile("config/augment.toml", "utf8");
  for (const skin of SKINS) assert.ok(source.includes(`${skin.hex} - "${skin.name}"`));
});

test("skin selection persists each hex, applies immediately, and never changes unrelated settings", async () => {
  const root = await mkdtemp(join(tmpdir(), "augment-skins-"));
  try {
    const file = join(root, "augment.toml");
    const original = '# retain this\nwebui = false\n[provider]\nmodel = "fixture"\n[terminal]\naccent = "#FF9100" # retain accent comment\n';
    await writeFile(file, original);
    const ui = new ConsoleUI(false); ui.color = true;
    const notices: string[] = []; const errors: unknown[] = [];
    ui.notice = text => { notices.push(text); }; ui.error = error => { errors.push(error); };
    const output: string[] = [];
    ui.dock = new ConsoleDock(text => output.push(text), () => ({columns:80, rows:24}), () => "status", () => true, ui.accent);
    assert.equal(await handleSkin("hello", ui, file), false);
    await handleSkin("/skin", ui, file);
    assert.equal(notices.at(-1), skinBlock() + "\nSelect a skin number with /skin #.");
    assert.equal(await readFile(file, "utf8"), original);
    for (const [index, skin] of SKINS.entries()) {
      await handleSkin(`/skin ${index + 1}`, ui, file);
      assert.equal((await loadConfig(file)).terminal?.accent, `#${skin.hex}`);
      const rgb = [0,2,4].map(i => parseInt(skin.hex.slice(i,i+2),16)).join(";");
      assert.ok(ui.paint("x", "cyan").includes(`38;2;${rgb}`));
      assert.ok(output.at(-5)?.includes(`48;2;${rgb}`) || output.join("").includes(`48;2;${rgb}`));
      const text = await readFile(file, "utf8");
      assert.ok(text.includes("# retain this")); assert.ok(text.includes("# retain accent comment"));
      assert.deepEqual({...parse(text).provider as object}, {model:"fixture"});
    }
    const before = await readFile(file, "utf8");
    for (const bad of ["/skin 0", "/skin 7", "/skin 1junk", "/skin #", "/skin 1 2"]) await handleSkin(bad, ui, file);
    assert.equal(await readFile(file, "utf8"), before); assert.equal(errors.length, 0);
    const prior = ui.accent.foreground;
    await handleSkin("/skin 1", ui, root); // directory cannot be read as config
    assert.equal(errors.length, 1); assert.equal(ui.accent.foreground, prior);
  } finally { await rm(root, {recursive:true, force:true}); }
});

test("config editing supports absent tables, CRLF, quoted keys and preserves other data", () => {
  for (const source of ['', '[provider]\nmodel="fixture"\n', ' ["terminal"]\r\n"accent" = "#FF9100"\r\n[provider]\r\nmodel="fixture"\r\n', '[terminal]\n# comment\n[provider]\nmodel="fixture"\n']) {
    const expected = parse(source); expected.terminal = Object.assign(Object.create(null), {accent:"#008B99"});
    assert.deepEqual(parse(skinConfigText(source,"#008B99")), expected);
  }
});
