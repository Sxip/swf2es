// Gradients as Flash draws them: its pixels under adl, read back through
// getPixel32, for the ramp, the spreads and the radial gradient's centre.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unmultiply } from "../../../../packages/player/dist/bitmap/bitmap.js";
import {
  index,
  leastEntry,
  radialIndex,
  radialPixels,
  ramp,
  srgbTables,
  transformedStops,
  transformsStops,
} from "../../../../packages/player/dist/display/gradients.js";

const at = [0, 1, 2, 9, 40, 41, 70, 100, 101, 160, 220, 221, 254, 255];
const read = (colors: Uint32Array) =>
  at.map((i) => unmultiply(colors[i]).toString(16).padStart(8, "0"));
const stops = (...s: [number, number][]) => s.map(([ratio, color]) => ({ ratio, color }));

test("a ramp is Flash's: straight interpolation truncated, premultiplied as c * (a + 1) >> 8", () => {
  // Red to green, opaque to clear.
  assert.deepEqual(read(ramp(stops([0, 0xffff0000], [255, 0x0000ff00]), false)), [
    "ffff0000",
    "fefe0000",
    "fdfd0100",
    "f6f50800",
    "d7d62700",
    "d6d52900",
    "b9b84500",
    "9b9b6300",
    "9a9a6500",
    "5f5ea100",
    "231ddb00",
    "221ee100",
    "0100ff00",
    "00000000",
  ]);
  // Three stops at uneven ratios, the middle half transparent: the first colour up to the first.
  assert.deepEqual(
    read(ramp(stops([40, 0xff000000], [100, 0x7fff8000], [220, 0xffffffff]), false)),
    [
      "ff000000",
      "ff000000",
      "ff000000",
      "ff000000",
      "ff000000",
      "fc030100",
      "bf7f4000",
      "7fff8000",
      "80ff8102",
      "bffebe7f",
      "ffffffff",
      "ffffffff",
      "ffffffff",
      "ffffffff",
    ],
  );
  // Linear RGB: through sRGB's linear light, the ends too, which takes 255 to 254.
  assert.deepEqual(read(ramp(stops([0, 0xffff0000], [255, 0xff0000ff]), true)), [
    "fffe0000",
    "fffe000c",
    "fffe0015",
    "fffb0034",
    "ffec006e",
    "ffec006f",
    "ffdd008e",
    "ffcc00a8",
    "ffcc00a8",
    "ffa400cf",
    "ff6700ee",
    "ff6600ef",
    "ff0c00fe",
    "ff0000fe",
  ]);
  // No stops: black. Ratios that go back are skipped, the last colour on to the end.
  assert.equal(ramp([], false)[128], 0xff000000);
  const unsorted = ramp(stops([0, 0xff000000], [200, 0xffffffff], [100, 0xffff0000]), false);
  assert.deepEqual(
    [unsorted[200], unsorted[240]].map((p) => p.toString(16)),
    ["ffffffff", "ffff0000"],
  );
});

test("pad clamps, repeat wraps and reflect mirrors the ramp's index", () => {
  // A 64 pixel gradient, read at pixel corners x, is 4x into the ramp.
  const indices = (spread: number) =>
    [60, 63, 64, 65, 127, 128].map((x) => index((x * 4) / 256, spread));
  assert.deepEqual(indices(0), [240, 252, 255, 255, 255, 255]);
  assert.deepEqual(indices(2), [240, 252, 0, 4, 252, 0]);
  assert.deepEqual(indices(1), [240, 252, 255, 251, 3, 0]);
});

test("a radial gradient's centre is the first stop, a focal point off it the last", () => {
  const colors = ramp(stops([0, 0xff000000], [255, 0xffffffff]), false);
  // The square to 20 by 20 pixels centred at (10, 10), over a 20 by 20 region.
  const m = { a: 20 / 1638.4, b: 0, c: 0, d: 20 / 1638.4, tx: 10, ty: 10 };
  const region = { x: 0, y: 0, width: 20, height: 20 };
  const centred = radialPixels(colors, m, 0, 0, region, 20, 20);
  assert.equal(centred[10 * 20 + 10], colors[8]);
  // 4 pixels out of a radius of 10: 0.4 of the way, entry 102.4, rounded.
  assert.equal(centred[10 * 20 + 14], colors[102]);
  // The focus at 0.5, (15, 10): the last stop there, as Flash draws it.
  const focal = radialPixels(colors, m, 0.5, 0, region, 20, 20);
  assert.equal(focal[10 * 20 + 15], 0xffffffff);
});

test("a radial gradient's place is rounded to its entry, and a padded one centred reads 8 at least", () => {
  // As adl draws them: a 1024 pixel radius along its centre row reads 8 out to a place of 8.25
  // entries and 9 from 8.5; a focus off the centre reads 3 beside it; repeated, the centre is 0.
  assert.equal(radialIndex(8.25 / 256, 0, 0), 8);
  assert.equal(radialIndex(8.5 / 256, 0, 0), 9);
  assert.equal(radialIndex(9.25 / 256, 0, 0), 9);
  assert.equal(radialIndex(0, 0, 0), 8);
  assert.equal(radialIndex(3.2 / 256, 0, 0.5), 3);
  assert.equal(radialIndex(0, 2, 0), 0);
  assert.equal(radialIndex(255.6 / 256, 2, 0), 0);
  assert.equal(radialIndex(2, 0, 0), 255);
  assert.equal(leastEntry({ radial: true, spread: 0, focal: 0 }), 8);
  assert.equal(leastEntry({ radial: true, spread: 1, focal: 0 }), 0);
  assert.equal(leastEntry({ radial: true, spread: 0, focal: 0.5 }), 0);
  assert.equal(leastEntry({ radial: false, spread: 0, focal: 0 }), 0);
});

test("a radial gradient whose matrix collapses the plane is the colour at its centre throughout", () => {
  const colors = ramp(stops([0, 0xff000000], [255, 0xffffffff]), false);
  const region = { x: 0, y: 0, width: 20, height: 20 };
  for (const m of [
    { a: 0, b: 0, c: 0, d: 0, tx: 10, ty: 10 },
    { a: 0.02, b: 0.01, c: 0.04, d: 0.02, tx: -300, ty: 0 },
  ]) {
    // The centre's entry, 8; seen from a focus at 0.5, the centre is a third of the way.
    assert.deepEqual(new Set(radialPixels(colors, m, 0, 0, region, 20, 20)), new Set([colors[8]]));
    assert.deepEqual(
      new Set(radialPixels(colors, m, 0.5, 0, region, 20, 20)),
      new Set([colors[85]]),
    );
  }
});

test("a colour transform clamping a stop is taken into the stops, which the ramp then spans", () => {
  const ct = (aMul: number, aAdd: number, rAdd = 0) => ({
    rMul: 1,
    gMul: 1,
    bMul: 1,
    aMul,
    rAdd,
    gAdd: 0,
    bAdd: 0,
    aAdd,
  });
  const fade = stops([0, 0xff0000ff], [255, 0x000000ff]);
  // Within 0 to 255 at every stop, transforming each pixel of the ramp is the same.
  assert.equal(transformsStops(fade, false, ct(0.5, 0)), false);
  assert.equal(transformsStops(fade, false, ct(1, 0, 255)), false);
  assert.equal(transformsStops(fade, false, ct(1, 0, -1)), true);
  assert.equal(transformsStops(fade, false, ct(1, -128)), true);
  assert.equal(transformsStops(fade, false, ct(2, -128)), true);
  // Spanned in linear light, any change of colour; alpha is spanned straight.
  assert.equal(transformsStops(fade, true, ct(0.5, 0)), false);
  assert.equal(transformsStops(fade, true, ct(1, 0, 1)), true);
  // Alpha 255 to 0 offset by -128 spans 127 to 0, not 127 to 0 by the middle (gradient-color-transforms).
  assert.deepEqual(transformedStops(fade, ct(1, -128)), stops([0, 0x7f0000ff], [255, 0x000000ff]));
  assert.equal(ramp(transformedStops(fade, ct(1, -128)), false)[128] >>> 24, 63);
  assert.deepEqual(transformedStops(fade, ct(2, -128)), stops([0, 0xff0000ff], [255, 0x000000ff]));
});

/** The ramp as it was first written, a pow for each channel of each entry in linear RGB. */
function plainRamp(list: { ratio: number; color: number }[], linearRgb: boolean): Uint32Array {
  const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const toSrgb = (l: number) => (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055);
  const channel = (a: number, b: number, f: number, shift: number, light: boolean) => {
    const x = (a >>> shift) & 0xff;
    const y = (b >>> shift) & 0xff;
    if (!light) {
      return Math.floor(x + (y - x) * f);
    }

    return Math.floor(255 * toSrgb((1 - f) * toLinear(x / 255) + f * toLinear(y / 255)));
  };
  const entry = (a: number, b: number, f: number) => {
    const alpha = channel(a, b, f, 24, false);
    const r = (channel(a, b, f, 16, linearRgb) * (alpha + 1)) >> 8;
    const g = (channel(a, b, f, 8, linearRgb) * (alpha + 1)) >> 8;
    const bl = (channel(a, b, f, 0, linearRgb) * (alpha + 1)) >> 8;
    return ((alpha << 24) | (r << 16) | (g << 8) | bl) >>> 0;
  };
  const out = new Uint32Array(256);
  let at = 0;
  for (; at <= list[0].ratio && at < 256; at++) {
    out[at] = entry(list[0].color, list[0].color, 0);
  }

  for (let k = 1; k < list.length; k++) {
    const from = list[k - 1];
    const to = list[k];
    for (; at <= to.ratio && at < 256; at++) {
      out[at] = entry(from.color, to.color, (at - from.ratio) / (to.ratio - from.ratio));
    }
  }

  const last = list[list.length - 1].color;
  for (; at < 256; at++) {
    out[at] = entry(last, last, 0);
  }

  return out;
}

test("a ramp spanned with its sRGB looked up is the one each pow gives, entry for entry", () => {
  // A small generator of its own, so that a failure names the case it fails on.
  let seed = 1;
  const next = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed >>> 8;
  };
  const scratch = new Uint32Array(256);
  for (let n = 0; n < 4000; n++) {
    const count = 1 + (next() % 5);
    const list = Array.from({ length: count }, () => ({
      ratio: next() % 256,
      color: ((next() << 8) | (next() & 0xff)) >>> 0,
    }));
    // Mostly in order, as a SWF's are; some going back.
    if (n % 4 !== 0) {
      list.sort((a, b) => a.ratio - b.ratio);
    }

    for (const linearRgb of [false, true]) {
      assert.deepEqual(
        ramp(list, linearRgb, scratch),
        plainRamp(list, linearRgb),
        `case ${n}, ${linearRgb ? "linear" : "sRGB"}: ${JSON.stringify(list)}`,
      );
    }
  }

  // A channel from every fifth byte to every byte and back across the whole ramp, in linear light.
  for (let x = 0; x < 256; x += 5) {
    for (let y = 0; y < 256; y++) {
      const list = stops(
        [0, (0xff000000 | (x << 16) | (y << 8) | x) >>> 0],
        [255, (0xff000000 | (y << 16) | (x << 8) | y) >>> 0],
      );
      assert.deepEqual(ramp(list, true, scratch), plainRamp(list, true), `${x} to ${y}`);
    }
  }
});

test("linear light's sRGB tables give the byte pow gives, for every light from 0 to 1", () => {
  // A cell's byte is its low end's; a byte's least light is the first double whose byte it is
  // and the last below gives one less. As toSrgb only rises, a light's byte is its cell's, then
  // each whose least it reaches: the pow's, for every input.
  const toSrgb = (l: number) => (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055);
  const byte = (l: number) => Math.floor(255 * toSrgb(l));
  const below = (x: number) => {
    const f = new Float64Array([x]);
    new BigUint64Array(f.buffer)[0] -= 1n;
    return f[0];
  };
  const { cells, least } = srgbTables();
  const size = cells.length - 1;
  for (let c = 0; c <= size; c++) {
    assert.equal(cells[c], byte(c / size), `cell ${c}`);
  }

  assert.equal(least[0], 0);
  for (let b = 1; b < least.length; b++) {
    if (least[b] === Number.POSITIVE_INFINITY) {
      // None gives it: not 1, the most light there is.
      assert.ok(byte(1) < b, `byte ${b}`);
      continue;
    }

    assert.ok(least[b] > least[b - 1], `byte ${b} after ${b - 1}`);
    assert.ok(byte(least[b]) >= b, `byte ${b} at ${least[b]}`);
    assert.ok(byte(below(least[b])) < b, `byte ${b} below ${least[b]}`);
  }
});

test("a ramp spanned swapped is the ramp with red and blue swapped in each entry", () => {
  let seed = 3;
  const random = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed / 4294967296;
  };
  for (let n = 0; n < 500; n++) {
    const count = 1 + Math.floor(random() * 4);
    const ratios = Array.from({ length: count }, () => Math.floor(random() * 256)).sort(
      (a, b) => a - b,
    );
    const s = ratios.map((ratio) => ({ ratio, color: Math.floor(random() * 4294967296) >>> 0 }));
    for (const linear of [false, true]) {
      const argb = ramp(s, linear);
      const swapped = ramp(s, linear, new Uint32Array(256), true);
      for (let i = 0; i < 256; i++) {
        const c = argb[i];
        const expected = ((c & 0xff00ff00) | ((c >>> 16) & 0xff) | ((c & 0xff) << 16)) >>> 0;
        assert.equal(swapped[i], expected, `entry ${i} of ${JSON.stringify(s)}`);
      }
    }
  }
});
