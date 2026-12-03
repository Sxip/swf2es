// What AS3's and AVM1's imports share (ImportAssets and ImportAssets2): the
// imports a SWF asks for, the characters an imported SWF exports, and the
// importer given them, each character made with its own SWF's library.
import { readExports, readImports, readSwf, type Swf, tags } from "@swf2es/format";
import type { Character, Library } from "./display/timeline.js";
import { resolve } from "./scripting/loads.js";

/** An imported SWF as its importer takes from it: its library, and its characters by export name. */
export interface Imported {
  url: string;
  swf: Swf;
  library: Library;
  exports: ReadonlyMap<string, Character>;
}

/** One ImportAssets tag: the SWF's URL, resolved, and the characters taken, each the exporter's name under an id of the importer's. */
export interface ImportTag {
  url: string;
  assets: { id: number; name: string }[];
}

/** The imports of `swf`, at `base`, in tag order; one of no URL fetches nothing (the corpus's empty_url). */
export function importsOf(swf: Swf, base: string): ImportTag[] {
  const wanted: ImportTag[] = [];
  for (const tag of swf.tags) {
    if (tag.code === tags.ImportAssets || tag.code === tags.ImportAssets2) {
      const { url, assets } = readImports(swf.bytes, tag);
      if (url !== "") {
        wanted.push({ url: resolve(base, url), assets });
      }
    }
  }

  return wanted;
}

/** An imported SWF's bytes read; null for no SWF, which Flash plays on without (the corpus's avm1_non_swf_import). */
export function readImported(bytes: Uint8Array): Swf | null {
  try {
    return readSwf(bytes);
  } catch {
    return null;
  }
}

/** The characters `swf` exports, by name, from its library; the first of a name. */
export function exportsOf(swf: Swf, library: Library): Map<string, Character> {
  const exports = new Map<string, Character>();
  for (const tag of swf.tags) {
    if (tag.code !== tags.ExportAssets) {
      continue;
    }

    for (const { id, name } of readExports(swf.bytes, tag)) {
      const character = library.characters.get(id);
      if (character && !exports.has(name)) {
        exports.set(name, character);
      }
    }
  }

  return exports;
}

/**
 * The importer given what it takes from one SWF: every font, which its
 * fields find by name, and each character it names under its own id, made
 * with the library it came from, a field of it that names an imported font
 * by id shown in that font. An id the importer defines itself stays its own.
 */
export function take(library: Library, from: Imported, assets: ImportTag["assets"]): void {
  for (const character of from.library.characters.values()) {
    if (character.type === "font") {
      library.fonts.add(character.font);
    }
  }

  for (const { id, name } of assets) {
    const character = from.exports.get(name);
    if (!character || library.characters.has(id)) {
      continue;
    }

    library.characters.set(id, character);
    library.origins ??= new Map();
    library.origins.set(character, from.library.origins?.get(character) ?? from.library);
  }

  for (const character of library.characters.values()) {
    if (character.type !== "text" || character.font || character.definition.fontId === null) {
      continue;
    }

    const font = library.characters.get(character.definition.fontId);
    if (font?.type === "font") {
      character.font = font;
    }
  }
}
