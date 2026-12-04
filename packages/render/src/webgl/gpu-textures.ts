import type { GlState } from "@swf2es/context3d/device";
import { ROW_FLOATS, ROWS_A_LINE, type Rows } from "../rows.js";
import { MIRROR, REPEAT, SMOOTH } from "../scene.js";
import { LINE_TEXELS, type Textures } from "../textures.js";
import { OUTLINE_ROW, OUTLINE_UNIT, ROW_TEXELS, TEXTURE_UNIT } from "./programs.js";

/**
 * The textures the programs read: the registry's, uploaded as they are
 * added or change, and the samplers they are read through; the rows, a
 * float texture uploaded once a frame; and advanced text's outlines.
 */
export class GpuTextures {
  private readonly gl: WebGL2RenderingContext;
  private readonly state: GlState;
  /** The textures uploaded, by the registry's ids, and their sizes; the samplers made, by their bits. */
  textures: (WebGLTexture | null)[] = [];
  private sizes: number[] = [];
  private samplers: (WebGLSampler | null)[] = [];
  rowsTexture!: WebGLTexture;
  private rowLines = 0;
  /** Advanced text's outlines (uploadOutlines), on OUTLINE_UNIT for the glyph program. */
  outlines: WebGLTexture | null = null;
  /** The outlines uploaded: of which epoch, how many segments, and the texture's rows. */
  private outlineEpoch = -1;
  private outlineCount = 0;
  private outlineRows = 0;
  /**
   * The lines' texture (Textures.addLine), which each line texture's id
   * names in `textures`, the bytes of its lines as uploaded, and how many
   * lines it has room for.
   */
  private lines: WebGLTexture | null = null;
  private lineBytes = new Uint8Array(0);
  private lineRoom = 0;

  constructor(gl: WebGL2RenderingContext, state: GlState) {
    this.gl = gl;
    this.state = state;
  }

  /** The rows' texture made, and none other yet, as the context comes or comes back. */
  setUp(): void {
    const gl = this.gl;
    this.outlines = null;
    this.outlineEpoch = -1;
    this.outlineCount = 0;
    this.outlineRows = 0;
    this.lines = null;
    this.lineBytes = new Uint8Array(0);
    this.lineRoom = 0;
    this.textures = [];
    this.samplers = [];
    this.rowsTexture = gl.createTexture() as WebGLTexture;
    this.state.bindTexture(0, this.rowsTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.rowLines = 0;
  }

  /** Whether texture `id` of the frame's is there, for a filter that reads it. */
  readonly hasTexture = (id: number) => id >= 0 && (this.textures[id] ?? null) !== null;

  /**
   * Advanced text's outlines (GeometryData.glyphs), `count` segments of four floats each
   * in `data`, as the player's store holds them: uploaded whole for another
   * `epoch` or a larger store, else the rows added since.
   */
  uploadOutlines(data: Float32Array, count: number, epoch: number): void {
    const gl = this.gl;
    if (gl.isContextLost() || count === 0) {
      return;
    }

    const rows = data.length / 4 / OUTLINE_ROW;
    let from = epoch === this.outlineEpoch ? this.outlineCount : 0;
    if (!this.outlines || rows !== this.outlineRows) {
      if (this.outlines) {
        this.state.dropTexture(this.outlines);
        gl.deleteTexture(this.outlines);
      }

      this.outlines = gl.createTexture() as WebGLTexture;
      this.state.bindTexture(OUTLINE_UNIT, this.outlines);
      this.state.activeTexture(OUTLINE_UNIT);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, OUTLINE_ROW, rows);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.outlineRows = rows;
      from = 0;
    }

    if (from < count) {
      const first = Math.floor(from / OUTLINE_ROW);
      const height = Math.ceil(count / OUTLINE_ROW) - first;
      this.state.bindTexture(OUTLINE_UNIT, this.outlines);
      this.state.activeTexture(OUTLINE_UNIT);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        first,
        OUTLINE_ROW,
        height,
        gl.RGBA,
        gl.FLOAT,
        data,
        first * OUTLINE_ROW * 4,
      );
    }

    this.outlineEpoch = epoch;
    this.outlineCount = count;
  }

  /**
   * The textures removed since the last frame deleted, and those added or
   * changed uploaded, their pixels let go; one of a single colour made with
   * no pixels and cleared to it by `clear`, on the texture made.
   */
  uploadTextures(
    textures: Textures,
    clear: (id: number, width: number, height: number, pixel: number) => void,
  ): void {
    const gl = this.gl;
    for (const id of textures.removed) {
      const texture = this.textures[id];
      // A line's is the lines' texture, which others' lines are in.
      if (texture && texture !== this.lines) {
        this.state.dropTexture(texture);
        gl.deleteTexture(texture);
      }

      this.textures[id] = null;
    }

    textures.removed.length = 0;

    // The lines a frame added or set, from the first to the one past the last, uploaded in one
    // call after the rest; all of them where the texture was made larger.
    let linesFrom = Number.POSITIVE_INFINITY;
    let linesTo = 0;
    const grown = textures.lines > this.lineRoom;
    if (grown) {
      this.growLines(textures.lines);
    }

    for (const id of textures.pending) {
      const data = textures.get(id);
      const fill = data?.pixels ? null : (data?.fill ?? null);
      if (!data || (!data.pixels && !data.source && fill === null)) {
        continue;
      }

      if (data.line !== undefined && data.pixels instanceof Uint8Array) {
        this.lineBytes.set(data.pixels.subarray(0, LINE_TEXELS * 4), data.line * LINE_TEXELS * 4);
        this.textures[id] = this.lines;
        linesFrom = Math.min(linesFrom, data.line);
        linesTo = Math.max(linesTo, data.line + 1);
        data.pixels = null;
        continue;
      }

      let texture = this.textures[id];
      if (!texture) {
        texture = gl.createTexture() as WebGLTexture;
        this.textures[id] = texture;
        this.sizes[id * 2] = -1;
      }

      this.state.bindTexture(TEXTURE_UNIT, texture);
      this.state.activeTexture(TEXTURE_UNIT);
      if (data.source) {
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        try {
          if (this.sizes[id * 2] === data.width && this.sizes[id * 2 + 1] === data.height) {
            gl.texSubImage2D(
              gl.TEXTURE_2D,
              0,
              0,
              0,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              data.source as TexImageSource,
            );
          } else {
            gl.texImage2D(
              gl.TEXTURE_2D,
              0,
              gl.RGBA8,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              data.source as TexImageSource,
            );
          }
          this.sizes[id * 2] = data.width;
          this.sizes[id * 2 + 1] = data.height;
        } catch {
          // A closed or tainted host picture must not strand all subsequent texture updates.
          if (this.sizes[id * 2] < 0) {
            this.state.dropTexture(texture);
            gl.deleteTexture(texture);
            this.textures[id] = null;
          }
        } finally {
          data.source = null;
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        }
        continue;
      }

      // Floats, a kernel's image, make the texture again each time, as bytes may follow them.
      if (data.pixels instanceof Float32Array) {
        this.sizes[id * 2] = -1;
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA32F,
          data.width,
          data.height,
          0,
          gl.RGBA,
          gl.FLOAT,
          data.pixels,
        );
        data.pixels = null;
        continue;
      }

      if (fill !== null) {
        // WebGL makes a texture given no pixels clear: a clear fill needs nothing more, nor a
        // framebuffer bound for it.
        const made = this.sizes[id * 2] !== data.width || this.sizes[id * 2 + 1] !== data.height;
        if (made) {
          this.sizes[id * 2] = data.width;
          this.sizes[id * 2 + 1] = data.height;
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA8,
            data.width,
            data.height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            null,
          );
        }

        data.fill = null;
        if (!made || fill !== 0) {
          clear(id, data.width, data.height, fill);
        }

        continue;
      }

      // Pixels of the same size go into the texture there is; another size makes it again.
      if (this.sizes[id * 2] === data.width && this.sizes[id * 2 + 1] === data.height) {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          data.width,
          data.height,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          data.pixels,
        );
        data.pixels = null;
        continue;
      }

      this.sizes[id * 2] = data.width;
      this.sizes[id * 2 + 1] = data.height;
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        data.width,
        data.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        data.pixels,
      );
      data.pixels = null;
    }

    textures.pending.length = 0;

    if (grown || linesTo > 0) {
      this.uploadLines(grown ? 0 : linesFrom, grown ? this.lineRoom : linesTo);
    }
  }

  /**
   * The lines' texture made with room for `lines` at least, twice what it had
   * or more, its lines kept: the same texture, which every line's id names.
   */
  private growLines(lines: number): void {
    const room = Math.max(32, lines, this.lineRoom * 2);
    const bytes = new Uint8Array(room * LINE_TEXELS * 4);
    bytes.set(this.lineBytes);
    this.lineBytes = bytes;
    this.lineRoom = room;
    this.lines ??= this.gl.createTexture() as WebGLTexture;
  }

  /** Lines `from` up to `to` of the lines' texture uploaded; all of them, made anew, from 0 to its room. */
  private uploadLines(from: number, to: number): void {
    const gl = this.gl;
    this.state.bindTexture(TEXTURE_UNIT, this.lines);
    this.state.activeTexture(TEXTURE_UNIT);
    if (from === 0 && to === this.lineRoom) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        LINE_TEXELS,
        this.lineRoom,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.lineBytes,
      );
      return;
    }

    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      from,
      LINE_TEXELS,
      to - from,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.lineBytes,
      from * LINE_TEXELS * 4,
    );
  }

  /** The sampler for `bits` (SMOOTH, and REPEAT or MIRROR), made as first asked for. */
  sampler(bits: number): WebGLSampler {
    const known = this.samplers[bits];
    if (known) {
      return known;
    }

    const gl = this.gl;
    const sampler = gl.createSampler() as WebGLSampler;
    const filter = bits & SMOOTH ? gl.LINEAR : gl.NEAREST;
    const wrap = bits & REPEAT ? gl.REPEAT : bits & MIRROR ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
    gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, filter);
    gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, filter);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, wrap);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, wrap);
    this.samplers[bits] = sampler;
    return sampler;
  }

  /** The rows a frame wrote, uploaded in one call, the texture made taller first if they need it. */
  uploadRows(rows: Rows): void {
    const gl = this.gl;
    const lines = Math.max(1, Math.ceil(rows.count / ROWS_A_LINE));
    const width = ROWS_A_LINE * ROW_TEXELS;
    this.state.bindTexture(0, this.rowsTexture);
    this.state.activeTexture(0);
    if (lines > this.rowLines) {
      this.rowLines = Math.max(lines, this.rowLines * 2);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, this.rowLines, 0, gl.RGBA, gl.FLOAT, null);
    }

    if (rows.count > 0) {
      // Whole lines: the data holds ROW_FLOATS a row for as many rows as its lines hold.
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        width,
        lines,
        gl.RGBA,
        gl.FLOAT,
        rows.data.subarray(0, lines * ROWS_A_LINE * ROW_FLOATS),
      );
    }
  }

  /** The textures made on the context, deleted. */
  destroy(): void {
    const gl = this.gl;
    gl.deleteTexture(this.rowsTexture);
    if (this.outlines) {
      gl.deleteTexture(this.outlines);
    }

    for (const texture of this.textures) {
      if (texture && texture !== this.lines) {
        gl.deleteTexture(texture);
      }
    }

    if (this.lines) {
      gl.deleteTexture(this.lines);
    }

    for (const sampler of this.samplers) {
      if (sampler) {
        gl.deleteSampler(sampler);
      }
    }
  }
}
