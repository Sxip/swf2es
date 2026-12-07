// A snapshot's search indices count authored glyphs across the container's
// direct static texts, including those on another line or in another text.
import { avm2 } from "@swf2es/runtime";
import { Container, StaticTextObject } from "../../../display/display.js";
import type { Scripting } from "../../../scripting.js";

import { onStage } from "../display/DisplayObject.js";

interface SnapshotSpan {
  start: number;
  end: number;
  firstBreak: number;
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

    if (attached && text.length > start) {
      spans.push({ start, end: text.length, firstBreak });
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
