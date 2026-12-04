// The home page's figures against Flash Player, read from docs/benchmarks.md as the site
// builds, so they are the ones the repository last published: AS3's benchmarks by their
// totals, AVM1's sections, each as swf2es' median against Flash's, the AS3 sections still
// behind, and the line that says how and when they were run.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** One row: medians in ms, and Flash's over swf2es'. */
export interface Race {
  name: string;
  swf2es: number;
  flash: number;
  ratio: number;
}

export interface Benchmarks {
  avm2: Race[];
  avm1: Race[];
  /** How many of AS3's sections, within those totals, are still behind Flash. */
  behind: number;
  /** How each set's runs were made: their count, date, machine and players. */
  run: { avm2: string; avm1: string };
}

const AVM2 = "## AVM2 against Flash";
const AVM1 = "## AVM1 against Flash";

/** What each AS3 benchmark times, for its row, in the order the page shows them. */
const AVM2_NAMES: Record<string, string> = {
  primitives: "String and number methods",
  typed: "Typed calls and new",
  untyped: "Untyped names",
  "native-collections": "Array and Vector natives",
  enumeration: "for-in and for each",
  dictionary: "Dictionaries",
  vector: "Vector and Array indexing",
  pixels: "BitmapData pixels",
  display: "The display list",
  "display-frames": "10,000 Sprites a frame",
  as3pb: "Protobuf, AMF3 and JSON",
  lz4: "LZ4 by Crossbridge",
};

/** The lines of the section headed `heading`, up to the next heading of its level. */
function section(text: string, heading: string): string[] {
  const lines = text.split("\n");
  const start = lines.indexOf(heading);
  if (start < 0) {
    throw new Error(`docs/benchmarks.md has no "${heading}"`);
  }

  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

/** A cell's figure; Ruffle's bracketed ones are not read. */
const figure = (cell: string) => Number(cell.replace(/[,()×]/g, ""));

/** The rows of every table in `lines` whose first column is "Section", each its cells. */
function tables(lines: string[]): string[][] {
  const rows: string[][] = [];
  let inTable = false;

  for (const [i, line] of lines.entries()) {
    if (line.startsWith("| Section |")) {
      inTable = true;
    } else if (!line.startsWith("|")) {
      inTable = false;
    } else if (inTable && i > 0 && !lines[i - 1].startsWith("| Section |")) {
      rows.push(
        line
          .slice(1, -1)
          .split("|")
          .map((cell) => cell.trim()),
      );
    }
  }

  return rows;
}

const race = (name: string, cells: string[]): Race => ({
  name,
  swf2es: figure(cells[1]),
  flash: figure(cells[2]),
  // The last column, whether or not Ruffle has one before it.
  ratio: figure(cells[cells.length - 1]),
});

/**
 * AS3's benchmarks by their totals: a group's "total" under its bold heading, or a row
 * named for the benchmark and "total"; and its sections behind Flash, which every other
 * row is.
 */
function avm2(rows: string[][]): { races: Race[]; behind: number } {
  const totals = new Map<string, Race>();
  let behind = 0;
  let group = "";

  for (const cells of rows) {
    const heading = /^\*\*(.+)\*\*$/.exec(cells[0]);
    const named = /^(\S+) total$/.exec(cells[0]);
    if (heading) {
      group = heading[1];
    } else if (cells[0] === "total" || named) {
      const name = named ? named[1] : group;
      if (name in AVM2_NAMES) {
        totals.set(name, race(AVM2_NAMES[name], cells));
      }
    } else if (race("", cells).ratio < 1) {
      behind++;
    }
  }

  const races = Object.keys(AVM2_NAMES).flatMap((name) => totals.get(name) ?? []);
  return { races, behind };
}

/** The paragraph that starts "Medians of", on one line, up to its first sentence's end. */
function run(lines: string[]): string {
  const start = lines.findIndex((line) => line.startsWith("Medians of"));
  if (start < 0) {
    return "";
  }

  const end = lines.findIndex((line, i) => i > start && line.trim() === "");
  return (
    lines
      .slice(start, end)
      .join(" ")
      .replace(/:$/, "")
      .replace(/\s+/g, " ")
      .split(/\. /)[0]
      .replace(/, in ms\.?$/, "")
      // The page shows swf2es and Flash alone.
      .replace(/, Ruffle [\d.]+/, "")
  );
}

export function benchmarks(root: string): Benchmarks {
  const text = readFileSync(join(root, "docs/benchmarks.md"), "utf8");
  const avm2Lines = section(text, AVM2);
  const avm1Lines = section(text, AVM1);
  const { races, behind } = avm2(tables(avm2Lines));
  const result: Benchmarks = {
    avm2: races,
    avm1: tables(avm1Lines).map((cells) => race(cells[0], cells)),
    behind,
    run: { avm2: run(avm2Lines), avm1: run(avm1Lines) },
  };

  const bad = [...result.avm2, ...result.avm1].find(
    (r) => !(r.swf2es > 0 && r.flash > 0 && r.ratio > 0),
  );
  if (
    result.avm2.length !== Object.keys(AVM2_NAMES).length ||
    result.avm1.length === 0 ||
    bad ||
    !result.run.avm2 ||
    !result.run.avm1
  ) {
    throw new Error("docs/benchmarks.md's tables no longer read as the home page expects");
  }

  return result;
}
