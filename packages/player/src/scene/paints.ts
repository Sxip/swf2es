// The textures a shape's paints sample (RenderView): a bitmap store's
// pixels, uploaded again as they change, and a gradient's ramp or radial
// texture, kept by the region it covers. A store's texture is also its GPU
// copy (GpuCopy), which BitmapData.draw draws into on the GPU (RenderView's
// drawInto): it then holds the store's pixels alone, is shown as it is and
// never let go of for being idle, till a script reads the pixels back.
import type { ColorTransform } from "@swf2es/format";
import {
  CLAMP,
  IDLE_FRAMES,
  MESH,
  MIRROR,
  REPEAT,
  SMOOTH,
  type TextureHandle,
  type Textures,
} from "@swf2es/render";
import { argbOf, BitmapStore, characterStore, type GpuCopy, rgbaInto } from "../bitmap/bitmap.js";
import type { PixelRect } from "../bitmap/pixel-rect.js";
import { sameColor } from "../display/color.js";
import {
  type Region as Area,
  NO_ENTRY,
  radialIndices,
  ramp,
  transformedStops,
} from "../display/gradients.js";
import type { GradientFill } from "../display/shapes.js";
import { moveLast, same } from "../display/value-lists.js";
import { type BitmapSampling, type PartPaint, radialTexels } from "./shapes.js";

/**
 * How many frames a gradient's texture may go undrawn: a morph tweening a
 * gradient makes a new one for each ratio, up to a megabyte each, which
 * the usual idle frames would hold hundreds of.
 */
export const GRADIENT_IDLE_FRAMES = 30;

/**
 * Regions, and colour transforms taken into its stops, a gradient's textures
 * are kept for, as a shape that changes draws it over them.
 */
const GRADIENT_REGIONS = 8;

/** A gradient's texture, kept by the region it covers and the colour taken into its stops. */
interface KeptGradient {
  region: Area | null;
  ct: ColorTransform | null;
  handle: TextureHandle;
  /** The texture's size: 256 by 1 for a ramp. */
  width: number;
  height: number;
  /**
   * A radial one's ramp entries (radialIndices) where a colour is taken
   * into its stops, which its region's textures under other colours share.
   */
  indices: Uint16Array | null;
  /** Whether it is a line texture (Textures.addLine). */
  line: boolean;
}

/** A texture made of pixels that change: a store's, kept as of its version. */
interface Kept {
  handle: TextureHandle;
  version: number;
  /** The texture as the store's GPU copy, once drawn into on the GPU. */
  copy: StoreCopy | null;
  /** Whether it is kept however long it goes undrawn, as it holds what was drawn alone. */
  pinned: boolean;
}

/** What a store's GPU copy asks of the renderer, on textures by id; each null or false where it cannot. */
export interface StoreGpu {
  /** Texture `id`'s `width` by `height` texels read back, premultiplied RGBA. */
  read(id: number, width: number, height: number): Uint8Array | null;
  /** A rectangle of texture `id` cleared to `pixel`, premultiplied ARGB. */
  fill(id: number, rect: PixelRect, pixel: number): boolean;
  /** A rectangle of texture `from` copied to (dx, dy) of `to`, as a memmove where they are one. */
  copy(from: number, rect: PixelRect, to: number, dx: number, dy: number): boolean;
}

/** A store's texture as its GPU copy: what a draw left there, read back as a script reads the store. */
class StoreCopy implements GpuCopy {
  version = -1;

  constructor(
    private readonly paints: Paints,
    private readonly store: BitmapStore,
    readonly handle: TextureHandle,
  ) {}

  read(): Uint32Array {
    const bytes = this.paints.readStore(this.handle, this.store.width, this.store.height);
    // Gone with a lost context: what the CPU held before the draws.
    if (!bytes) {
      return this.store.lostOnGpu(this);
    }

    this.paints.readBack(this.store);
    return argbOf(bytes);
  }

  copy(source: BitmapStore, rect: PixelRect, dx: number, dy: number): boolean {
    return this.paints.copyStore(source, rect, this.handle, dx, dy);
  }

  fill(rect: PixelRect, pixel: number): boolean {
    return this.paints.fillStore(this.handle, rect, pixel);
  }

  destroy(): void {
    this.paints.release(this.store, this.handle);
  }
}

/** Bitmaps' and gradients' textures, made as first drawn and kept while they are. */
export class Paints {
  private readonly stores = new WeakMap<BitmapStore, Kept>();
  /**
   * Each gradient's textures, by the region a radial one covers (null for a linear one) and the
   * colour transform taken into its stops (null for none), the latest used last.
   */
  private readonly gradients = new WeakMap<GradientFill, KeptGradient[]>();
  /** The ramp a gradient's texture is made of, and it in RGBA, one entry past it clear. */
  private readonly colors = new Uint32Array(256);
  private readonly rampBytes = new Uint8Array((NO_ENTRY + 1) * 4);
  private readonly rampWords = new Uint32Array(this.rampBytes.buffer);

  /** A store's texture held for draws alone let go of if the store is collected undisposed. */
  private readonly collected = new FinalizationRegistry<TextureHandle>((handle) => {
    if (this.textures.alive(handle)) {
      this.textures.remove(handle.id);
    }
  });

  constructor(
    private readonly textures: Textures,
    private readonly gpu: StoreGpu | null = null,
  ) {}

  /**
   * The texture a part's paint or mesh samples: its bitmap's, else null till
   * it is decoded, or its gradient's, its stops transformed by `stopColor`
   * unless that is null.
   */
  paintTexture(part: PartPaint, stopColor: ColorTransform | null = null): TextureHandle | null {
    if (part.mesh) {
      const store = part.mesh.image;
      return store.disposed ? null : this.storeTexture(store);
    }

    const paint = part.paint as BitmapSampling | GradientFill;
    if (paint.type === "image") {
      const store = paint.image instanceof BitmapStore ? paint.image : characterStore(paint.image);
      return store && !store.disposed ? this.storeTexture(store) : null;
    }

    return this.gradientTexture(paint, part.region, stopColor);
  }

  /**
   * `store`'s texture, its pixels as drawn (`drawable`) uploaded again if
   * they changed since, converted into the bytes the texture keeps (Textures'
   * `bytes`), so that a store drawn into every frame allocates none. A
   * store still of the one colour it was made (`solidPixel`) is made by
   * clearing the texture to it, with no pixels made, converted or uploaded.
   */
  storeTexture(store: BitmapStore, idle?: number): TextureHandle {
    const kept = this.stores.get(store);
    if (kept && this.textures.alive(kept.handle)) {
      const id = kept.handle.id;
      // What was drawn, filled or copied into the texture is newest there: shown as it is.
      if (kept.copy !== null && store.gpu === kept.copy && store.newerOnGpu) {
        kept.version = store.version;
        return kept.handle;
      }

      if (kept.version !== store.version) {
        // Counted current only once set: pixels that could not be made are asked for again.
        this.textures.set(id, store.width, store.height, this.bytesOf(store, id), idle);
        kept.version = store.version;
        store.uploaded();
      } else if (idle !== undefined) {
        this.textures.idleWithin(id, idle);
      }

      return kept.handle;
    }

    // A texture a draw alone wrote, gone with a lost context: the CPU's pixels are the store's again.
    if (kept?.copy && store.gpu === kept.copy) {
      store.lostOnGpu(kept.copy);
    }

    if (kept?.copy) {
      store.copies.delete(kept.copy);
    }

    if (kept) {
      this.collected.unregister(kept);
    }

    const solid = store.holdsAlpha ? null : store.solidPixel;
    const handle =
      solid === null
        ? this.textures.add(store.width, store.height, this.bytesOf(store, -1), idle)
        : this.textures.addFilled(store.width, store.height, solid, idle);
    // The texture holds the pixels now: a library bitmap's go till they are read, made again then.
    store.uploaded();
    this.stores.set(store, { handle, version: store.version, copy: null, pinned: false });
    return handle;
  }

  /**
   * `store` drawn into on the GPU, its texture (`storeTexture`) the newest
   * of its pixels now: kept however long it goes undrawn, till they are
   * read back, the store disposed or collected.
   */
  drawn(store: BitmapStore): void {
    const kept = this.stores.get(store);
    if (!kept) {
      return;
    }

    if (!kept.copy) {
      kept.copy = new StoreCopy(this, store, kept.handle);
      store.copies.add(kept.copy);
    }

    store.drawnOnGpu(kept.copy);
    kept.version = store.version;
    if (!kept.pinned) {
      kept.pinned = true;
      this.textures.idleFor(kept.handle.id, Number.POSITIVE_INFINITY);
      this.collected.register(store, kept.handle, kept);
    }
  }

  /**
   * `store`'s texture read back: the CPU holds the pixels again, and the
   * texture goes idle as any other.
   */
  readBack(store: BitmapStore): void {
    const kept = this.stores.get(store);
    if (kept?.pinned) {
      kept.pinned = false;
      this.collected.unregister(kept);
      this.textures.idleFor(kept.handle.id, IDLE_FRAMES);
    }
  }

  /** Texture `handle`'s pixels read back for a store `width` by `height`; null once it is gone. */
  readStore(handle: TextureHandle, width: number, height: number): Uint8Array | null {
    return this.gpu && this.textures.alive(handle) ? this.gpu.read(handle.id, width, height) : null;
  }

  /** `rect` of texture `handle` cleared to `pixel`: a store's fill on the GPU. */
  fillStore(handle: TextureHandle, rect: PixelRect, pixel: number): boolean {
    return !!this.gpu && this.textures.alive(handle) && this.gpu.fill(handle.id, rect, pixel);
  }

  /**
   * `rect` of `source` copied to (dx, dy) of texture `handle`, a store's
   * copy on the GPU: the source's texture first made of its pixels where
   * they are newer, as when it is drawn. Not from an opaque store holding
   * alpha, whose texture holds its pixels as drawn, not as they are.
   */
  copyStore(
    source: BitmapStore,
    rect: PixelRect,
    handle: TextureHandle,
    dx: number,
    dy: number,
  ): boolean {
    if (!this.gpu || !this.textures.alive(handle) || source.disposed || source.holdsAlpha) {
      return false;
    }

    const from = this.storeTexture(source);
    return this.textures.alive(handle) && this.gpu.copy(from.id, rect, handle.id, dx, dy);
  }

  /** `store`'s texture let go of, as the store is disposed. */
  release(store: BitmapStore, handle: TextureHandle): void {
    const kept = this.stores.get(store);
    if (kept?.handle === handle) {
      this.stores.delete(store);
      this.collected.unregister(kept);
    }

    if (this.textures.alive(handle)) {
      this.textures.remove(handle.id);
    }
  }

  /**
   * `store`'s pixels as drawn, in bytes Textures lends for texture `id`: an
   * opaque store holding alpha made opaque as they are converted, rather
   * than through a copy of its own.
   */
  private bytesOf(store: BitmapStore, id: number): Uint8Array {
    const pixels = store.texels;
    const bytes = this.textures.bytes(pixels.length * 4, id);
    rgbaInto(pixels, bytes, store.holdsAlpha);
    return bytes;
  }

  /**
   * A gradient's texture: a linear one's ramp of 256 colours, a radial one
   * computed over its region, a texel a pixel up to 512 a side
   * (display/gradients.ts); its stops transformed by `ct` first, unless null.
   * A linear one's under a colour is a line texture (Textures.addLine),
   * which instances under many colours share a slot of the fill program in.
   */
  private gradientTexture(
    fill: GradientFill,
    region: Area | null,
    ct: ColorTransform | null,
  ): TextureHandle {
    let made = this.gradients.get(fill);
    if (!made) {
      made = [];
      this.gradients.set(fill, made);
    }

    // By its region's numbers, the latest used first: a fill is drawn over one region, or a few
    // as its shape changes.
    let known: KeptGradient | null = null;
    for (let i = made.length - 1; i >= 0; i--) {
      const r = made[i].region;
      if (
        (r === region ||
          (r &&
            region &&
            same(r.x, region.x) &&
            same(r.y, region.y) &&
            same(r.width, region.width) &&
            same(r.height, region.height))) &&
        sameColor(made[i].ct, ct)
      ) {
        known = i === made.length - 1 ? made[i] : moveLast(made, i);
        break;
      }
    }

    if (known && this.textures.alive(known.handle)) {
      return known.handle;
    }

    const colors = ramp(
      ct ? transformedStops(fill.stops, ct) : fill.stops,
      fill.linearRgb,
      this.colors,
    );
    const radial = fill.radial ? region : null;
    const width = radial ? radialTexels(radial.width) : colors.length;
    const height = radial ? radialTexels(radial.height) : 1;
    const line = ct !== null && !radial;
    // A texture of its kind let go of as makeRoom would let it go, filled again rather than
    // removed for one made anew: instances whose colours change every frame make as many each
    // frame, which a texture made and deleted for each cost the GPU far more than its texels.
    // Refilled without makeRoom, a list past GRADIENT_REGIONS, as a frame of many instances
    // leaves it, keeps its length till its textures go idle (GRADIENT_IDLE_FRAMES).
    const reused = known ? null : this.reusable(made, width, height, line);
    const bytes = this.textures.bytes(width * height * 4, reused ? reused.handle.id : -1);
    let indices: Uint16Array | null = null;
    if (radial) {
      indices = ct ? this.sharedIndices(made, radial) : null;
      indices ??= radialIndices(fill.matrix, fill.focal, fill.spread, radial, width, height);
      this.radialInto(bytes, indices, colors);
    } else {
      rgbaInto(colors, bytes);
    }

    const kept = ct ? indices : null;
    if (reused) {
      const id = reused.handle.id;
      this.textures.refill(id, width, height, bytes, GRADIENT_IDLE_FRAMES);
      // Named now, so that no draw later in the frame takes it as well.
      this.textures.use(id);
      reused.region = region && { ...region };
      reused.ct = ct && { ...ct };
      reused.indices = kept;
      moveLast(made, made.indexOf(reused));
      return reused.handle;
    }

    // A line where there is one left, else a texture of its own.
    const lineHandle = line ? this.textures.addLine(bytes, GRADIENT_IDLE_FRAMES) : null;
    const handle = lineHandle ?? this.textures.add(width, height, bytes, GRADIENT_IDLE_FRAMES);
    // Its region's texture made again, or a new region's kept: those let go of forgotten, and the
    // least lately used past GRADIENT_REGIONS (makeRoom).
    if (known) {
      known.handle = handle;
      known.line = lineHandle !== null;
      known.indices = kept;
    } else {
      this.makeRoom(made);
      made.push({
        region: region && { ...region },
        ct: ct && { ...ct },
        handle,
        width,
        height,
        indices: kept,
        line: lineHandle !== null,
      });
    }

    return handle;
  }

  /**
   * Whether texture `id` may not be let go of: named by a draw not yet
   * executed (usedSinceDrawn), whose id a texture made after would take, or
   * by the last frame, whose draws its spans copy.
   */
  private inUse(id: number): boolean {
    const textures = this.textures;
    return textures.usedSinceDrawn(id) || textures.usedIn(id) === textures.frame - 1;
  }

  /**
   * The least lately used of a gradient's textures `width` by `height`, a
   * line or not as `line` says, that makeRoom would let go of, where the
   * list is full.
   */
  private reusable(
    list: KeptGradient[],
    width: number,
    height: number,
    line: boolean,
  ): KeptGradient | null {
    if (list.length < GRADIENT_REGIONS) {
      return null;
    }

    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (
        e.line === line &&
        e.width === width &&
        e.height === height &&
        this.textures.alive(e.handle) &&
        !this.inUse(e.handle.id)
      ) {
        return e;
      }
    }

    return null;
  }

  /** The ramp entries a texture of the gradient over `region` under another colour keeps. */
  private sharedIndices(list: KeptGradient[], region: Area): Uint16Array | null {
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      const r = e.region;
      if (
        e.indices &&
        r &&
        same(r.x, region.x) &&
        same(r.y, region.y) &&
        same(r.width, region.width) &&
        same(r.height, region.height)
      ) {
        return e.indices;
      }
    }

    return null;
  }

  /**
   * A radial gradient's texels into `bytes`, RGBA: each its entry of
   * `colors`, as radialPixels takes it, and clear for NO_ENTRY. Copied a
   * word at a time from the ramp in RGBA, whatever the byte order.
   */
  private radialInto(bytes: Uint8Array, indices: Uint16Array, colors: Uint32Array): void {
    rgbaInto(colors, this.rampBytes);
    const entries = this.rampWords;
    const out = new Uint32Array(bytes.buffer, bytes.byteOffset, indices.length);

    for (let i = 0; i < indices.length; i++) {
      out[i] = entries[indices[i]];
    }
  }

  /**
   * Room made in a gradient's `list` for one more: textures let go of
   * forgotten, then the least lately used past GRADIENT_REGIONS removed,
   * but never one in use (inUse). Many instances of a fill under as many
   * colour transforms (transformsStops) so keep a texture each;
   * BitmapData.draw run with no frame drawn, on a hidden page, keeps no more
   * than its own.
   */
  private makeRoom(list: KeptGradient[]): void {
    if (list.length < GRADIENT_REGIONS) {
      return;
    }

    const textures = this.textures;
    let kept = 0;
    for (let i = 0; i < list.length; i++) {
      if (textures.alive(list[i].handle)) {
        list[kept++] = list[i];
      }
    }

    list.length = kept;

    for (let i = 0; i < list.length && list.length >= GRADIENT_REGIONS; ) {
      const id = list[i].handle.id;
      if (this.inUse(id)) {
        i++;
        continue;
      }

      textures.remove(id);
      list.splice(i, 1);
    }
  }
}

/**
 * How a part's paint is sampled. A bitmap fill, or a mesh's bitmap:
 * smoothed if it asks and `smoothing` (RenderView.smoothing), repeated or
 * clamped. A linear gradient's ramp: texel by texel, spread as it wraps; a
 * radial one's, smoothed.
 */
export function paintSampler(part: PartPaint, smoothing: boolean): number {
  const mesh = part.mesh;
  if (mesh) {
    return MESH | (mesh.smooth && smoothing ? SMOOTH : 0) | (mesh.repeat ? REPEAT : CLAMP);
  }

  const paint = part.paint as BitmapSampling | GradientFill;
  if (paint.type === "image") {
    return (paint.smooth && smoothing ? SMOOTH : 0) | (paint.repeat ? REPEAT : CLAMP);
  }

  if (paint.radial) {
    return SMOOTH | CLAMP;
  }

  return paint.spread === 1 ? MIRROR : paint.spread === 2 ? REPEAT : CLAMP;
}
