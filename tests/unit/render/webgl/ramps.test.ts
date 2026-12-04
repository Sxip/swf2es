// The ramps' builder (webgl/ramps.ts) against a recording GL: what it makes as the context comes
// and goes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ShaderError } from "../../../../packages/context3d/dist/device/programs.js";
import { RampBuilder } from "../../../../packages/render/dist/webgl/ramps.js";

type Gl = ConstructorParameters<typeof RampBuilder>[0];
type State = ConstructorParameters<typeof RampBuilder>[1];

interface Call {
  name: string;
  args: unknown[];
}

/**
 * A GL that records every call by name and answers a status as true; on a lost context
 * (`lost`) it makes no objects, as WebGL makes none then.
 */
function recordingGl(lost = false): { gl: Gl; calls: Call[] } {
  const calls: Call[] = [];
  const gl = new Proxy(
    {},
    {
      get(_, name) {
        if (typeof name !== "string") {
          return undefined;
        }

        if (/^[A-Z0-9_]+$/.test(name)) {
          return name;
        }

        return (...args: unknown[]) => {
          calls.push({ name, args });
          if (name.startsWith("create")) {
            return lost ? null : {};
          }

          if (name === "isContextLost") {
            return lost;
          }

          return name.startsWith("get") && name.endsWith("Parameter") ? true : null;
        };
      },
    },
  ) as Gl;

  return { gl, calls };
}

/** A GlState that takes every call and does nothing. */
const quietState = new Proxy({}, { get: () => () => {} }) as State;

const named = (calls: Call[], name: string) => calls.filter((c) => c.name === name);

test("the ramps' builder set up and destroyed on a lost context compiles nothing and throws nothing", () => {
  const { gl, calls } = recordingGl(true);
  const ramps = new RampBuilder(gl, quietState);
  ramps.setUp();
  ramps.destroy();
  assert.equal(named(calls, "createShader").length, 0);
  assert.equal(named(calls, "createProgram").length, 0);

  // Linking is what throws there, the last of the backend's setUp.
  assert.throws(
    () => ramps.link(),
    (e) => e instanceof ShaderError && e.stage === "allocate" && e.lost,
  );
  ramps.destroy();
});

test("the ramps' builder deletes the program it linked, its shaders gone at the link, and makes none again", () => {
  const { gl, calls } = recordingGl();
  const ramps = new RampBuilder(gl, quietState);
  ramps.setUp();
  ramps.link();
  assert.equal(named(calls, "createShader").length, 2);
  assert.equal(named(calls, "deleteShader").length, 2);

  ramps.destroy();
  assert.equal(named(calls, "createShader").length, 2);
  assert.equal(named(calls, "createProgram").length, 1);
  assert.equal(named(calls, "deleteProgram").length, 1);
  assert.notEqual(named(calls, "deleteProgram")[0]?.args[0], null);
});
