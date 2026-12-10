import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProjectorArgs } from "../../../oracle/projector.ts";

test("a projector's command line", () => {
  assert.deepEqual(
    parseProjectorArgs([
      "fp32-debug",
      "movie.swf",
      "--timeout",
      "10",
      "--capture",
      "2:a.png",
      "--capture",
      "5.5:/out/b.png",
      "--vnc",
      "5901",
      "--",
      "--odd",
    ]),
    {
      image: "fp32",
      tool: "debug",
      args: ["movie.swf", "--odd"],
      env: {
        SWF2ES_FLASH_TIMEOUT: "10",
        SWF2ES_FLASH_CAPTURE: "2:a.png,5.5:/out/b.png",
        SWF2ES_FLASH_VNC: "5901",
      },
      paths: ["/out/b.png"],
    },
  );
  assert.equal(parseProjectorArgs(["fp11", "m.swf"]).tool, "release");
  assert.throws(() => parseProjectorArgs(["fp10", "m.swf"]), /usage/);
  assert.throws(() => parseProjectorArgs(["fp32"]), /usage/);
  assert.throws(() => parseProjectorArgs(["fp32", "m.swf", "--timeout", "soon"]), /--timeout/);
});
