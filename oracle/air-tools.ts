// Which adl and amxmlc the Flash oracles run. In order: the ADL and AMXMLC
// environment variables; else swf2es/flash-containers' adl-container and
// amxmlc-container, from the bin/ of the clone FLASH_CONTAINERS names or
// from PATH, which run the AIR SDK under Wine in podman or docker and give
// the same on every machine; else an AIR SDK's adl and amxmlc on PATH.
//
// A container's window is on a display of its own, so an oracle that
// captures adl's window from the host's X display (hostDisplay) skips the
// containers. In a container Stage3D draws on the CPU unless
// FLASH_CONTAINERS_GPU names a GPU's render node, which the context3d
// references need; it reaches the container through the environment.
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

export type AirToolName = "adl" | "amxmlc";

export interface AirTool {
  /** What to spawn. */
  command: string;
  /** Whether it runs in one of flash-containers' containers. */
  container: boolean;
  /** Where it was found: "ADL", "FLASH_CONTAINERS", "PATH" or "SDK on PATH". */
  from: string;
}

export interface AirToolOptions {
  /** The oracle captures adl's window from the host's display, which a container's is not. */
  hostDisplay?: boolean;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  executable?: (path: string) => boolean;
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** `name`'s adl or amxmlc, as the oracles run it (see the top of this file). */
export function airTool(name: AirToolName, options: AirToolOptions = {}): AirTool {
  const env = options.env ?? process.env;
  const executable = options.executable ?? isExecutable;
  const variable = name.toUpperCase();
  const named = env[variable];
  if (named) {
    return { command: named, container: /-container(\.ps1)?$/.test(named), from: variable };
  }

  // The containers' commands are bash scripts: on Windows a variable names their .ps1.
  if (!options.hostDisplay && (options.platform ?? process.platform) !== "win32") {
    const script = `${name}-container`;
    if (env.FLASH_CONTAINERS) {
      const path = join(env.FLASH_CONTAINERS, "bin", script);
      if (executable(path)) {
        return { command: path, container: true, from: "FLASH_CONTAINERS" };
      }
    }

    for (const dir of (env.PATH ?? "").split(delimiter)) {
      const path = join(dir, script);
      if (dir && executable(path)) {
        return { command: path, container: true, from: "PATH" };
      }
    }
  }

  return { command: name, container: false, from: "SDK on PATH" };
}

/** One line on the adl an oracle runs, so that a reference drawn by another is easy to spot. */
export function describeAdl(tool: AirTool, env: NodeJS.ProcessEnv = process.env): string {
  const mode = !tool.container
    ? "host"
    : env.FLASH_CONTAINERS_GPU
      ? `container, GPU ${env.FLASH_CONTAINERS_GPU}`
      : "container, CPU";
  return `adl: ${tool.command} (${mode}; from ${tool.from})`;
}
