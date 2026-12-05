// ByteArray's reads and writes of a fixed size, which a compiled module does
// in place (the compiler's emit/objects/bytes.zig) where the runtime says
// the bytes are direct: the compiler's table names the natives the runtime
// watches for an override of, a class that overrides one is told apart, and
// the room for a write in place follows the buffer and who else has it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  Bytes,
  FIXED_SIZE,
  fixedSizeNatives,
} from "../../../packages/runtime/dist/avm2/natives/bytes.js";
import type { Runtime } from "../../../packages/runtime/dist/avm2/runtime.js";

const runtime = { defaultObjectEncoding: 3 } as unknown as Runtime;

test("the compiler's table is of the natives the runtime watches", () => {
  const zig = readFileSync(
    new URL("../../../packages/codegen/zig/src/avm2/emit/objects/bytes.zig", import.meta.url),
    "utf8",
  );
  const names = [...zig.matchAll(/\.name = "(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(names.sort(), [...FIXED_SIZE].sort());
});

test("bytes are direct unless their owner's class overrides a fixed-size native", () => {
  const native = () => {};
  const other = () => {};
  fixedSizeNatives([native]);
  // A class's prototype, its methods by dispatch id, and classes below it.
  const base = { $m3: native, $m4: other };
  const inheriting = Object.create(base);
  const overriding = Object.assign(Object.create(base), { $m3: () => {} });
  const overridingOther = Object.assign(Object.create(base), { $m4: () => {} });
  const direct = (proto: object) => new Bytes(runtime, Object.create(proto)).direct;
  assert.equal(direct(base), true);
  assert.equal(direct(inheriting), true);
  assert.equal(direct(overridingOther), true);
  assert.equal(direct(overriding), false);
  assert.equal(direct(Object.create(overriding)), false);
  // Asked again, as every ByteArray of the class asks.
  assert.equal(direct(overriding), false);
  assert.equal(direct(inheriting), true);
});

test("the room to write in place is the buffer's, while storing the length is all it takes", () => {
  const native = () => {};
  fixedSizeNatives([native]);
  const base = { $m3: native };
  const overriding = Object.assign(Object.create(base), { $m3: () => {} });
  const plain = new Bytes(runtime, Object.create(base));
  assert.equal(plain.room, 0);
  plain.setLength(10);
  assert.ok(plain.buffer.length >= 10);
  assert.equal(plain.room, plain.buffer.length);
  // Grown, cleared and given bytes it did not make: the buffer it has now.
  plain.setLength(100000);
  assert.equal(plain.room, plain.buffer.length);
  plain.clear();
  assert.equal(plain.room, 0);
  plain.wrap(new Uint8Array(8));
  assert.deepEqual([plain.room, plain.length], [8, 8]);

  // The domain memory is told its length, so every write asks; then no longer.
  plain.subscribe(true);
  assert.equal(plain.room, 0);
  plain.subscribe(false);
  assert.equal(plain.room, 8);

  // A class that overrides a native has its own writes called.
  const called = new Bytes(runtime, Object.create(overriding));
  called.setLength(10);
  assert.equal(called.room, 0);

  // Something else than the buffer bounds it.
  class Bounded extends Bytes {
    protected override bounded(): boolean {
      return true;
    }
  }
  const bounded = new Bounded(runtime, Object.create(base));
  bounded.setLength(10);
  assert.deepEqual([bounded.direct, bounded.room], [true, 0]);

  // Shared with a worker, its length is the memory's word.
  plain.adopt({ id: 1, meta: new SharedArrayBuffer(8), data: new SharedArrayBuffer(16) });
  assert.equal(plain.room, 0);
  plain.setLength(12);
  assert.deepEqual([plain.room, plain.length], [0, 12]);
});
