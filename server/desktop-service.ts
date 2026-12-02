import { mkdir, readdir, stat, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type {
  CaptureFrame,
  ComputerControlSettingsValues,
  DesktopRect,
  DisplayInfo,
  WindowInfo,
  desktopCaptureRpc,
  desktopClipboardGetRpc,
  desktopClipboardSetRpc,
  desktopKeyboardPressRpc,
  desktopKeyboardTypeRpc,
  desktopMouseRpc,
  desktopStateRpc,
  desktopWindowActionRpc,
  desktopWindowsListRpc,
} from "../shared/contracts";
import { WindowsDesktopWorker } from "./desktop-worker";

interface RawStateResponse {
  virtualBounds: DesktopRect;
  cursor: { x: number; y: number };
  displays: DisplayInfo[];
  activeWindow: WindowInfo | null;
}

export interface SavedCaptureResult {
  path: string;
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
  byteLength: number;
  sourceBounds: DesktopRect;
  cursor: { x: number; y: number };
  timestamp: number;
}

const MAX_RETAINED_SCREENSHOTS = 40;

export type ControlCancelHandler = (cancelledAgentIds: string[], reason: string) => void;

export class DesktopService {
  private readonly worker: WindowsDesktopWorker;
  private readonly screenshotDir: string;
  private readonly activeAgents = new Map<string, string>();
  private readonly cancelledAgents = new Set<string>();
  private readonly cancelHandlers = new Set<ControlCancelHandler>();
  private overlayShown = false;
  private unsubscribeWorkerEvents: (() => void) | null = null;

  constructor(worker?: WindowsDesktopWorker) {
    this.worker = worker ?? new WindowsDesktopWorker();
    this.screenshotDir = path.join(os.tmpdir(), "paseo-computer-control", "screenshots");
    this.unsubscribeWorkerEvents = this.worker.onEvent((eventName, data) => {
      if (eventName === "cancel_requested") {
        const reason =
          data && typeof data === "object" && "reason" in data && typeof data.reason === "string"
            ? data.reason
            : "user_stop_button";
        void this.cancelAllControl(reason);
      }
    });
  }

  public onCancelRequested(handler: ControlCancelHandler): () => void {
    this.cancelHandlers.add(handler);
    return () => {
      this.cancelHandlers.delete(handler);
    };
  }

  public isControlActive(): boolean {
    return this.activeAgents.size > 0;
  }

  public getControlLabel(): string | null {
    if (this.activeAgents.size === 0) {
      return null;
    }
    const first = this.activeAgents.values().next().value;
    return first ?? "Paseo is controlling this computer";
  }

  public async beginAgentControl(
    agentId: string,
    agentTitle: string | null,
    settings: ComputerControlSettingsValues,
  ): Promise<void> {
    if (this.cancelledAgents.has(agentId)) {
      throw new Error(
        "Desktop control was cancelled by the user via the Stop Control button. Stop controlling the desktop immediately and wait for user instructions.",
      );
    }

    const label = "Paseo is controlling this computer";
    this.activeAgents.set(agentId, label);

    if (settings.showControlOverlay && this.isSupported()) {
      this.overlayShown = true;
      await this.worker.call("overlay_show", { label }).catch((err) => {
        console.error("[computer-control] Failed to show overlay:", err);
      });
    }
  }

  public async endAgentControl(agentId: string): Promise<void> {
    this.activeAgents.delete(agentId);
    this.cancelledAgents.delete(agentId);
    if (this.activeAgents.size === 0 && this.overlayShown) {
      this.overlayShown = false;
      await this.worker.call("overlay_hide", {}).catch(() => {});
    }
  }

  public clearAgentCancellation(agentId: string): void {
    this.cancelledAgents.delete(agentId);
  }

  public async cancelAllControl(reason: string): Promise<string[]> {
    const cancelledIds = Array.from(this.activeAgents.keys());
    for (const id of cancelledIds) {
      this.cancelledAgents.add(id);
    }
    this.activeAgents.clear();

    if (this.overlayShown || this.isSupported()) {
      this.overlayShown = false;
      await this.worker.call("overlay_hide", {}).catch(() => {});
    }

    for (const handler of this.cancelHandlers) {
      try {
        handler(cancelledIds, reason);
      } catch (err) {
        console.error("[computer-control] Cancel handler failed:", err);
      }
    }

    return cancelledIds;
  }

  public isSupported(): boolean {
    return this.worker.isSupported();
  }

  public async getState(
    signal?: AbortSignal,
  ): Promise<RpcOutput<typeof desktopStateRpc>> {
    if (!this.isSupported()) {
      return {
        platform: process.platform,
        supported: false,
        error: `Desktop control requires a Windows host (current platform: ${process.platform}).`,
        virtualBounds: { x: 0, y: 0, width: 0, height: 0 },
        cursor: { x: 0, y: 0 },
        displays: [],
        activeWindow: null,
        controlActive: false,
        controlLabel: null,
      };
    }

    try {
      const state = await this.worker.call<RawStateResponse>("state", {}, { signal });
      return {
        platform: process.platform,
        supported: true,
        error: null,
        virtualBounds: state.virtualBounds,
        cursor: state.cursor,
        displays: state.displays,
        activeWindow: state.activeWindow,
        controlActive: this.isControlActive(),
        controlLabel: this.getControlLabel(),
      };
    } catch (error) {
      return {
        platform: process.platform,
        supported: false,
        error: error instanceof Error ? error.message : String(error),
        virtualBounds: { x: 0, y: 0, width: 0, height: 0 },
        cursor: { x: 0, y: 0 },
        displays: [],
        activeWindow: null,
        controlActive: false,
        controlLabel: null,
      };
    }
  }

  public async captureFrame(
    input: RpcInput<typeof desktopCaptureRpc>,
    signal?: AbortSignal,
  ): Promise<CaptureFrame> {
    return await this.worker.call<CaptureFrame>(
      "capture",
      {
        displayId: input.displayId ?? "primary",
        format: input.format ?? "jpeg",
        quality: input.quality ?? 70,
        maxWidth: input.maxWidth ?? 1280,
        includeCursor: input.includeCursor ?? true,
        includeBase64: true,
        ...(input.region ? { region: input.region } : {}),
      },
      { signal },
    );
  }

  public async captureToFile(
    options: {
      displayId?: string;
      format?: "png" | "jpeg";
      quality?: number;
      maxWidth?: number;
      includeCursor?: boolean;
      region?: DesktopRect;
    },
    signal?: AbortSignal,
  ): Promise<SavedCaptureResult> {
    await mkdir(this.screenshotDir, { recursive: true });
    const format = options.format ?? "png";
    const ext = format === "png" ? "png" : "jpg";
    const filename = `desktop-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const outputPath = path.join(this.screenshotDir, filename);

    const result = await this.worker.call<SavedCaptureResult>(
      "capture",
      {
        displayId: options.displayId ?? "primary",
        format,
        quality: options.quality ?? 85,
        maxWidth: options.maxWidth ?? 1600,
        includeCursor: options.includeCursor ?? true,
        includeBase64: false,
        outputPath,
        ...(options.region ? { region: options.region } : {}),
      },
      { signal },
    );

    void this.pruneOldScreenshots().catch(() => {});
    return result;
  }

  private async pruneOldScreenshots(): Promise<void> {
    const entries = await readdir(this.screenshotDir);
    if (entries.length <= MAX_RETAINED_SCREENSHOTS) {
      return;
    }

    const withTimes = await Promise.all(
      entries.map(async (name) => {
        const full = path.join(this.screenshotDir, name);
        try {
          const info = await stat(full);
          return { full, mtimeMs: info.mtimeMs };
        } catch {
          return { full, mtimeMs: 0 };
        }
      }),
    );

    withTimes.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const toDelete = withTimes.slice(MAX_RETAINED_SCREENSHOTS);
    await Promise.all(toDelete.map((item) => unlink(item.full).catch(() => {})));
  }

  public async mouse(
    input: RpcInput<typeof desktopMouseRpc>,
    signal?: AbortSignal,
  ): Promise<RpcOutput<typeof desktopMouseRpc>> {
    return await this.worker.call<RpcOutput<typeof desktopMouseRpc>>(
      "mouse",
      input as unknown as Record<string, unknown>,
      { signal },
    );
  }

  public async keyboardType(
    input: RpcInput<typeof desktopKeyboardTypeRpc>,
    signal?: AbortSignal,
  ): Promise<RpcOutput<typeof desktopKeyboardTypeRpc>> {
    return await this.worker.call<RpcOutput<typeof desktopKeyboardTypeRpc>>(
      "keyboard_type",
      {
        text: input.text,
        delayMs: input.delayMs ?? 0,
      },
      { signal, timeoutMs: 30_000 },
    );
  }

  public async keyboardPress(
    input: RpcInput<typeof desktopKeyboardPressRpc>,
    signal?: AbortSignal,
  ): Promise<RpcOutput<typeof desktopKeyboardPressRpc>> {
    return await this.worker.call<RpcOutput<typeof desktopKeyboardPressRpc>>(
      "keyboard_press",
      {
        keys: input.keys,
        action: input.action ?? "tap",
      },
      { signal },
    );
  }

  public async listWindows(
    input: RpcInput<typeof desktopWindowsListRpc>,
    signal?: AbortSignal,
  ): Promise<RpcOutput<typeof desktopWindowsListRpc>> {
    return await this.worker.call<RpcOutput<typeof desktopWindowsListRpc>>(
      "windows_list",
      {
        includeMinimized: input.includeMinimized ?? true,
      },
      { signal },
    );
  }

  public async windowAction(
    input: RpcInput<typeof desktopWindowActionRpc>,
    settings: ComputerControlSettingsValues,
    signal?: AbortSignal,
  ): Promise<RpcOutput<typeof desktopWindowActionRpc>> {
    if (input.action === "close" && !settings.allowWindowClose) {
      throw new Error(
        "Closing windows is disabled in Computer Control plugin settings.",
      );
    }

    return await this.worker.call<RpcOutput<typeof desktopWindowActionRpc>>(
      "window_action",
      input as unknown as Record<string, unknown>,
      { signal },
    );
  }

  public async getClipboard(
    signal?: AbortSignal,
  ): Promise<RpcOutput<typeof desktopClipboardGetRpc>> {
    return await this.worker.call<RpcOutput<typeof desktopClipboardGetRpc>>(
      "clipboard_get",
      {},
      { signal },
    );
  }

  public async setClipboard(
    input: RpcInput<typeof desktopClipboardSetRpc>,
    signal?: AbortSignal,
  ): Promise<RpcOutput<typeof desktopClipboardSetRpc>> {
    return await this.worker.call<RpcOutput<typeof desktopClipboardSetRpc>>(
      "clipboard_set",
      { text: input.text },
      { signal },
    );
  }

  public async dispose(): Promise<void> {
    if (this.unsubscribeWorkerEvents) {
      this.unsubscribeWorkerEvents();
      this.unsubscribeWorkerEvents = null;
    }
    this.activeAgents.clear();
    this.cancelledAgents.clear();
    this.cancelHandlers.clear();
    this.overlayShown = false;
    await this.worker.dispose();
  }
}
