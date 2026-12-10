import assert from "node:assert/strict";
import { delimiter, join, resolve } from "node:path";
import { test } from "node:test";
import { airTool, describeAdl } from "../../../oracle/air-tools.ts";

const root = resolve("/air-tools-test");
const cwd = join(root, "work");
const clone = join(root, "clone");
const a = join(root, "a");
const b = join(root, "b");
const linux = { platform: "linux" as const, cwd };

function only(...paths: string[]): (path: string) => boolean {
  return (path) => paths.includes(path);
}

function path(...dirs: string[]): string {
  return dirs.join(delimiter);
}

test("ADL and AMXMLC win over the containers and the SDK", () => {
  const sdk = join(root, "sdk", "bin", "adl");
  const env = { ADL: sdk, PATH: path(join(clone, "bin")), FLASH_CONTAINERS: clone };
  const executable = only(join(clone, "bin", "adl-container"));
  assert.deepEqual(airTool("adl", { ...linux, env, executable }), {
    command: sdk,
    container: false,
    from: "ADL",
  });
  // One named by the variable is still known for a container.
  const container = join(clone, "bin", "amxmlc-container");
  const named = airTool("amxmlc", { ...linux, env: { AMXMLC: container } });
  assert.equal(named.container, true);
});

test("a relative path is made absolute, as adl is spawned in another directory", () => {
  const executable = only(join(clone, "bin", "adl-container"), join(cwd, "b", "adl-container"));
  assert.equal(
    airTool("adl", { ...linux, env: { ADL: join("sdk", "adl") }, executable }).command,
    join(cwd, "sdk", "adl"),
  );
  // A bare name stays one, for PATH to find.
  assert.equal(airTool("adl", { ...linux, env: { ADL: "adl" }, executable }).command, "adl");
  assert.equal(
    airTool("adl", { ...linux, env: { FLASH_CONTAINERS: join("..", "clone") }, executable })
      .command,
    join(clone, "bin", "adl-container"),
  );
  assert.equal(
    airTool("adl", { ...linux, env: { PATH: path("b") }, executable }).command,
    join(cwd, "b", "adl-container"),
  );
});

test("the containers come from FLASH_CONTAINERS's bin/, then from PATH", () => {
  const executable = only(join(clone, "bin", "adl-container"), join(b, "adl-container"));
  assert.deepEqual(
    airTool("adl", { ...linux, env: { FLASH_CONTAINERS: clone, PATH: path(a, b) }, executable }),
    { command: join(clone, "bin", "adl-container"), container: true, from: "FLASH_CONTAINERS" },
  );
  assert.deepEqual(airTool("adl", { ...linux, env: { PATH: path(a, b) }, executable }), {
    command: join(b, "adl-container"),
    container: true,
    from: "PATH",
  });
});

test("a FLASH_CONTAINERS without the command is an error, not passed over", () => {
  const executable = only(join(b, "adl-container"));
  const env = { FLASH_CONTAINERS: join(root, "elsewhere"), PATH: path(b) };
  assert.throws(() => airTool("adl", { ...linux, env, executable }), /has no bin\/adl-container/);
});

test("without a container, the SDK's adl on PATH", () => {
  const env = { PATH: path(a, b) };
  assert.deepEqual(airTool("amxmlc", { ...linux, env, executable: only() }), {
    command: "amxmlc",
    container: false,
    from: "SDK on PATH",
  });
  // An oracle that captures the host's display, and systems but Linux, never take one.
  const executable = only(join(b, "adl-container"));
  assert.equal(airTool("adl", { ...linux, env, executable, hostDisplay: true }).command, "adl");
  for (const platform of ["win32", "darwin"] as const) {
    assert.equal(airTool("adl", { platform, cwd, env, executable }).command, "adl");
  }
});

test("an oracle that captures the host's display refuses a container ADL names", () => {
  const env = { ADL: join(clone, "bin", "adl-container") };
  assert.throws(
    () => airTool("adl", { ...linux, env, hostDisplay: true }),
    /not on the host's display/,
  );
});

test("the adl's line says where it runs", () => {
  const container = { command: "/fc/bin/adl-container", container: true, from: "PATH" };
  assert.equal(
    describeAdl(container, {}),
    "adl: /fc/bin/adl-container (container, CPU; from PATH)",
  );
  assert.equal(
    describeAdl(container, { FLASH_CONTAINERS_GPU: "/dev/dri/renderD129" }),
    "adl: /fc/bin/adl-container (container, GPU /dev/dri/renderD129; from PATH)",
  );
  assert.equal(
    describeAdl({ command: "adl", container: false, from: "SDK on PATH" }, {}),
    "adl: adl (host; from SDK on PATH)",
  );
});
