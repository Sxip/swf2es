// ImportAssets and ImportAssets2 in an AS3 SWF: the SWFs it imports from,
// fetched and linked before its own code, their classes in its domain, their
// fonts in its fields' reach and the characters it names under its own ids.
// Many SWFs of a game import the same library, so each URL is fetched and
// read once, and linked once into a domain and the domains under it.
import { isAs3, type Swf } from "@swf2es/format";
import type { avm2 } from "@swf2es/runtime";
import { decodeImages } from "../bitmap/images.js";
import { type Library, readLibrary } from "../display/timeline.js";
import type { FetchRequest } from "../hosts.js";
import { exportsOf, type Imported, importsOf, readImported, take } from "../imports.js";
import type { Scripting } from "../scripting.js";

export class Imports {
  /** Each URL's SWF, read once, null for one that failed or is no SWF. */
  private readonly swfs = new Map<string, Promise<Swf | null>>();
  /** Each URL's SWF linked into a domain, which the domains under it share. */
  private readonly linked = new WeakMap<avm2.Domain, Map<string, Promise<Imported | null>>>();

  constructor(private readonly s: Scripting) {}

  /**
   * The imports of `swf`, at `url`, into `domain`, done before its code
   * links: its library given their fonts and the characters it names. One
   * of a SWF that imports this one, `chain` of them, is left out.
   */
  async resolve(
    swf: Swf,
    library: Library,
    domain: avm2.Domain,
    url: string,
    chain: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    const wanted = importsOf(swf, url);
    if (wanted.length === 0) {
      return;
    }

    const through = new Set(chain).add(url);
    const imported = await Promise.all(
      wanted.map((asked) =>
        through.has(asked.url) ? null : this.link(asked.url, domain, through),
      ),
    );
    for (let i = 0; i < wanted.length; i++) {
      const from = imported[i];
      const asked = wanted[i];
      if (from && asked) {
        take(library, from, asked.assets);
      }
    }
  }

  /** The SWF at `url`, fetched and read once whatever imports it, AVM1 movies' imports too. */
  read(url: string): Promise<Swf | null> {
    let swf = this.swfs.get(url);
    if (!swf) {
      swf = this.fetch(url);
      this.swfs.set(url, swf);
    }

    return swf;
  }

  /** The SWF at `url` linked into `domain`, or into a domain above it, once. */
  private link(
    url: string,
    domain: avm2.Domain,
    chain: ReadonlySet<string>,
  ): Promise<Imported | null> {
    for (let d: avm2.Domain | null = domain; d; d = d.parent) {
      const known = this.linked.get(d)?.get(url);
      if (known) {
        return known;
      }
    }

    let urls = this.linked.get(domain);
    if (!urls) {
      urls = new Map();
      this.linked.set(domain, urls);
    }

    const linking = this.linkNew(url, domain, chain);
    urls.set(url, linking);
    return linking;
  }

  private async linkNew(
    url: string,
    domain: avm2.Domain,
    chain: ReadonlySet<string>,
  ): Promise<Imported | null> {
    const swf = await this.read(url);
    if (!swf) {
      return null;
    }

    const library = readLibrary(swf);
    library.domain = domain;
    await this.resolve(swf, library, domain, url, chain);
    await decodeImages(library, this.s.decodeImage);
    // Its classes are the importer's to use, as a shared library's are: its
    // scripts run, its symbols bound, but no root of it is made.
    if (isAs3(swf)) {
      const run = await this.s.code.link(swf, domain, url, library);
      run();
      this.s.bind(swf, library);
    }

    return { url, swf, library, exports: exportsOf(swf, library) };
  }

  private async fetch(url: string): Promise<Swf | null> {
    const fetch = this.s.fetch;
    if (!fetch) {
      return null;
    }

    const request: FetchRequest = {
      url,
      method: "GET",
      headers: [],
      body: null,
      purpose: "content",
    };
    const result = await fetch(request, new AbortController().signal).catch(() => null);
    return result?.bytes ? readImported(result.bytes) : null;
  }
}
