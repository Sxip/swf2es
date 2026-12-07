// A snapshot's search indices count authored glyphs across the container's
// direct static texts, including those on another line or in another text.
import { avm2 } from "@swf2es/runtime";
import { type Container, StaticTextObject } from "../../../display/display.js";
import type { Scripting } from "../../../scripting.js";

export function textSnapshotOf(s: Scripting, container: Container): avm2.AsObject {
  const snapshot = s.rt.constructNative(s.rt.classNamed("flash.text::TextSnapshot"));
  let text = "";
  for (const child of container.children) {
    if (!(child instanceof StaticTextObject)) {
      continue;
    }

    const placed = child.glyphs;
    if (placed.text?.length === placed.glyphs.length) {
      text += placed.text;
    } else {
      // StaticText.text inserts line feeds at pen moves. Search indices only count glyphs.
      for (const { glyph } of placed.glyphs) {
        text += String.fromCharCode(glyph.code);
      }
    }
  }

  snapshot.$snapshotText = text;
  return snapshot;
}

export function textSnapshotNatives(s: Scripting): avm2.Natives {
  const natives: avm2.Natives = {};

  class TextSnapshotNatives {
    declare $snapshotText: string;
    declare $snapshotLower: string | undefined;

    get charCount(): number {
      return this.$snapshotText.length;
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
