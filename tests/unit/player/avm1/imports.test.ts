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

const movie = (tags: Uint8Array[]) =>
  w.swf({
    version: 8,
    width: 10,
    height: 10,
    frameCount: 1,
    tags: [...tags, w.showFrame(), w.end()],
  });

/** A player of `swf`, at file:///t/test.swf, whose fetches find `files` by their names there. */
function importing(swf: Uint8Array, files: Record<string, Uint8Array>) {
  const lines: string[] = [];
  const fetched: string[] = [];
  const avm1 = new Avm1(codegen, {
    print: (line) => lines.push(line),
    realTime: null,
    audio: null,
    url: "file:///t/test.swf",
    fetch: (request) => {
      fetched.push(request.url);
      const bytes = files[request.url.slice("file:///t/".length)];
      return Promise.resolve(
        bytes ? { bytes, status: 200, headers: [] } : { bytes: null, status: 404, headers: [] },
      );
    },
  });
  return { player: new Player(swf, null, avm1), lines, fetched };
}

/** Whether `promise` settles within two seconds. */
function settles(promise: Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), 2000);
    }),
  ]).finally(() => clearTimeout(timer));
}

test("two libraries that import each other are each fetched once and the importer starts", async () => {
  const b = movie([
    w.importAssets("c.swf", [[20, "c"]]),
    w.sprite(2, 1, [as1(`trace("b " + this._name);`), w.showFrame(), w.end()]),
    w.exportAssets([[2, "b"]]),
  ]);
  const c = movie([
    w.importAssets("b.swf", [[21, "b"]]),
    w.sprite(2, 1, [as1(`trace("c " + this._name);`), w.showFrame(), w.end()]),
    w.exportAssets([[2, "c"]]),
  ]);
  const root = movie([
    w.importAssets("b.swf", [[9, "b"]]),
    w.importAssets("c.swf", [[10, "c"]]),
    as1(`attachMovie("b", "one", 1); attachMovie("c", "two", 2); trace("started");`),
  ]);
  const { player, lines, fetched } = importing(root, { "b.swf": b, "c.swf": c });

  assert.equal(await settles(player.start()), true, "start() never resolved");
  player.tick();
  assert.deepEqual(fetched.sort(), ["file:///t/b.swf", "file:///t/c.swf"]);
  assert.deepEqual(lines, ["started", "b one", "c two"]);
});
