// AVM1's ImportAssets in node: a clip another SWF exports, imported under an
// id of the importer's and attached by its name, plays its own SWF's
// actions, and nothing of the other SWF's root runs.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createCodegen } from "@swf2es/codegen";
import { Avm1 } from "../../../../packages/player/dist/avm1/avm1.js";
import { Player } from "../../../../packages/player/dist/player.js";
import { flashAssembler, script } from "../../../avm1-script.ts";
import * as w from "../../../swf-writer.ts";

const codegen = await createCodegen(
  await WebAssembly.compile(
    await readFile(fileURLToPath(import.meta.resolve("@swf2es/codegen/codegen.wasm"))),
  ),
);
const as1 = (source: string) => w.doAction([...script(source, 8)(flashAssembler()).end().bytes()]);

test("an imported clip is attached by its name under the importer's id and plays its own SWF's actions", async () => {
  const library = w.swf({
    version: 8,
    width: 10,
    height: 10,
    frameCount: 1,
    tags: [
      // Back to its importer: a cycle, which fetches nothing more.
      w.importAssets("../test.swf", []),
      w.sprite(2, 1, [as1(`trace("box " + this._name);`), w.showFrame(), w.end()]),
      w.exportAssets([[2, "box"]]),
      as1(`trace("library root");`),
      w.showFrame(),
      w.end(),
    ],
  });
  const swf = w.swf({
    version: 8,
    width: 10,
    height: 10,
    frameCount: 1,
    tags: [
      w.importAssets("lib/box.swf", [[9, "box"]]),
      as1(`var b = attachMovie("box", "b", 1); trace(typeof b);`),
      w.showFrame(),
      w.end(),
    ],
  });
  const lines: string[] = [];
  const fetched: string[] = [];
  const avm1 = new Avm1(codegen, {
    print: (line) => lines.push(line),
    realTime: null,
    audio: null,
    url: "file:///t/test.swf",
    fetch: (request) => {
      fetched.push(request.url);
      return Promise.resolve({ bytes: library, status: 200, headers: [] });
    },
  });
  const player = new Player(swf, null, avm1);
  await player.start();
  player.tick();

  assert.deepEqual(fetched, ["file:///t/lib/box.swf"]);
  assert.deepEqual(lines, ["movieclip", "box b"]);
});
