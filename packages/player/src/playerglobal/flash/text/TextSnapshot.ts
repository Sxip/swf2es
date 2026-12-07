// A snapshot's search indices count authored glyphs across the container's
// direct static texts, including those on another line or in another text.
import type { Matrix } from "@swf2es/format";
import { avm2 } from "@swf2es/runtime";
import { Container, StaticTextObject } from "../../../display/display.js";
import { CONTENT } from "../../../display/displayobject.js";
import { concat, halfEven } from "../../../display/geometry.js";
import type { StaticTextCharacter } from "../../../display/timeline.js";
import type { Scripting } from "../../../scripting.js";
import type { PlacedGlyph, StaticGlyphs } from "../../../text/static.js";
import { onStage } from "../display/DisplayObject.js";

interface SnapshotSpan {
  start: number;
  end: number;
  firstBreak: number;
  object: StaticTextObject;
  definition: StaticTextCharacter;
  placed: StaticGlyphs;
  recordEnds?: number[];
}

export function textSnapshotOf(s: Scripting, container: Container): avm2.AsObject {
  const snapshot = s.rt.constructNative(s.rt.classNamed("flash.text::TextSnapshot"));
  const spans: SnapshotSpan[] = [];
  const attached = onStage(s, container);
  let text = "";
  for (const child of container.children) {
    if (!(child instanceof StaticTextObject)) {
      continue;
    }

    const placed = child.glyphs;
    const start = text.length;
    let firstBreak = -1;
    if (placed.text?.length === placed.glyphs.length) {
      text += placed.text;
    } else {
      // StaticText.text inserts line feeds at pen moves. Search indices only count glyphs.
      const firstY = placed.glyphs[0]?.y;
      for (const { glyph, y } of placed.glyphs) {
        if (firstBreak < 0 && y !== firstY) {
          firstBreak = text.length;
        }

        text += String.fromCharCode(glyph.code);
      }
    }

    // Even an off-stage snapshot clears the selection seen by earlier snapshots.
    if (placed.selected) {
      placed.selected = undefined;
      placed.selectedCount = 0;
      child.invalidate(CONTENT);
    }

    placed.selectColor = undefined;
    if (attached && text.length > start) {
      spans.push({
        start,
        end: text.length,
        firstBreak,
        object: child,
        definition: child.definition,
        placed,
      });
    }
  }

  snapshot.$snapshotSpans = spans;
  let path: string[] | null = null;
  if (spans.length) {
    path = [];
    for (let o: Container | null = container; o && o !== s.stage; o = o.parent) {
      path.push(o.name);
    }
  }

  snapshot.$snapshotPath = path;
  snapshot.$snapshotText = text;
  return snapshot;
}

/** From the authored glyph coordinates in twips to the snapshot container in pixels. */
function glyphMatrix(span: SnapshotSpan): Matrix {
  const local = span.definition.definition.matrix;
  const m = concat({ ...local, tx: local.tx / 20, ty: local.ty / 20 }, span.object.matrix);
  m.a /= 20;
  m.b /= 20;
  m.c /= 20;
  m.d /= 20;
  return m;
}

/** Flash reports the transformed corners to the nearest twip. */
const twip = (v: number): number => halfEven(v * 20) / 20;

class GlyphBox {
  x0 = 0;
  y0 = 0;
  x1 = 0;
  y1 = 0;
  x2 = 0;
  y2 = 0;
  x3 = 0;
  y3 = 0;
  x = 0;
  y = 0;

  set(m: Matrix, g: PlacedGlyph): void {
    const scale = g.height / g.font.em;
    const advance = g.glyph.advance * scale;
    const top = -g.font.ascent * scale;
    const bottom = g.font.descent * scale;
    this.x = m.a * g.x + m.c * g.y + m.tx;
    this.y = m.b * g.x + m.d * g.y + m.ty;
    this.x0 = twip(this.x + m.c * bottom);
    this.y0 = twip(this.y + m.d * bottom);
    this.x1 = twip(this.x + m.a * advance + m.c * bottom);
    this.y1 = twip(this.y + m.b * advance + m.d * bottom);
    this.x2 = twip(this.x + m.a * advance + m.c * top);
    this.y2 = twip(this.y + m.b * advance + m.d * top);
    this.x3 = twip(this.x + m.c * top);
    this.y3 = twip(this.y + m.d * top);
  }
}

/** Flash resolves the saved instance names again when the snapshot reads the display list. */
function snapshotOwner(stage: Container | null, path: string[] | null): Container | null {
  if (!path) {
    return null;
  }

  let owner = stage;
  for (let i = path.length - 1; owner && i >= 0; i--) {
    const name = path[i];
    let child: Container | null = null;
    for (const candidate of owner.children) {
      if (candidate.name === name) {
        child = candidate instanceof Container ? candidate : null;
        break;
      }
    }

    owner = child;
  }

  return owner;
}

export function textSnapshotNatives(s: Scripting): avm2.Natives {
  const natives: avm2.Natives = {};

  class TextSnapshotNatives {
    declare $snapshotPath: string[] | null;
    declare $snapshotText: string;
    declare $snapshotSpans: SnapshotSpan[];
    declare $snapshotLower: string | undefined;

    get charCount(): number {
      return this.$snapshotText.length;
    }

    getText(beginIndex: number, endIndex: number, includeLineEndings = false): string {
      const text = this.$snapshotText;
      const spans = this.$snapshotSpans;
      if (!snapshotOwner(s.stage, this.$snapshotPath)) {
        return "";
      }

      // Flash includes the end character and clamps either end to an existing glyph.
      const begin = Math.max(0, Math.min(beginIndex, text.length - 1));
      const end = Math.max(begin, Math.min(endIndex, text.length - 1)) + 1;
      if (!includeLineEndings) {
        return text.slice(begin, end);
      }

      let result = "";
      for (const span of spans) {
        const from = Math.max(begin, span.start);
        const to = Math.min(end, span.end);
        if (from >= to) {
          continue;
        }

        // At the first pen move to another baseline, adl appends a newline
        // if the range stops there. A range crossing it omits that text.
        if (from < span.firstBreak && to > span.firstBreak) {
          continue;
        }

        if (result) {
          result += "\n";
        }

        result += text.slice(from, to);
        if (to === span.firstBreak) {
          result += "\n";
        }
      }

      return result;
    }

    getSelected(beginIndex: number, endIndex: number): boolean {
      const owner = snapshotOwner(s.stage, this.$snapshotPath);
      if (!owner) {
        return false;
      }

      const begin = Math.max(0, Math.min(this.$snapshotText.length - 1, beginIndex));
      const end = Math.max(begin + 1, endIndex);
      for (const { start, end: stop, placed, object } of this.$snapshotSpans) {
        if (object.parent === owner && placed.selected && begin < stop && start < end) {
          const to = Math.min(end, stop) - start;
          for (let i = Math.max(0, begin - start); i < to; i++) {
            if (placed.selected[i]) {
              return true;
            }
          }
        }
      }

      return false;
    }

    setSelected(beginIndex: number, endIndex: number, select: boolean): void {
      const owner = snapshotOwner(s.stage, this.$snapshotPath);
      if (!owner) {
        return;
      }

      const begin = Math.max(0, Math.min(this.$snapshotText.length - 1, beginIndex));
      const end = Math.max(begin + 1, endIndex);
      for (const span of this.$snapshotSpans) {
        const from = Math.max(begin, span.start) - span.start;
        const to = Math.min(end, span.end) - span.start;
        const placed = span.placed;
        if (span.object.parent !== owner || from >= to || (!select && !placed.selected)) {
          continue;
        }

        placed.selected ??= new Uint8Array(span.end - span.start);
        const bits = placed.selected;
        const value = select ? 1 : 0;
        let changed = 0;
        for (let i = from; i < to; i++) {
          if (bits[i] !== value) {
            bits[i] = value;
            changed++;
          }
        }

        if (changed) {
          placed.selectedCount = (placed.selectedCount ?? 0) + (select ? changed : -changed);
          if (!placed.selectedCount) {
            placed.selected = undefined;
          }

          span.object.invalidate(CONTENT);
        }
      }
    }

    getSelectedText(includeLineEndings = false): string {
      const owner = snapshotOwner(s.stage, this.$snapshotPath);
      if (!owner) {
        return "";
      }

      let result = "";
      for (const span of this.$snapshotSpans) {
        const bits = span.placed.selected;
        if (span.object.parent !== owner || !bits) {
          continue;
        }

        if (includeLineEndings && result) {
          result += "\n";
        }

        for (let i = bits.indexOf(1); i >= 0; i = bits.indexOf(1, i + 1)) {
          result += this.$snapshotText[span.start + i];
          if (
            includeLineEndings &&
            span.placed.glyphs[i + 1] &&
            span.placed.glyphs[i].y !== span.placed.glyphs[i + 1].y
          ) {
            result += "\n";
          }
        }
      }

      return result;
    }

    setSelectColor(hexColor = 0xffff00): void {
      const owner = snapshotOwner(s.stage, this.$snapshotPath);
      if (!owner) {
        return;
      }

      const color = (0xff000000 | hexColor) >>> 0;
      for (const { placed, object } of this.$snapshotSpans) {
        if (object.parent === owner && placed.selectColor !== color) {
          placed.selectColor = color;
          if (placed.selected) {
            object.invalidate(CONTENT);
          }
        }
      }
    }

    getTextRunInfo(beginIndex: number, endIndex: number): avm2.AsObject {
      const result: avm2.Value[] = [];
      const owner = snapshotOwner(s.stage, this.$snapshotPath);
      if (!owner) {
        return s.rt.array(result);
      }

      const length = this.$snapshotText.length;
      const from = Math.max(0, Math.min(length - 1, beginIndex));
      const to = Math.max(from, Math.min(length - 1, endIndex)) + 1;
      const box = new GlyphBox();
      for (const span of this.$snapshotSpans) {
        if (span.object.parent !== owner || span.end <= from || span.start >= to) {
          continue;
        }

        span.recordEnds ??= span.object.snapshotRecordEnds(span.definition);
        const ends = span.recordEnds;
        const m = glyphMatrix(span);
        let rec = 0;
        for (
          let i = Math.max(0, from - span.start);
          i < Math.min(span.placed.glyphs.length, to - span.start);
          i++
        ) {
          while (rec + 1 < ends.length && i >= ends[rec]) {
            rec++;
          }

          const g = span.placed.glyphs[i];
          box.set(m, g);
          result.push(
            s.rt.newObject([
              "indexInRun",
              i - (rec ? ends[rec - 1] : 0),
              "selected",
              Boolean(span.placed.selected?.[i]),
              "font",
              g.font.name,
              "color",
              g.color >>> 0,
              "height",
              g.height / 20,
              "matrix_a",
              m.a,
              "matrix_b",
              m.b,
              "matrix_c",
              m.c,
              "matrix_d",
              m.d,
              "matrix_tx",
              twip(box.x),
              "matrix_ty",
              twip(box.y),
              "corner0x",
              box.x0,
              "corner0y",
              box.y0,
              "corner1x",
              box.x1,
              "corner1y",
              box.y1,
              "corner2x",
              box.x2,
              "corner2y",
              box.y2,
              "corner3x",
              box.x3,
              "corner3y",
              box.y3,
            ]),
          );
        }
      }

      return s.rt.array(result);
    }

    hitTestTextNearPos(x: number, y: number, maxDistance = 0): number {
      const owner = snapshotOwner(s.stage, this.$snapshotPath);
      if (!owner) {
        return -1;
      }

      const px = Math.trunc(x * 20);
      const py = Math.trunc(y * 20);
      let nearest = -1;
      let limit = Math.trunc(Math.max(0, maxDistance) * 20) ** 2;
      for (const span of this.$snapshotSpans) {
        if (span.object.parent !== owner) {
          continue;
        }

        const m = glyphMatrix(span);
        const a = m.a * 20,
          b = m.b * 20,
          c = m.c * 20,
          d = m.d * 20;
        const det = a * d - b * c;
        const dx = px - m.tx * 20;
        const dy = py - m.ty * 20;
        const localX = (dx * d - dy * c) / det;
        const localY = (dy * a - dx * b) / det;
        for (let i = 0; i < span.placed.glyphs.length; i++) {
          const g = span.placed.glyphs[i];
          const scale = g.height / g.font.em;
          // Flash inverts the glyph placement before comparing font metrics.
          // A singular placement falls back to the identity in font space.
          const gx = det && scale ? (localX - g.x) / scale : px;
          const gy = det && scale ? (localY - g.y) / scale : py;
          if (gx >= 0 && gx <= g.glyph.advance && gy >= -g.font.ascent && gy <= g.font.descent) {
            return span.start + i;
          }

          if (limit > 0) {
            const cx = g.x + (g.glyph.advance * scale) / 2;
            const cy = g.y + ((g.font.descent - g.font.ascent) * scale) / 2;
            const gapX = halfEven((m.a * cx + m.c * cy + m.tx) * 20) - px;
            const gapY = halfEven((m.b * cx + m.d * cy + m.ty) * 20) - py;
            const distance = gapX * gapX + gapY * gapY;
            if (distance < limit || (distance === limit && nearest < 0)) {
              nearest = span.start + i;
              limit = distance;
            }
          }
        }
      }

      return nearest;
    }

    findText(beginIndex: number, textToFind: string | null, caseSensitive: boolean): number {
      if (textToFind == null) {
        throw s.rt.error("TypeError", 2007, "textToFind");
      }

      // Flash reads the search argument up to its first NUL.
      const nul = textToFind.indexOf("\0");
      const needle = nul < 0 ? textToFind : textToFind.slice(0, nul);
      if (beginIndex < 0 || !needle || beginIndex >= this.$snapshotText.length) {
        return -1;
      }

      if (caseSensitive) {
        return this.$snapshotText.indexOf(needle, beginIndex);
      }

      this.$snapshotLower ??= avm2.lowerCase(this.$snapshotText);
      return this.$snapshotLower.indexOf(avm2.lowerCase(needle), beginIndex);
    }
  }

  avm2.registerNativeClass(natives, "flash.text::TextSnapshot", TextSnapshotNatives);
  return natives;
}
