// ImportAssets and ImportAssets2 in an AVM1 SWF: the SWFs it imports from,
// fetched, read and their images decoded before its first frame, theirs
// with them, then given to its VM (Avm1.installImports), where an imported
// clip plays its own SWF's actions. A SWF imported again comes as it came.
import type { Swf } from "@swf2es/format";
import { decodeImages, type ImageDecode } from "../bitmap/images.js";
import { type Library, readLibrary } from "../display/timeline.js";
import {
  exportsOf,
  type ImportEdge,
  type Imported,
  readImportGraph,
  walkImports,
} from "../imports.js";

/** An imported SWF and what it imports in turn, which its VM takes first. */
export interface Avm1Imported extends Imported {
  imports: Gathered[];
}

/** One import of a SWF: what it came from, and the characters it takes. */
export type Gathered = ImportEdge<Avm1Imported>;

/** A SWF read for an import, its images decoded. */
interface Read {
  swf: Swf;
  library: Library;
}

export class Avm1Imports {
  /** Each URL's SWF, read once; one that failed is asked for again by a later import. */
  private readonly reads = new Map<string, Promise<Read | null>>();
  /** What was made of each URL's SWF, once for every movie that imports it. */
  private readonly made = new Map<string, Avm1Imported>();

  constructor(
    /** The SWF at a URL, fetched and read; null for one that failed or is no SWF. */
    private readonly read: (url: string) => Promise<Swf | null>,
    private readonly decodeImage: ImageDecode | null,
  ) {}

  /** The imports of `swf`, at `url`, each fetched and read with its own; none for a SWF of none. */
  async gather(swf: Swf, url: string): Promise<Gathered[]> {
    const graph = await readImportGraph(
      swf,
      url,
      (at) => this.readOnce(at),
      (at) => this.made.has(at),
    );
    return walkImports(
      swf,
      url,
      graph,
      (at) => this.made.get(at),
      (at, read, imports) => {
        const { swf: file, library } = read;
        const imported = {
          url: at,
          swf: file,
          library,
          exports: exportsOf(file, library),
          imports,
        };
        this.made.set(at, imported);
        return imported;
      },
    );
  }

  private readOnce(url: string): Promise<Read | null> {
    let read = this.reads.get(url);
    if (!read) {
      read = this.readNew(url).then((found) => {
        if (!found) {
          this.reads.delete(url);
        }

        return found;
      });
      this.reads.set(url, read);
    }

    return read;
  }

  private async readNew(url: string): Promise<Read | null> {
    const swf = await this.read(url).catch(() => null);
    if (!swf) {
      return null;
    }

    const library = readLibrary(swf);
    await decodeImages(library, this.decodeImage);
    return { swf, library };
  }
}
