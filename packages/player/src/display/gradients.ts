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
 * that go back. Written into `out` where it is given; with `swapped`, each entry's red and blue
 * swapped, the word a little-endian machine keeps a texel's red, green, blue and alpha bytes in,
 * so that a texture's bytes are written whole and once.
 */
export function ramp(
  stops: readonly GradientStop[],
  linearRgb: boolean,
  out: Uint32Array = new Uint32Array(256),
  swapped = false,
): Uint32Array {
  if (stops.length === 0) {
    out.fill(0xff000000);
    return out;
  }

  const red = swapped ? 0 : 16;
  const blue = swapped ? 16 : 0;

  // The first colour up to the first stop, each stop's span after it in
  // order (none for a stop before where the ramp has got to), the last
  // colour on to the end. In linear RGB the ends go through linear light
  // too, which takes 255 to 254 as Flash does.
  let at = 0;
  const first = swap(premultiplied(mix(stops[0].color, stops[0].color, 0, linearRgb)), swapped);
  for (; at <= stops[0].ratio && at < 256; at++) {
    out[at] = first;
  }

  for (let k = 1; k < stops.length; k++) {
    at = span(out, at, stops[k - 1], stops[k], linearRgb, red, blue);
  }

  const lastStop = stops[stops.length - 1].color;
  const last = swap(premultiplied(mix(lastStop, lastStop, 0, linearRgb)), swapped);
  for (; at < 256; at++) {
    out[at] = last;
  }

  return out;
}

/**
 * The ramp's entries from `at` up to `to`'s ratio, from `from` to `to` as mix
 * spans them, premultiplied: each end's channels taken apart once, not for
 * every entry, and each entry's place between them from FRACTIONS, the
 * same numbers as divided there. A channel is never below 0, so that
 * truncating it floors it. Red and blue go `red` and `blue` bits up. The
 * entry after the last written.
 */
function span(
  out: Uint32Array,
  at: number,
  from: GradientStop,
  to: GradientStop,
  linearRgb: boolean,
  red: number,
  blue: number,
): number {
  const x = from.color;
  const y = to.color;
  const a0 = x >>> 24;
  const da = (y >>> 24) - a0;
  const first = from.ratio;
  const width = to.ratio - first;
  const end = Math.min(to.ratio, 255);
  const fractions = FRACTIONS[width] ?? fractionsOf(width);

  if (linearRgb) {
    const cells = srgbCells ?? makeSrgbCells();
    const least = srgbLeast;
    const lr0 = LINEAR[(x >>> 16) & 0xff];
    const lr1 = LINEAR[(y >>> 16) & 0xff];
    const lg0 = LINEAR[(x >>> 8) & 0xff];
    const lg1 = LINEAR[(y >>> 8) & 0xff];
    const lb0 = LINEAR[x & 0xff];
    const lb1 = LINEAR[y & 0xff];
    for (; at <= end; at++) {
      const f = fractions[at - first];
      const a = (a0 + da * f) | 0;
      const r = srgbIn(cells, least, (1 - f) * lr0 + f * lr1);
      const g = srgbIn(cells, least, (1 - f) * lg0 + f * lg1);
      const b = srgbIn(cells, least, (1 - f) * lb0 + f * lb1);

      // As premultiplied does.
      const k = a + 1;
      out[at] =
        (a << 24) | (((r * k) >> 8) << red) | (((g * k) >> 8) << 8) | (((b * k) >> 8) << blue);
    }

    return at;
  }

  const r0 = (x >>> 16) & 0xff;
  const dr = ((y >>> 16) & 0xff) - r0;
  const g0 = (x >>> 8) & 0xff;
  const dg = ((y >>> 8) & 0xff) - g0;
  const b0 = x & 0xff;
  const db = (y & 0xff) - b0;
  for (; at <= end; at++) {
    const f = fractions[at - first];
    const a = (a0 + da * f) | 0;
    const r = (r0 + dr * f) | 0;
    const g = (g0 + dg * f) | 0;
    const b = (b0 + db * f) | 0;
    const k = a + 1;
    out[at] =
      (a << 24) | (((r * k) >> 8) << red) | (((g * k) >> 8) << 8) | (((b * k) >> 8) << blue);
  }

  return at;
}

/**
 * k / width for each k up to 256, by width: an entry's place between two
 * stops that far apart, made once for each width met rather than divided
 * out for every entry of every ramp.
 */
const FRACTIONS: (Float64Array | undefined)[] = [];

function fractionsOf(width: number): Float64Array {
  const fractions = new Float64Array(257);
  for (let k = 0; k <= 256; k++) {
    fractions[k] = k / width;
  }

  FRACTIONS[width] = fractions;
  return fractions;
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

/** `argb` with red and blue swapped where `swapped`. */
function swap(argb: number, swapped: boolean): number {
  return swapped ? (argb & 0xff00ff00) | ((argb >>> 16) & 0xff) | ((argb & 0xff) << 16) : argb;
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

/**
 * The sRGB byte at each cell's low end, and 1's past the last; and for each
 * byte the least linear light that gives it (floor(255 * toSrgb(l)) at
 * least), infinite for one none gives. A cell's byte, then the bytes whose
 * least light l reaches, are l's: as toSrgb only rises, the same byte as
 * the pow gives, and no pow for any.
 */
let srgbCells: Uint8Array | null = null;
let srgbLeast: Float64Array = new Float64Array(0);

/**
 * The tables srgbByte looks up, made as first asked for: each cell's byte
 * and each byte's least light. Exported for their unit test, which proves
 * them for every input.
 */
export function srgbTables(): { cells: Uint8Array; least: Float64Array } {
  const cells = srgbCells ?? makeSrgbCells();
  return { cells, least: srgbLeast };
}

/** floor(255 * toSrgb(l)), which a ramp in linear RGB takes for each channel of each entry. */
function srgbByte(l: number): number {
  return srgbIn(srgbCells ?? makeSrgbCells(), srgbLeast, l);
}

/** srgbByte through the tables a span takes once for all its entries. l is from 0 to 1. */
function srgbIn(cells: Uint8Array, least: Float64Array, l: number): number {
  let byte = cells[(l * SRGB_CELLS) | 0];
  while (l >= least[byte + 1]) {
    byte++;
  }

  return byte;
}

function makeSrgbCells(): Uint8Array {
  const byteOf = (l: number) => Math.floor(255 * toSrgb(l));
  // By halving between doubles: the least whose byte is b, the first double up where it is no
  // longer below.
  const least = new Float64Array(257).fill(Number.POSITIVE_INFINITY);
  least[0] = 0;
  for (let b = 1; b < 256; b++) {
    if (byteOf(1) < b) {
      break;
    }

    let low = least[b - 1];
    let high = 1;
    for (;;) {
      const middle = low + (high - low) / 2;
      if (middle <= low || middle >= high) {
        break;
      }

      if (byteOf(middle) >= b) {
        high = middle;
      } else {
        low = middle;
      }
    }

    least[b] = high;
  }

  const cells = new Uint8Array(SRGB_CELLS + 1);
  let byte = 0;
  for (let c = 0; c <= SRGB_CELLS; c++) {
    const low = c / SRGB_CELLS;
    while (low >= least[byte + 1]) {
      byte++;
    }

    cells[c] = byte;
  }

  srgbLeast = least;
  srgbCells = cells;
  return cells;
}

/** A region of a shape, in its pixels: where radialPixels computes a radial gradient. */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A radial gradient over `region` of the shape, `columns` by `rows` pixels,
 * as premultiplied ARGB: each the ramp's entry (radialIndex) at its top left
 * corner, where Flash samples a pixel. `m` maps the gradient square to the
 * shape. The fill program finds the same place for each fragment
 * (programs.ts, radialPlace); this is the reference its numbers are held
 * to, adl's.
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
  const out = new Uint32Array(columns * rows);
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
      const t = radialPlace(ia * x + ic * y, ib * x + id * y, f);
      out[j * columns + i] = colors[radialIndex(t, spread, f)];
    }
  }

  return out;
}

/** Where (px, py) lies from the focal point (f, 0) to the unit circle along the ray through it: 0 at the focus, 1 on the circle. */
export function radialPlace(px: number, py: number, f: number): number {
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
  return spreadEntry(Math.floor(t * 256), spread);
}

/**
 * A radial gradient's entry for place t, spread as index's, about a focal
 * point at `focal`. adl rounds a radial's place to the nearest entry where
 * it floors a linear one's, and pads one centred with entry 8 out to where
 * its place reaches it: a disc of 8, not a point of 0, at its centre, the
 * same width in entries however large it is drawn. A focus off the centre
 * reads down to 0 beside it.
 */
export function radialIndex(t: number, spread: number, focal: number): number {
  const p = Math.floor(t * 256 + 0.5);
  return Math.max(leastEntry({ radial: true, spread, focal }), spreadEntry(p, spread));
}

/** The least entry a padded radial gradient centred on its circle reads (radialIndex). */
const RADIAL_LEAST = 8;

/** The least entry `fill`'s ramp is read at, a radial one's (radialIndex), 0 for the rest. */
export function leastEntry(fill: { radial: boolean; spread: number; focal: number }): number {
  return fill.radial && fill.spread === 0 && fill.focal === 0 ? RADIAL_LEAST : 0;
}

/** Entry p of a ramp spread as index's: clamped, wrapped or mirrored into it. */
function spreadEntry(p: number, spread: number): number {
  if (spread === 2) {
    return ((p % 256) + 256) % 256;
  }

  if (spread === 1) {
    const m = ((p % 512) + 512) % 512;
    return m < 256 ? m : 511 - m;
  }

  return Math.max(0, Math.min(255, p));
}
