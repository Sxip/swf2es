// Gradients as Flash draws them, fitted to adl pixel by pixel: a ramp of
// 256 colours, each channel interpolated straight between the stops and
// truncated, alpha too, then premultiplied as c * (a + 1) >> 8; in linear
// RGB the colours are interpolated in sRGB's linear light and truncated
// back. A pixel takes the ramp's entry floor(256 * t), t its place along
// the gradient at the pixel's top left corner, not its centre: x across
// the gradient square for a linear one, the distance out from the focal
// point to the circle for a radial one, the last stop at a focal point
// off the centre itself. Pad clamps t, repeat wraps it, and reflect mirrors it, as a
// texture's clamp, repeat and mirrored repeat do with a ramp of 256 texels.
// A gradient whose matrix collapses the plane, which has no inverse, is
// drawn whole in the colour at its square's centre: the ramp's middle for a
// linear one, its first entry for a radial one, and for a focal one the
// centre's place seen from the focus. Flash's fixed point drifts a few
// entries from there across the stage; that drift is not followed.
import type { ColorTransform, GradientStop } from "@swf2es/format";

/**
 * A ramp's stops in order of use: Flash fills the ramp from each stop to the next, skipping any
 * that go back. Written into `out` where it is given.
 */
export function ramp(
  stops: readonly GradientStop[],
  linearRgb: boolean,
  out = new Uint32Array(256),
): Uint32Array {
  if (stops.length === 0) {
    out.fill(0xff000000);
    return out;
  }

  // The first colour up to the first stop, each stop's span after it in
  // order (none for a stop before where the ramp has got to), the last
  // colour on to the end. In linear RGB the ends go through linear light
  // too, which takes 255 to 254 as Flash does.
  let at = 0;
  const first = premultiplied(mix(stops[0].color, stops[0].color, 0, linearRgb));
  for (; at <= stops[0].ratio && at < 256; at++) {
    out[at] = first;
  }

  for (let k = 1; k < stops.length; k++) {
    at = span(out, at, stops[k - 1], stops[k], linearRgb);
  }

  const lastStop = stops[stops.length - 1].color;
  const last = premultiplied(mix(lastStop, lastStop, 0, linearRgb));
  for (; at < 256; at++) {
    out[at] = last;
  }

  return out;
}

/**
 * The ramp's entries from `at` up to `to`'s ratio, from `from` to `to` as mix
 * spans them, premultiplied: each end's channels taken apart once, not for
 * every entry. The entry after the last written.
 */
function span(
  out: Uint32Array,
  at: number,
  from: GradientStop,
  to: GradientStop,
  linearRgb: boolean,
): number {
  const x = from.color;
  const y = to.color;
  const a0 = x >>> 24;
  const a1 = y >>> 24;
  const r0 = (x >>> 16) & 0xff;
  const r1 = (y >>> 16) & 0xff;
  const g0 = (x >>> 8) & 0xff;
  const g1 = (y >>> 8) & 0xff;
  const b0 = x & 0xff;
  const b1 = y & 0xff;
  const lr0 = LINEAR[r0];
  const lr1 = LINEAR[r1];
  const lg0 = LINEAR[g0];
  const lg1 = LINEAR[g1];
  const lb0 = LINEAR[b0];
  const lb1 = LINEAR[b1];
  const cells = linearRgb ? (srgbCells ?? makeSrgbCells()) : null;
  const first = from.ratio;
  const width = to.ratio - from.ratio;
  const end = Math.min(to.ratio, 255);

  for (; at <= end; at++) {
    const f = (at - first) / width;
    const a = Math.floor(a0 + (a1 - a0) * f);
    let r: number;
    let g: number;
    let b: number;
    if (cells) {
      r = srgbIn(cells, (1 - f) * lr0 + f * lr1);
      g = srgbIn(cells, (1 - f) * lg0 + f * lg1);
      b = srgbIn(cells, (1 - f) * lb0 + f * lb1);
    } else {
      r = Math.floor(r0 + (r1 - r0) * f);
      g = Math.floor(g0 + (g1 - g0) * f);
      b = Math.floor(b0 + (b1 - b0) * f);
    }

    // As premultiplied does.
    const k = a + 1;
    out[at] = ((a << 24) | (((r * k) >> 8) << 16) | (((g * k) >> 8) << 8) | ((b * k) >> 8)) >>> 0;
  }

  return at;
}

/**
 * Whether `ct` must be taken into a gradient's stops. Flash transforms a
 * gradient's stops and spans the ramp between them, where a colour
 * transform on the GPU takes each pixel of the ramp: the two agree but
 * where a stop is clamped (`gradient-color-transforms`), or, spanned in
 * linear light (`linearRgb`), where the colour changes at all, as a ramp
 * through linear light is no straight line in the colour transformed.
 */
export function transformsStops(
  stops: readonly GradientStop[],
  linearRgb: boolean,
  ct: ColorTransform,
): boolean {
  if (
    linearRgb &&
    (ct.rMul !== 1 || ct.gMul !== 1 || ct.bMul !== 1 || ct.rAdd || ct.gAdd || ct.bAdd)
  ) {
    return true;
  }

  for (let i = 0; i < stops.length; i++) {
    const c = stops[i].color;
    if (
      outOfByte(((c >>> 24) & 0xff) * ct.aMul + ct.aAdd) ||
      outOfByte(((c >>> 16) & 0xff) * ct.rMul + ct.rAdd) ||
      outOfByte(((c >>> 8) & 0xff) * ct.gMul + ct.gAdd) ||
      outOfByte((c & 0xff) * ct.bMul + ct.bAdd)
    ) {
      return true;
    }
  }

  return false;
}

function outOfByte(v: number): boolean {
  return v < 0 || v > 255;
}

/** `stops` each transformed by `ct` on its straight colour, clamped, as Flash spans them. */
export function transformedStops(
  stops: readonly GradientStop[],
  ct: ColorTransform,
): GradientStop[] {
  const out: GradientStop[] = [];

  for (let i = 0; i < stops.length; i++) {
    const c = stops[i].color;
    const a = toByte(((c >>> 24) & 0xff) * ct.aMul + ct.aAdd);
    const r = toByte(((c >>> 16) & 0xff) * ct.rMul + ct.rAdd);
    const g = toByte(((c >>> 8) & 0xff) * ct.gMul + ct.gAdd);
    const b = toByte((c & 0xff) * ct.bMul + ct.bAdd);
    out.push({ ratio: stops[i].ratio, color: ((a << 24) | (r << 16) | (g << 8) | b) >>> 0 });
  }

  return out;
}

function toByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.floor(v);
}

/** Straight ARGB premultiplied, each channel times alpha + 1 over 256. */
function premultiplied(argb: number): number {
  const a = argb >>> 24;
  const r = (((argb >>> 16) & 0xff) * (a + 1)) >> 8;
  const g = (((argb >>> 8) & 0xff) * (a + 1)) >> 8;
  const b = ((argb & 0xff) * (a + 1)) >> 8;
  return ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
}

/** a to b by f, each channel truncated; colours in linear light for linear RGB, alpha straight. */
function mix(a: number, b: number, f: number, linearRgb: boolean): number {
  return (
    ((channel(a, b, f, 24, false) << 24) |
      (channel(a, b, f, 16, linearRgb) << 16) |
      (channel(a, b, f, 8, linearRgb) << 8) |
      channel(a, b, f, 0, linearRgb)) >>>
    0
  );
}

/** The channel at `shift` of a to b by f, truncated, through linear light if `light`. */
function channel(a: number, b: number, f: number, shift: number, light: boolean): number {
  const x = (a >>> shift) & 0xff;
  const y = (b >>> shift) & 0xff;
  if (!light) {
    return Math.floor(x + (y - x) * f);
  }

  return srgbByte((1 - f) * LINEAR[x] + f * LINEAR[y]);
}

function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function toSrgb(l: number): number {
  return l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055;
}

/** Each byte of sRGB in linear light, toLinear(x / 255): the same numbers, made once. */
const LINEAR = Float64Array.from({ length: 256 }, (_, x) => toLinear(x / 255));

/** Cells of linear light from 0 to 1: a power of two, so that finding one's cell is exact. */
const SRGB_CELLS = 1 << 14;

/** The byte each cell's linear light takes back to sRGB, or -1 where one ends inside it. */
let srgbCells: Int16Array | null = null;

/**
 * The cells srgbByte looks up, made as first asked for: each the byte every
 * linear light from c / SRGB_CELLS up to the next cell's low end takes, or
 * -1 for one computed. Exported for its unit test, which proves each.
 */
export function srgbTable(): Int16Array {
  return srgbCells ?? makeSrgbCells();
}

/**
 * floor(255 * toSrgb(l)), which a ramp in linear RGB takes for each channel
 * of each entry: looked up where l's cell gives one byte throughout, else
 * computed, so that it is the same number with no pow for most.
 */
function srgbByte(l: number): number {
  return srgbIn(srgbCells ?? makeSrgbCells(), l);
}

/** srgbByte through `cells`, which a span takes once for all its entries. */
function srgbIn(cells: Int16Array, l: number): number {
  // l is never below 0: below 1, truncating finds its cell as flooring does.
  if (l < 1) {
    const byte = cells[(l * SRGB_CELLS) | 0];
    if (byte >= 0) {
      return byte;
    }
  }

  return Math.floor(255 * toSrgb(l));
}

/**
 * Each cell's byte where its ends, taken a little outside it, give the
 * same one: as toSrgb only rises, all between give it too. The margin is
 * far wider than pow's rounding; the cell where toSrgb's two pieces meet is
 * always computed.
 */
function makeSrgbCells(): Int16Array {
  const cells = new Int16Array(SRGB_CELLS);
  const margin = 1e-9;

  for (let c = 0; c < SRGB_CELLS; c++) {
    const low = c / SRGB_CELLS;
    const high = (c + 1) / SRGB_CELLS;
    const first = Math.floor(255 * toSrgb(low - margin));
    const last = Math.floor(255 * toSrgb(high + margin));
    const joins = low <= 0.0031308 && high > 0.0031308;
    cells[c] = first === last && !joins ? first : -1;
  }

  srgbCells = cells;
  return cells;
}

/** The most texels a radial gradient's texture has a side; a larger region is sampled more coarsely. */
export const RADIAL_MAX = 512;

/** A region of a shape, in its pixels: where a radial gradient's texture covers. */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A radial gradient over `region` of the shape, `columns` by `rows` texels,
 * as premultiplied ARGB: each texel the ramp's entry at its top left
 * corner, where Flash samples a pixel, so that a texel of an unscaled
 * shape is its pixel exactly. `m` maps the gradient square to the shape.
 */
export function radialPixels(
  colors: Uint32Array,
  m: { a: number; b: number; c: number; d: number; tx: number; ty: number },
  focal: number,
  spread: number,
  region: Region,
  columns: number,
  rows: number,
): Uint32Array {
  const indices = radialIndices(m, focal, spread, region, columns, rows);
  const out = new Uint32Array(indices.length);

  for (let i = 0; i < indices.length; i++) {
    out[i] = colors[indices[i]];
  }

  return out;
}

/**
 * Where a place comes to no entry, as a matrix near collapsing the plane can
 * take it, which radialPixels makes clear: one past the ramp.
 */
export const NO_ENTRY = 256;

/**
 * The ramp's entry each texel of radialPixels takes (NO_ENTRY for none):
 * what a gradient's colours do not change, kept to make its texture under
 * another colour transform taken into its stops without finding them again.
 */
export function radialIndices(
  m: { a: number; b: number; c: number; d: number; tx: number; ty: number },
  focal: number,
  spread: number,
  region: Region,
  columns: number,
  rows: number,
): Uint16Array {
  const out = new Uint16Array(columns * rows);
  const f = Math.max(-1, Math.min(1, focal));
  // The inverse, from the shape to the unit circle (the square is 819.2 a half side); a matrix
  // that collapses the plane, its determinant taken as infinite, takes every point to the centre.
  const det = m.a * m.d - m.b * m.c || Number.POSITIVE_INFINITY;
  const ia = m.d / det / 819.2;
  const ib = -m.b / det / 819.2;
  const ic = -m.c / det / 819.2;
  const id = m.a / det / 819.2;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const x = region.x + (i * region.width) / columns - m.tx;
      const y = region.y + (j * region.height) / rows - m.ty;
      const k = index(place(ia * x + ic * y, ib * x + id * y, f), spread);
      out[j * columns + i] = k >= 0 && k < 256 ? k : NO_ENTRY;
    }
  }

  return out;
}

/** Where (px, py) lies from the focal point (f, 0) to the unit circle along the ray through it: 0 at the focus, 1 on the circle. */
function place(px: number, py: number, f: number): number {
  const dx = px - f;
  const dy = py;
  const dd = dx * dx + dy * dy;
  // At a focal point off the centre Flash draws the last stop, as though it
  // were on the circle; at the centre of one centred, the first. Within
  // rounding, as the point comes through the matrix's inverse.
  if (dd < 1e-12) {
    return f !== 0 ? 1 : 0;
  }

  // The ray f + s (p - f) meets the circle where s solves |f + s d|^2 = 1.
  const fd = f * dx;
  const s = (-fd + Math.sqrt(fd * fd - dd * (f * f - 1))) / dd;
  return s > 0 ? 1 / s : 1;
}

/** The ramp's entry for place t, spread: 0 pad, 1 reflect, 2 repeat. */
export function index(t: number, spread: number): number {
  const p = Math.floor(t * 256);
  if (spread === 2) {
    return ((p % 256) + 256) % 256;
  }

  if (spread === 1) {
    const m = ((p % 512) + 512) % 512;
    return m < 256 ? m : 511 - m;
  }

  return Math.max(0, Math.min(255, p));
}
