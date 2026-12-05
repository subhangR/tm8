import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import type {
  BrowserDriver,
  BrowserLaunch,
  DisposableBrowser,
} from "./driver.js";
import { refuse } from "../errors.js";
import { browseMode, type BrowseMode } from "../config.js";
export interface DockerCli {
  run(args: readonly string[]): Promise<string>;
}
export class ProcessDockerCli implements DockerCli {
  run(args: readonly string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn("docker", [...args], {
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stderr.resume();
      child.stdout.on("data", (b) => {
        out += b;
        if (out.length > 65536) child.kill();
      });
      child.on("error", () => reject(new Error("docker_unavailable")));
      child.on("exit", (code) =>
        code === 0 ? resolve(out.trim()) : reject(new Error("docker_failed")),
      );
    });
  }
}
export interface ContainerIsolation {
  /** Reviewed preloaded image digest; --pull=never is mandatory. */
  image: string;
  /** Operator-provisioned internal network with proxy-only firewall; not created here. */
  network: string;
  proxyAddress: string;
  /** Operator's reviewed seccomp file. Not a host mount. */
  seccompProfile: string;
  /** Required external boundary attestation and reaper; absent refuses before Docker. */
  verify(): Promise<boolean>;
  registerReaper(container: string, deadline: number): Promise<void>;
  /** Trusted worker control over a private pipe. No TCP CDP or published port. */
  connect(container: string): Promise<DisposableBrowser>;
}
/** Launcher is unit-tested using fake Docker only on this host. No implicit local fallback. */
export class ContainerDriver implements BrowserDriver {
  readonly kind = "container" as const;
  #dirty = false;
  constructor(
    private docker: DockerCli,
    private isolation: ContainerIsolation,
    private now = Date.now,
    private mode: BrowseMode = browseMode(),
  ) {}
  async launch(_options: BrowserLaunch): Promise<DisposableBrowser> {
    if (this.mode !== "fixture") refuse("disabled");
    if (this.#dirty) refuse("isolation_unavailable");
    const i = this.isolation;
    if (
      !/^[-\w./]+@sha256:[a-f0-9]{64}$/.test(i.image) ||
      !/^tm8-browse-[-\w]+$/.test(i.network) ||
      !i.seccompProfile.startsWith("/") ||
      !(await i.verify())
    )
      refuse("isolation_unavailable");
    const proxy = new URL(i.proxyAddress);
    if (
      proxy.protocol !== "http:" ||
      proxy.username ||
      proxy.password ||
      !proxy.port
    )
      refuse("isolation_unavailable");
    const name = "tm8-browse-" + randomUUID();
    let created = false;
    const cleanup = async () => {
      try {
        await this.docker.run(["rm", "--force", name]);
      } catch {
        this.#dirty = true;
        refuse("isolation_unavailable");
      }
    };
    try {
      await this.docker.run([
        "create",
        "--pull=never",
        "--name",
        name,
        "--read-only",
        "--user",
        "1000:1000",
        "--cap-drop=ALL",
        "--security-opt",
        "no-new-privileges:true",
        "--security-opt",
        "seccomp=" + i.seccompProfile,
        "--cpus",
        "2",
        "--memory",
        "1g",
        "--memory-swap",
        "1g",
        "--pids-limit",
        "256",
        "--ulimit",
        "core=0",
        "--tmpfs",
        "/tmp:rw,nosuid,nodev,size=268435456,uid=1000,gid=1000",
        "--shm-size",
        "256m",
        "--network",
        i.network,
        "--env",
        "HOME=/tmp",
        "--env",
        "TM8_BROWSE_PROXY=" + i.proxyAddress,
        "--env",
        "TM8_BROWSE_DEADLINE=" + String(this.now() + 20 * 60000),
        i.image,
      ]);
      created = true;
      await i.registerReaper(name, this.now() + 20 * 60000);
      await this.docker.run(["start", name]);
      const browser = await i.connect(name);
      let closed = false;
      return {
        ...browser,
        close: async () => {
          if (closed) return;
          try {
            await browser.close();
          } finally {
            await cleanup();
          }
          closed = true;
        },
      };
    } catch {
      if (created) await cleanup();
      refuse("isolation_unavailable");
    }
  }
}
