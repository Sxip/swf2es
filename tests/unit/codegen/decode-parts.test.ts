// A body decoded a part at a time, as the rebuild's and a move's catch-up's
// verifications decode one too long for a part (BodyDecoder.proceed), pauses
// before an instruction and goes on from there: the same IR as one decode,
// however small the parts, in the first pass, its walks again, and the second.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { shellToplevelLibrary } from "../../../packages/cli/dist/shell-toplevel-library.js";
import {
  builtinLibrary,
  playerglobalLibrary,
} from "../../../packages/player/dist/playerglobal/libraries.js";
import { script } from "./ir-cases.ts";
import { testing } from "./testing-module.ts";
import { typedCases } from "./typed-cases.ts";

const generated = new URL("../../../oracle/avmplus/generated/", import.meta.url);
const skip = !existsSync(generated) && "oracle/avmplus missing";
const builtin = skip
  ? new Uint8Array()
  : new Uint8Array(readFileSync(new URL("builtin.abc", generated)));

// A program's ABC, with methods far longer than the libraries'.
const as3pb = new Uint8Array(
  readFileSync(new URL("../../golden/abcs/program/as3pb.abc", import.meta.url)),
);

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * The IR of every body of `abc`, added after the builtin ABCs `under`, decoded whole or `limit`
 * bytes a part, and the parts past each body's first.
 */
function ir(
  under: readonly Uint8Array[],
  abc: Uint8Array,
  asBuiltin: boolean,
  limit?: number,
): { ir: string; parts: number } {
  testing.domainReset(50);
  for (const library of under) {
    assert.equal(testing.domainAdd(library, true), 0);
  }

  const added = testing.domainAdd(abc, asBuiltin) as number;
  if (added !== 0) {
    return { ir: `error ${added}`, parts: 0 };
  }

  if (limit === undefined) {
    return { ir: testing.domainIrAll() as string, parts: 0 };
  }

  const text = testing.domainIrAllParted(limit) as string;
  const last = text.lastIndexOf("\n");
  return { ir: text.slice(0, last), parts: Number(text.slice(last).split(" ")[1]) };
}

test("the typed cases decoded an instruction a part give the IR of one decode", { skip }, () => {
  let parts = 0;
  for (const c of typedCases) {
    const whole = ir([builtin], c.abc, false);
    for (const limit of [1, 2, 5]) {
      const parted = ir([builtin], c.abc, false, limit);
      assert.equal(parted.ir, whole.ir, `${c.name}, ${limit} bytes a part`);
      parts += parted.parts;
    }
  }

  assert.ok(parts > 100, `${parts} parts`);
});

test("the libraries and a program decoded a part at a time give the IR of one decode", () => {
  for (const [name, under, abc, asBuiltin] of [
    ["builtin", [], builtinLibrary, true],
    ["playerglobal", [builtinLibrary], playerglobalLibrary, true],
    ["as3pb", [builtinLibrary, shellToplevelLibrary], as3pb, false],
  ] as const) {
    const whole = digest(ir(under, abc, asBuiltin).ir);
    for (const limit of [1, 61, 1000]) {
      const parted = ir(under, abc, asBuiltin, limit);
      assert.ok(parted.parts > 0, `${name}, ${limit} bytes a part: no part paused`);
      assert.equal(digest(parted.ir), whole, `${name}, ${limit} bytes a part`);
    }
  }
});

test("a rebuild in one call that verifies every body across parts ends as one that verifies none so", () => {
  const snapshot = (split: number) => {
    testing.domainReset(50);
    testing.domainSplitLength(split);
    for (const library of [builtinLibrary, shellToplevelLibrary]) {
      assert.equal(testing.domainAdd(library, true), 0);
    }

    // The program verified, and an ABC after it, which the rebuild links once it has verified.
    assert.equal(testing.domainAdd(as3pb, false), 0);
    testing.domainVerifyAll();
    assert.equal(testing.domainAdd(script([0x24, 7, 0x48]), false), 0);
    assert.ok(testing.domainRebuild(false));
    const at = testing.domainSaveBytes();
    return digest(
      Buffer.from(testing.memory.buffer, at, testing.outputLength()).toString("latin1"),
    );
  };

  try {
    assert.equal(snapshot(1), snapshot(0));
  } finally {
    testing.domainSplitLength(0);
  }
});
