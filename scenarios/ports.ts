// Node's own imports alone: CI's `sync` job tests this with no `npm ci` at the root.
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Until nothing listens on `ports` on this machine, for at most `ms`, else what does. */
export async function free(ports: number[], ms = 10_000) {
  const end = Date.now() + ms;
  for (const port of ports) {
    // the relay's workerd listens on localhost, which may be IPv6's alone
    // a server on `::` or 0.0.0.0 leaves both loopbacks free to bind, but not 0.0.0.0
    const open = (host: string) => new Promise<boolean>((resolve) => {
      const probe = createServer().once("error", (e: NodeJS.ErrnoException) => resolve(e.code !== "EADDRINUSE")).listen(port, host, () => probe.close(() => resolve(true)));
    });
    while (!await open("127.0.0.1") || !await open("::1") || !await open("0.0.0.0")) {
      if (Date.now() > end) {
        // a connection whose own port it is takes it as surely as a server
        const who = [["lsof", "-nP", `-iTCP:${port}`], ["ss", "-tanp", `sport = :${port}`]].map(([cmd, ...args]) => {
          try {
            return execFileSync(cmd!, args, { encoding: "utf8", timeout: 5000 });
          } catch {
            return "";
          }
        }).find((out) => out.trim().split("\n").length > 1);
        throw new Error(`port ${port} is taken${who ? `: ${who}` : ""}`);
      }
      await sleep(250);
    }
  }
}
