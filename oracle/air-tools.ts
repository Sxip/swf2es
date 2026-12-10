// Which adl and amxmlc the Flash oracles run. In order: the ADL and AMXMLC
// environment variables; else swf2es/flash-containers' adl-container and
// amxmlc-container, from the bin/ of the clone FLASH_CONTAINERS names or
// from PATH, which run the AIR SDK under Wine in podman or docker and give
// the same on every machine; else an AIR SDK's adl and amxmlc on PATH.
//
// The containers are taken only on Linux: their commands are bash scripts
// that use the host's network, which on macOS is podman's VM's, and their
// PowerShell versions cannot be spawned as commands (an ADL naming a .ps1
// is not supported). A container's window is on a display of its own, so an
// oracle that captures adl's window from the host's X display (hostDisplay)
// takes no container. In a container Stage3D draws on the CPU unless
// FLASH_CONTAINERS_GPU names a GPU's render node, which the context3d
// references need; it reaches the container through the environment.
import { spawnSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, resolve, sep } from "node:path";

export type AirToolName = "adl" | "amxmlc";

export interface AirTool {
  /** What to spawn: a bare name, found on PATH, or an absolute path. */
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
  /** What relative paths are resolved against: the current directory by default. */
  cwd?: string;
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * `name`'s adl or amxmlc, as the oracles run it (see the top of this file),
 * its path absolute where it is one, as the oracles spawn adl in another
 * directory. A FLASH_CONTAINERS without the command, or a container where
 * the oracle needs the host's display, throws.
 */
export function airTool(name: AirToolName, options: AirToolOptions = {}): AirTool {
  const env = options.env ?? process.env;
  const executable = options.executable ?? isExecutable;
  const cwd = options.cwd ?? process.cwd();
  const variable = name.toUpperCase();
  const named = env[variable];
  if (named) {
    const command = named.includes("/") || named.includes(sep) ? resolve(cwd, named) : named;
    const tool = { command, container: /-container$/.test(command), from: variable };
    if (tool.container && options.hostDisplay) {
      throw new Error(
        `${variable} names ${command}, a container, whose window is not on the host's display, ` +
          `which this oracle captures: name a desktop's ${name} instead`,
      );
    }

    return tool;
  }

  if (!options.hostDisplay && (options.platform ?? process.platform) === "linux") {
    const script = `${name}-container`;
    if (env.FLASH_CONTAINERS) {
      const path = resolve(cwd, env.FLASH_CONTAINERS, "bin", script);
      if (!executable(path)) {
        throw new Error(
          `FLASH_CONTAINERS names ${resolve(cwd, env.FLASH_CONTAINERS)}, which has no bin/${script}: ` +
            "name a clone of swf2es/flash-containers, or unset it",
        );
      }

      return { command: path, container: true, from: "FLASH_CONTAINERS" };
    }

    for (const dir of (env.PATH ?? "").split(delimiter)) {
      const path = resolve(cwd, dir, script);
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

/** Statuses of the containers' wrappers (125) and of the engine (126, 127), not the tool's. */
const WRAPPER_FAILED = new Set([125, 126, 127]);

const ready = new Set<string>();

/**
 * Run a container's command once in the foreground, with `-version`,
 * before the oracle spawns it detached, with no terminal, under a timeout:
 * its first run builds the image, for minutes, and asks on the terminal
 * whether the licences are accepted, which a detached run cannot, and a
 * timeout would kill the build. The wrapper's output and errors show on
 * stderr; a failure throws. A tool not in a container needs none.
 */
export function prepareAirTool(tool: AirTool): void {
  if (!tool.container || ready.has(tool.command)) {
    return;
  }

  // The tool's own output, adl's "application descriptor not found", is on stdout.
  const run = spawnSync(tool.command, ["-version"], { stdio: ["inherit", "ignore", "inherit"] });
  if (run.error || run.status === null || WRAPPER_FAILED.has(run.status)) {
    const why =
      run.error?.message ?? (run.signal ? `signal ${run.signal}` : `status ${run.status}`);
    throw new Error(
      `${tool.command} failed (${why}); its reason is above. A first run builds its image and ` +
        "asks on a terminal whether the AIR SDK's licence is accepted, or takes " +
        "FLASH_CONTAINERS_ACCEPT_LICENSES=yes",
    );
  }

  ready.add(tool.command);
}

/** `airTool`'s tool, prepared to be spawned. */
export function readyAirTool(name: AirToolName, options: AirToolOptions = {}): AirTool {
  const tool = airTool(name, options);
  prepareAirTool(tool);
  return tool;
}
