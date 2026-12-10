import assert from "node:assert/strict";
import { test } from "node:test";
import { airTool, describeAdl } from "../../../oracle/air-tools.ts";

const linux = { platform: "linux" as const };

function only(...paths: string[]): (path: string) => boolean {
  return (path) => paths.includes(path);
}

test("ADL and AMXMLC win over the containers and the SDK", () => {
  const env = { ADL: "/sdk/bin/adl", PATH: "/fc/bin", FLASH_CONTAINERS: "/fc" };
  const executable = only("/fc/bin/adl-container");
  assert.deepEqual(airTool("adl", { ...linux, env, executable }), {
    command: "/sdk/bin/adl",
    container: false,
    from: "ADL",
  });
  // One named by the variable is still known for a container.
  const named = airTool("amxmlc", { ...linux, env: { AMXMLC: "/fc/bin/amxmlc-container" } });
  assert.equal(named.container, true);
});

test("the containers come from FLASH_CONTAINERS's bin/, then from PATH", () => {
  const executable = only("/clone/bin/adl-container", "/b/adl-container");
  assert.deepEqual(
    airTool("adl", { ...linux, env: { FLASH_CONTAINERS: "/clone", PATH: "/a:/b" }, executable }),
    { command: "/clone/bin/adl-container", container: true, from: "FLASH_CONTAINERS" },
  );
  assert.deepEqual(airTool("adl", { ...linux, env: { PATH: "/a:/b" }, executable }), {
    command: "/b/adl-container",
    container: true,
    from: "PATH",
  });
  // A clone without the command falls through to PATH.
  assert.equal(
    airTool("adl", { ...linux, env: { FLASH_CONTAINERS: "/elsewhere", PATH: "/b" }, executable })
      .command,
    "/b/adl-container",
  );
});

test("without a container, the SDK's adl on PATH", () => {
  const env = { PATH: "/a:/b" };
  assert.deepEqual(airTool("amxmlc", { ...linux, env, executable: only() }), {
    command: "amxmlc",
    container: false,
    from: "SDK on PATH",
  });
  // An oracle that captures the host's display, and Windows, never take a container.
  const executable = only("/b/adl-container");
  assert.equal(airTool("adl", { ...linux, env, executable, hostDisplay: true }).command, "adl");
  assert.equal(airTool("adl", { platform: "win32", env, executable }).command, "adl");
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
