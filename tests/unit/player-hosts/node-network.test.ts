// What node's hosts let a SWF reach (NodeNetwork) by its sandbox, a socket
// policy read off a server, and the memory node and the browser report for
// flash.system.System.
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { after, test } from "node:test";
import { NodeNetwork, nodeMemory, readSocketPolicy } from "@swf2es/player-hosts/node";
import { browserMemory } from "../../../packages/player/dist/hosts.js";

const servers: ReturnType<typeof createServer>[] = [];
after(() => {
  for (const server of servers) {
    server.close();
  }
});

async function serve(answer: (request: string) => string | null): Promise<number> {
  const server = createServer((peer) => {
    peer.on("data", (bytes) => {
      const reply = answer(bytes.toString());
      if (reply !== null) {
        peer.end(reply);
      }
    });
    peer.on("error", () => {});
  });
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

test("a socket policy is read up to its NUL, and none from a server that answers otherwise", async () => {
  const policy =
    '<cross-domain-policy><allow-access-from domain="*" to-ports="*"/></cross-domain-policy>';
  const good = await serve((request) =>
    request === "<policy-file-request/>\0" ? `${policy}\0trailing` : null,
  );
  const read = await readSocketPolicy(connect({ host: "127.0.0.1", port: good }), good);
  assert.equal(read?.port, good);
  assert.equal(read?.policy.access[0].domain, "*");

  const html = await serve(() => "<html></html>");
  assert.equal(await readSocketPolicy(connect({ host: "127.0.0.1", port: html }), html), null);

  const long = await serve(() => "x".repeat(4096));
  assert.equal(
    await readSocketPolicy(connect({ host: "127.0.0.1", port: long }), long, 1024),
    null,
  );
});

test("each sandbox reaches the files and network Flash let it", async () => {
  const swf = "file:///movies/game/main.swf";
  const refusal = (network: NodeNetwork, url: string, purpose = "data") =>
    network.requestRefusal(new URL(url), purpose, []);

  const files = new NodeNetwork({ swf, sandboxType: "localWithFile" });
  assert.equal(await refusal(files, "file:///movies/game/levels/1.xml"), null);
  assert.match((await refusal(files, "file:///movies/other.xml")) ?? "", /beside it and below/);
  assert.match((await refusal(files, "http://example.test/a")) ?? "", /no network/);
  assert.match((await files.socketRefusal("127.0.0.1", 1)) ?? "", /no network/);

  const network = new NodeNetwork({ swf });
  assert.equal(network.sandboxType, "localWithNetwork");
  assert.equal(await refusal(network, swf), null);
  assert.match((await refusal(network, "file:///movies/game/a.xml")) ?? "", /but itself/);
  // Content and sends from anywhere; data only as a policy grants.
  assert.equal(await refusal(network, "http://127.0.0.1:1/image.png", "content"), null);
  assert.equal(await refusal(network, "http://127.0.0.1:1/a", "send"), null);

  const remote = new NodeNetwork({ swf: "http://swf.test/main.swf" });
  assert.equal(remote.sandboxType, "remote");
  assert.deepEqual(remote.requester, { host: "swf.test", scheme: "http" });
  assert.equal(await refusal(remote, "http://swf.test/data.xml"), null);
  assert.match((await refusal(remote, "file:///etc/hosts")) ?? "", /reads no local file/);
  assert.match((await refusal(remote, "ftp://swf.test/a")) ?? "", /no ftp: URL/);

  const trusted = new NodeNetwork({ swf, sandboxType: "localTrusted" });
  assert.equal(await refusal(trusted, "file:///etc/hosts"), null);
  assert.equal(await refusal(trusted, "http://127.0.0.1:1/a"), null);
  assert.equal(trusted.socketAllowedAtOnce("anywhere.test"), true);
});

test("ignored policy files grant every host's, or the named hosts' alone", async () => {
  const all = new NodeNetwork({ ignorePolicyFiles: true });
  assert.equal(all.socketAllowedAtOnce("example.test"), true);
  assert.equal(
    await all.requestRefusal(new URL("http://127.0.0.1:1/a"), "data", ["X-Custom"]),
    null,
  );

  const refused: string[] = [];
  const named = new NodeNetwork({
    ignorePolicyFiles: ["Example.test", "[::1]"],
    onRefused: (message) => refused.push(message),
    policyTimeout: 500,
  });
  assert.equal(named.socketAllowedAtOnce("example.TEST"), true);
  assert.equal(named.socketAllowedAtOnce("::1"), true);
  assert.equal(named.socketAllowedAtOnce("other.test"), false);
  assert.match(
    (await named.requestRefusal(new URL("http://127.0.0.1:1/a"), "data", [])) ?? "",
    /no policy file on http:\/\/127\.0\.0\.1:1 grants a local SWF/,
  );
  assert.equal(refused.length, 1);

  // Ignored or not, a local-with-filesystem SWF has no network.
  const files = new NodeNetwork({ sandboxType: "localWithFile", ignorePolicyFiles: true });
  assert.equal(files.socketAllowedAtOnce("example.test"), false);
});

test("node reports its heap and resident set; a browser its heap where it tells it", () => {
  const usage = nodeMemory();
  assert.ok(usage.total > 0 && usage.free >= 0 && usage.private > 0);

  const performance = globalThis.performance as typeof globalThis.performance & {
    memory?: unknown;
  };
  assert.equal(browserMemory(), null);
  Object.defineProperty(performance, "memory", {
    configurable: true,
    value: { usedJSHeapSize: 30, totalJSHeapSize: 50, jsHeapSizeLimit: 100 },
  });
  try {
    assert.deepEqual(browserMemory()?.(), { total: 30, free: 20, private: 50 });
  } finally {
    delete performance.memory;
  }
});
