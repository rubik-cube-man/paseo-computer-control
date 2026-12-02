import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execCommand, terminateProcess } from "@getpaseo/plugin/server";
import { WIN32_HELPER_CS } from "./win32-helper-source";

interface HelperResponse {
  id?: number;
  ok?: boolean;
  data?: unknown;
  error?: string;
  event?: string;
}

export type HelperEventListener = (eventName: string, data: unknown) => void;

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const CSC_CANDIDATES = [
  "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe",
  "C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe",
];

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function findCsc(): Promise<string> {
  const windir = process.env.SystemRoot || process.env.WINDIR || "C:\\Windows";
  const candidates = [
    path.join(windir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
    path.join(windir, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
    ...CSC_CANDIDATES,
  ];
  for (const candidate of candidates) {
    if (await fileExists(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    "Could not locate .NET Framework csc.exe on this Windows host. Expected under %SystemRoot%\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe.",
  );
}

export class WindowsDesktopWorker {
  private readonly cacheDir: string;
  private compiledExePath: string | null = null;
  private compilePromise: Promise<string> | null = null;
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = "";
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private eventListeners = new Set<HelperEventListener>();
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(cacheDir?: string) {
    this.cacheDir =
      cacheDir ?? path.join(os.tmpdir(), "paseo-computer-control", "bin");
  }

  public onEvent(listener: HelperEventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  public isSupported(): boolean {
    return process.platform === "win32";
  }

  private async ensureCompiled(): Promise<string> {
    if (!this.isSupported()) {
      throw new Error(
        `Desktop control helper currently supports Windows hosts only (current platform: ${process.platform}).`,
      );
    }
    if (this.compiledExePath && (await fileExists(this.compiledExePath))) {
      return this.compiledExePath;
    }
    if (this.compilePromise) {
      return this.compilePromise;
    }

    this.compilePromise = (async () => {
      await mkdir(this.cacheDir, { recursive: true });
      const hash = createHash("sha256")
        .update(WIN32_HELPER_CS)
        .digest("hex")
        .slice(0, 16);
      const exePath = path.join(this.cacheDir, `desktop-helper-${hash}.exe`);

      if (await fileExists(exePath)) {
        this.compiledExePath = exePath;
        return exePath;
      }

      const csPath = path.join(this.cacheDir, `desktop-helper-${hash}.cs`);
      const tempExePath = path.join(
        this.cacheDir,
        `desktop-helper-${hash}.${process.pid}.${Date.now()}.tmp.exe`,
      );
      await writeFile(csPath, WIN32_HELPER_CS, "utf8");

      const csc = await findCsc();
      try {
        await execCommand(csc, [
          "/nologo",
          "/optimize+",
          "/target:exe",
          `/out:${tempExePath}`,
          "/reference:System.Drawing.dll",
          "/reference:System.Windows.Forms.dll",
          "/reference:System.Web.Extensions.dll",
          csPath,
        ]);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to compile Windows desktop helper: ${detail}`);
      }

      // Move into final path, tolerating races if another instance compiled the same hash.
      if (!(await fileExists(exePath))) {
        const { rename } = await import("node:fs/promises");
        try {
          await rename(tempExePath, exePath);
        } catch {
          if (!(await fileExists(exePath))) {
            throw new Error(`Compiled helper binary missing at ${exePath}`);
          }
        }
      } else {
        const { unlink } = await import("node:fs/promises");
        await unlink(tempExePath).catch(() => {});
      }

      this.compiledExePath = exePath;
      return exePath;
    })().finally(() => {
      this.compilePromise = null;
    });

    return this.compilePromise;
  }

  private async ensureProcess(): Promise<ChildProcessWithoutNullStreams> {
    if (this.disposed) {
      throw new Error("Desktop control worker has been disposed.");
    }
    if (this.child && this.child.exitCode === null && !this.child.killed) {
      return this.child;
    }

    const exePath = await this.ensureCompiled();
    const proc = spawn(exePath, [], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    this.child = proc;
    this.stdoutBuffer = "";

    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => {
      this.stdoutBuffer += chunk;
      let newlineIdx = this.stdoutBuffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = this.stdoutBuffer.slice(0, newlineIdx).trim();
        this.stdoutBuffer = this.stdoutBuffer.slice(newlineIdx + 1);
        if (line.length > 0) {
          this.handleResponseLine(line);
        }
        newlineIdx = this.stdoutBuffer.indexOf("\n");
      }
    });

    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk: string) => {
      const trimmed = chunk.trim();
      if (trimmed.length > 0) {
        console.error(`[desktop-helper stderr] ${trimmed}`);
      }
    });

    proc.on("exit", (code, signal) => {
      if (this.child === proc) {
        this.child = null;
      }
      const err = new Error(
        `Windows desktop helper exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"}).`,
      );
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(err);
        this.pending.delete(id);
      }
    });

    proc.on("error", (err) => {
      if (this.child === proc) {
        this.child = null;
      }
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(err);
        this.pending.delete(id);
      }
    });

    return proc;
  }

  private handleResponseLine(line: string): void {
    let parsed: HelperResponse;
    try {
      parsed = JSON.parse(line) as HelperResponse;
    } catch (error) {
      console.error("[desktop-helper] Failed to parse JSON line:", error);
      return;
    }

    if (typeof parsed.event === "string") {
      for (const listener of this.eventListeners) {
        try {
          listener(parsed.event, parsed.data);
        } catch (err) {
          console.error("[desktop-helper] Event listener error:", err);
        }
      }
      return;
    }

    if (typeof parsed.id !== "number") {
      return;
    }

    const entry = this.pending.get(parsed.id);
    if (!entry) {
      return;
    }
    this.pending.delete(parsed.id);
    clearTimeout(entry.timer);

    if (parsed.ok) {
      entry.resolve(parsed.data);
    } else {
      entry.reject(new Error(parsed.error || "Desktop helper operation failed."));
    }
  }

  public call<T>(
    op: string,
    params: Record<string, unknown> = {},
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<T> {
    const run = async (): Promise<T> => {
      if (options?.signal?.aborted) {
        throw new Error("Desktop control operation aborted.");
      }

      const proc = await this.ensureProcess();
      const id = this.nextId++;
      const timeoutMs = options?.timeoutMs ?? 20_000;

      return await new Promise<T>((resolve, reject) => {
        const onAbort = () => {
          const entry = this.pending.get(id);
          if (entry) {
            this.pending.delete(id);
            clearTimeout(entry.timer);
            reject(new Error("Desktop control operation aborted."));
          }
        };

        const timer = setTimeout(() => {
          this.pending.delete(id);
          options?.signal?.removeEventListener("abort", onAbort);
          reject(new Error(`Desktop helper timed out after ${timeoutMs}ms on op "${op}".`));
        }, timeoutMs);

        if (options?.signal) {
          options.signal.addEventListener("abort", onAbort, { once: true });
        }

        this.pending.set(id, {
          resolve: (value) => {
            options?.signal?.removeEventListener("abort", onAbort);
            resolve(value as T);
          },
          reject: (error) => {
            options?.signal?.removeEventListener("abort", onAbort);
            reject(error);
          },
          timer,
        });

        const payload = `${JSON.stringify({ id, op, params })}\n`;
        proc.stdin.write(payload, "utf8", (writeErr) => {
          if (writeErr) {
            const entry = this.pending.get(id);
            if (entry) {
              this.pending.delete(id);
              clearTimeout(entry.timer);
              options?.signal?.removeEventListener("abort", onAbort);
              reject(writeErr);
            }
          }
        });
      });
    };

    const next = this.queue.then(run, run);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    const proc = this.child;
    this.child = null;

    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error("Desktop control worker disposed."));
      this.pending.delete(id);
    }

    if (proc && proc.exitCode === null && !proc.killed) {
      try {
        proc.stdin.end();
      } catch {
        // Ignore write-end errors during teardown.
      }
      await terminateProcess(proc).catch(() => {});
    }
  }
}
