// ImportAssets and ImportAssets2 in an AVM1 SWF: the SWFs it imports from,
// fetched, read and their images decoded before its first frame, theirs
// with them, then given to its VM (Avm1.installImports), where an imported
// clip plays its own SWF's actions. A SWF imported again comes as it came.
import type { Swf } from "@swf2es/format";
import { decodeImages, type ImageDecode } from "../bitmap/images.js";
import { readLibrary } from "../display/timeline.js";
import { exportsOf, type Imported, type ImportTag, importsOf } from "../imports.js";

/** An imported SWF and what it imports in turn, which its VM takes first. */
export interface Avm1Imported extends Imported {
  imports: Gathered[];
}

/** One import of a SWF: what it came from, and the characters it takes. */
export interface Gathered {
  from: Avm1Imported;
  assets: ImportTag["assets"];
}

export class Avm1Imports {
  private readonly gathered = new Map<string, Promise<Avm1Imported | null>>();

  constructor(
    /** The SWF at a URL, fetched and read; null for one that failed or is no SWF. */
    private readonly read: (url: string) => Promise<Swf | null>,
    private readonly decodeImage: ImageDecode | null,
  ) {}

  /**
   * The imports of `swf`, at `url`, each fetched and read with its own;
   * none for a SWF of none. One of a SWF that imports this one, `chain` of
   * them, is left out.
   */
  async gather(swf: Swf, url: string, chain: ReadonlySet<string> = new Set()): Promise<Gathered[]> {
    const wanted = importsOf(swf, url);
    if (wanted.length === 0) {
      return [];
    }

    const through = new Set(chain).add(url);
    const imported = await Promise.all(
      wanted.map((asked) => (through.has(asked.url) ? null : this.imported(asked.url, through))),
    );
    const gathered: Gathered[] = [];
    for (let i = 0; i < wanted.length; i++) {
      const from = imported[i];
      const asked = wanted[i];
      if (from && asked) {
        gathered.push({ from, assets: asked.assets });
      }
    }

    return gathered;
  }

  private imported(url: string, chain: ReadonlySet<string>): Promise<Avm1Imported | null> {
    let imported = this.gathered.get(url);
    if (!imported) {
      imported = this.importedNew(url, chain);
      this.gathered.set(url, imported);
    }

    return imported;
  }

  private async importedNew(url: string, chain: ReadonlySet<string>): Promise<Avm1Imported | null> {
    const swf = await this.read(url);
    if (!swf) {
      return null;
    }

    const library = readLibrary(swf);
    const [imports] = await Promise.all([
      this.gather(swf, url, chain),
      decodeImages(library, this.decodeImage),
    ]);
    return { url, swf, library, exports: exportsOf(swf, library), imports };
  }
}
