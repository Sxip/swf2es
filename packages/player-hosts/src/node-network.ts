// What a SWF played in node may reach, judged as Flash Player judged it: by
// its sandbox, and by the sites' cross-domain policy files (policy.ts)
// rather than CORS, socket policies included. The desktop's network
// (apps/desktop) judges a SWF so too, with the same policy code; this one
// leaves out what is the desktop's own: no user to ask, no proxy, no cache,
// no guard against reaching a more private address.
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  allowsAccess,
  allowsHeaders,
  type NamedPolicyFile,
  namedPolicyFile,
  parsePolicy,
  type Requester,
  type SocketPolicy,
  sitePolicies,
  socketPoliciesAllow,
  type UrlPolicy,
  urlPolicyOf,
} from "./policy.js";

/**
 * Flash's sandboxes for a SWF played outside AIR: "remote" for one from
 * http or https; "localWithNetwork" or "localWithFile" for a local one, as
 * its FileAttributes' UseNetwork bit chose; "localTrusted" for a local one
 * the user trusted, which reaches files and the network with no policy.
 */
export type NodeSandboxType = "remote" | "localWithNetwork" | "localWithFile" | "localTrusted";

export interface NodeNetworkOptions {
  /** The URL of the SWF whose requests these are: an http(s) one, or a local file's file: URL. */
  swf?: string;
  /** Its sandbox: by default "remote" for an http(s) SWF, else "localWithNetwork". */
  sandboxType?: NodeSandboxType;
  /**
   * Policy files not asked for, but taken to grant whatever one could:
   * true for every host's, or those of the hosts named, as the desktop's
   * --ignore-policy-files. URL and socket policies alike.
   */
  ignorePolicyFiles?: boolean | readonly string[];
  /** The port of a socket server's master policy: 843. */
  socketPolicyPort?: number;
  /** How long a policy file may take, in ms: 10 s, and 3 s for the master socket policy. */
  policyTimeout?: number;
  masterSocketTimeout?: number;
  /** Told why each request or socket it refuses was refused. */
  onRefused?: (message: string) => void;
}

/** The largest policy file read, URL or socket. */
const MAX_POLICY = 1024 * 1024;
/** Security.loadPolicyFile's files kept at most. */
const MAX_NAMED = 64;

/**
 * Ask a socket server for its socket policy over `socket`, connected or
 * connecting to its `port`: <policy-file-request/> and its NUL, the answer
 * read up to its NUL or its end, `max` bytes at most. Null where none
 * came: no policy, too long an answer, or the socket failed or was
 * destroyed. The socket is destroyed once it is answered.
 */
export function readSocketPolicy(
  socket: Duplex,
  port: number,
  max = MAX_POLICY,
): Promise<SocketPolicy | null> {
  return new Promise((answer) => {
    const chunks: Uint8Array[] = [];
    let length = 0;
    let done = false;
    const finish = (policy: SocketPolicy | null) => {
      if (!done) {
        done = true;
        answer(policy);
        socket.destroy();
      }
    };
    const read = () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const policy = parsePolicy(text.split("\0")[0]);
      finish(policy && { policy, port });
    };

    socket.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > max) {
        finish(null);
        return;
      }

      chunks.push(chunk);
      if (chunk.includes(0)) {
        read();
      }
    });
    socket.on("end", read);
    socket.on("error", () => finish(null));
    socket.on("close", () => finish(null));
    socket.write("<policy-file-request/>\0");
  });
}

/** A host as the policy files and the opt-out compare it: lower case, without brackets. */
function bare(host: string): string {
  return host.replace(/^\[(.*)\]$/, "$1").toLowerCase();
}

/** A promise that gives null after `ms`, where `promise` has not settled first. */
function timed<T>(promise: Promise<T | null>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<null>((done) => {
      timer = setTimeout(() => done(null), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * The judge of one SWF's requests and sockets in node, and what its
 * policy files said, each asked once. nodeSocketHost and nodeFetchHost
 * consult it; Security.loadPolicyFile's files go to loadPolicyFile.
 */
export class NodeNetwork {
  readonly sandboxType: NodeSandboxType;
  /** Who asks: a remote SWF by its host and scheme, a local one as nobody's. */
  readonly requester: Requester;
  /** The SWF's own URL, or null where none was given. */
  readonly swf: URL | null;
  private readonly ignore: boolean | ReadonlySet<string>;
  private readonly socketPolicyPort: number;
  private readonly policyTimeout: number;
  private readonly masterSocketTimeout: number;
  private readonly onRefused: (message: string) => void;
  private readonly urlPolicies = new Map<string, Promise<UrlPolicy | null>>();
  private readonly socketPolicies = new Map<string, Promise<SocketPolicy | null>>();
  private readonly named: NamedPolicyFile[] = [];

  constructor(options: NodeNetworkOptions = {}) {
    this.swf = options.swf ? new URL(options.swf) : null;
    const remote = this.swf?.protocol === "http:" || this.swf?.protocol === "https:";
    this.sandboxType = options.sandboxType ?? (remote ? "remote" : "localWithNetwork");
    this.requester =
      this.sandboxType === "remote" && this.swf
        ? { host: bare(this.swf.hostname), scheme: this.swf.protocol.slice(0, -1) }
        : { host: null, scheme: null };
    const ignore = options.ignorePolicyFiles ?? false;
    this.ignore = typeof ignore === "boolean" ? ignore : new Set(ignore.map(bare));
    this.socketPolicyPort = options.socketPolicyPort ?? 843;
    this.policyTimeout = options.policyTimeout ?? 10_000;
    this.masterSocketTimeout = options.masterSocketTimeout ?? 3_000;
    this.onRefused = options.onRefused ?? (() => {});
  }

  /** A policy file Security.loadPolicyFile named, resolved: asked for only when a request needs it. */
  loadPolicyFile(text: string): void {
    const named = namedPolicyFile(text);
    if (named && this.named.length < MAX_NAMED) {
      this.named.push(named);
    }
  }

  /** Whether `host`'s policy files are taken as granting, unasked (ignorePolicyFiles). */
  policyIgnored(host: string): boolean {
    return typeof this.ignore === "boolean" ? this.ignore : this.ignore.has(bare(host));
  }

  /** Whether a socket to `host` needs no policy asked: local-trusted, or its policy ignored. */
  socketAllowedAtOnce(host: string): boolean {
    return (
      this.sandboxType === "localTrusted" ||
      (this.sandboxType !== "localWithFile" && this.policyIgnored(host))
    );
  }

  /**
   * Why the SWF may not connect a socket to `host`:`port`, or null where it
   * may: never from local-with-filesystem; anywhere from local-trusted;
   * else where the server's socket policy grants it, its own server's
   * included, as since Flash Player 9.0.124.
   */
  async socketRefusal(host: string, port: number): Promise<string | null> {
    const refusal = await this.judgeSocket(host, port);
    if (refusal) {
      this.onRefused(`no socket to ${host}:${port}: ${refusal}`);
    }

    return refusal;
  }

  private async judgeSocket(host: string, port: number): Promise<string | null> {
    switch (this.sandboxType) {
      case "localWithFile":
        return "a local-with-filesystem SWF has no network";
      case "localTrusted":
        return null;
    }

    if (this.policyIgnored(host)) {
      return null;
    }

    const name = bare(host);
    const named = this.named.flatMap((n) => (n.kind === "socket" && n.host === name ? n.port : []));
    const allowed = await socketPoliciesAllow(
      this.requester,
      port,
      [...named, port],
      this.socketPolicyPort,
      (at, master) => this.socketPolicy(host, at, master),
    );
    return allowed ? null : `no socket policy on ${host} grants ${this.describe()}`;
  }

  /**
   * Why the SWF may not send `method` to `url` for `purpose` with headers
   * named `headers`, or null where it may. A local-with-filesystem SWF
   * reads the files in its own directory and below, and reaches no network;
   * a local-with-network one reaches the network and no file but itself;
   * a remote one no file at all; a local-trusted one anything. On the
   * network, reading data from another origin, or sending it headers of
   * its own, needs that origin's policy files to grant the SWF.
   */
  async requestRefusal(
    url: URL,
    purpose: string,
    headers: readonly string[],
  ): Promise<string | null> {
    const refusal = await this.judgeRequest(url, purpose, headers);
    if (refusal) {
      this.onRefused(`no load of ${url.href.slice(0, 2048)}: ${refusal}`);
    }

    return refusal;
  }

  private async judgeRequest(
    url: URL,
    purpose: string,
    headers: readonly string[],
  ): Promise<string | null> {
    if (url.protocol === "file:") {
      return this.fileRefusal(url);
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return `no ${url.protocol} URL is loaded`;
    }

    switch (this.sandboxType) {
      case "localWithFile":
        return "a local-with-filesystem SWF has no network";
      case "localTrusted":
        return null;
    }

    const same = this.sandboxType === "remote" && this.swf?.origin === url.origin;
    const custom = headers.filter((n) => n.toLowerCase() !== "content-type");
    const needsAccess = !same && purpose === "data";
    const needsHeaders = !same && custom.length > 0;
    if ((!needsAccess && !needsHeaders) || this.policyIgnored(url.hostname)) {
      return null;
    }

    const named = this.named.flatMap((n) => (n.kind === "url" ? n.url : []));
    const policies = await sitePolicies(url, named, (policyUrl) => this.urlPolicy(policyUrl));
    if (needsAccess && !allowsAccess(policies, this.requester, url)) {
      return `no policy file on ${url.origin} grants ${this.describe()}`;
    }

    if (needsHeaders && !allowsHeaders(policies, this.requester, url, custom)) {
      return `no policy file on ${url.origin} lets it send ${custom.join(", ")}`;
    }

    return null;
  }

  private fileRefusal(url: URL): string | null {
    const swf = this.swf?.protocol === "file:" ? this.swf : null;
    switch (this.sandboxType) {
      case "localTrusted":
        return null;
      case "remote":
        return "a remote SWF reads no local file";
    }

    if (swf && url.pathname === swf.pathname) {
      return null;
    }

    if (this.sandboxType === "localWithNetwork") {
      return "a local-with-network SWF reads no local file but itself";
    }

    const directory = swf ? fileURLToPath(new URL(".", swf)) : null;
    return directory && fileURLToPath(url).startsWith(directory)
      ? null
      : "a local-with-filesystem SWF reads only the files beside it and below";
  }

  private describe(): string {
    return this.requester.host === null ? 'a local SWF (domain="*")' : this.requester.host;
  }

  /** A URL policy file, asked for once; null where there is none, or it failed. */
  private urlPolicy(url: URL): Promise<UrlPolicy | null> {
    let policy = this.urlPolicies.get(url.href);
    if (!policy) {
      policy = timed(
        (async () => {
          try {
            const response = await fetch(url, {
              redirect: "manual",
              signal: AbortSignal.timeout(this.policyTimeout),
            });
            const length = Number(response.headers.get("content-length") ?? 0);
            if (response.status !== 200 || length > MAX_POLICY) {
              await response.body?.cancel();
              return null;
            }

            const bytes = new Uint8Array(await response.arrayBuffer());
            return bytes.length > MAX_POLICY
              ? null
              : urlPolicyOf(url, response.status, [...response.headers], bytes);
          } catch {
            return null;
          }
        })(),
        this.policyTimeout,
      );
      this.urlPolicies.set(url.href, policy);
    }

    return policy;
  }

  /** The socket policy on `host`:`port`, asked for once; null where none came in time. */
  private socketPolicy(host: string, port: number, master: boolean): Promise<SocketPolicy | null> {
    const key = `${bare(host)}|${port}`;
    let policy = this.socketPolicies.get(key);
    if (!policy) {
      const socket = connect({ host: bare(host), port });
      policy = timed(
        readSocketPolicy(socket, port),
        master ? this.masterSocketTimeout : this.policyTimeout,
      ).finally(() => socket.destroy());
      this.socketPolicies.set(key, policy);
    }

    return policy;
  }
}
