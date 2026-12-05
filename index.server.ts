import { createHash } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  DEFAULT_SETTINGS,
  computerControlSettings,
  desktopCaptureRpc,
  desktopClipboardGetRpc,
  desktopClipboardSetRpc,
  desktopControlStopRpc,
  desktopKeyboardPressRpc,
  desktopKeyboardTypeRpc,
  desktopMouseRpc,
  desktopStateRpc,
  desktopStreamSub,
  desktopWindowActionRpc,
  desktopWindowsListRpc,
  type ComputerControlSettingsValues,
} from "./shared/contracts";
import {
  queueCancelRpc,
  queueDispatchNowRpc,
  queueEnqueueRpc,
  queueReleaseLockRpc,
  queueReorderRpc,
  queueStateRpc,
  queueWatchSub,
} from "./shared/queue-contracts";
import {
  DESKTOP_AGENT_INSTRUCTIONS,
  createDesktopAgentTools,
  shouldAttachDesktopTools,
} from "./server/agent-tools";
import { DesktopService } from "./server/desktop-service";
import { WorkQueueManager } from "./server/work-queue";

function waitWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export default function contribute(server: PluginServerContext) {
  const desktop = new DesktopService();
  const settingsHandle = server.registerSettings(computerControlSettings);

  let cachedSettings: ComputerControlSettingsValues | null = null;
  const unsubscribeSettings = settingsHandle.subscribe((next) => {
    if (next.status === "ready") {
      cachedSettings = next.values;
    }
  });

  async function getCurrentSettings(): Promise<ComputerControlSettingsValues> {
    if (cachedSettings) {
      return cachedSettings;
    }
    const state = await settingsHandle.read();
    if (state.status === "ready") {
      cachedSettings = state.values;
      return state.values;
    }
    return DEFAULT_SETTINGS;
  }

  const workQueue = new WorkQueueManager(getCurrentSettings);

  server.handle(queueStateRpc, async (_input, { paseo }) => {
    await workQueue.init(paseo);
    return await workQueue.reconcile(paseo);
  });

  server.handle(queueWatchSub, async (_input, { paseo, push, signal }) => {
    await workQueue.init(paseo);
    if (signal.aborted) return;

    await push(workQueue.getSnapshot());
    if (signal.aborted) return;

    await new Promise<void>((resolve) => {
      const unsubscribe = workQueue.subscribe((snapshot) => {
        if (!signal.aborted) {
          void push(snapshot).catch(() => {});
        }
      });
      const onAbort = () => {
        unsubscribe();
        resolve();
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    });
  });

  server.handle(queueEnqueueRpc, async (input, { paseo }) => {
    await workQueue.init(paseo);
    return await workQueue.enqueue(input, paseo);
  });

  server.handle(queueReorderRpc, async (input, { paseo }) => {
    await workQueue.init(paseo);
    return await workQueue.reorder(input.itemId, input.action);
  });

  server.handle(queueCancelRpc, async (input, { paseo }) => {
    await workQueue.init(paseo);
    return await workQueue.cancel(input.itemId);
  });

  server.handle(queueDispatchNowRpc, async (input, { paseo }) => {
    await workQueue.init(paseo);
    return await workQueue.dispatchNow(input.itemId, paseo);
  });

  server.handle(queueReleaseLockRpc, async (input, { paseo }) => {
    await workQueue.init(paseo);
    return await workQueue.releaseLock(input.projectId, paseo);
  });

  server.handle(desktopStateRpc, async (_input) => {
    return await desktop.getState();
  });

  server.handle(desktopControlStopRpc, async (_input, { paseo }) => {
    const stopped = await desktop.cancelAllControl("ui_stop_button");
    for (const agentId of stopped) {
      void paseo.agents
        .ref(agentId)
        .reload()
        .catch((err) => {
          console.error(`[computer-control] Failed to interrupt agent ${agentId}:`, err);
        });
    }
    return { ok: true as const, stoppedAgents: stopped.length };
  });

  server.handle(desktopCaptureRpc, async (input) => {
    return await desktop.captureFrame(input);
  });

  server.handle(desktopMouseRpc, async (input) => {
    return await desktop.mouse(input);
  });

  server.handle(desktopKeyboardTypeRpc, async (input) => {
    return await desktop.keyboardType(input);
  });

  server.handle(desktopKeyboardPressRpc, async (input) => {
    return await desktop.keyboardPress(input);
  });

  server.handle(desktopWindowsListRpc, async (input) => {
    return await desktop.listWindows(input);
  });

  server.handle(desktopWindowActionRpc, async (input) => {
    const settings = await getCurrentSettings();
    return await desktop.windowAction(input, settings);
  });

  server.handle(desktopClipboardGetRpc, async () => {
    return await desktop.getClipboard();
  });

  server.handle(desktopClipboardSetRpc, async (input) => {
    return await desktop.setClipboard(input);
  });

  server.handle(desktopStreamSub, async (input, { push, signal }) => {
    const frameIntervalMs = Math.max(66, Math.round(1000 / Math.max(1, input.fps)));
    let consecutiveErrors = 0;
    let lastFrameSignature: string | null = null;

    while (!signal.aborted) {
      const startedAt = Date.now();
      try {
        const frame = await desktop.captureFrame(
          {
            displayId: input.displayId,
            format: "jpeg",
            quality: input.quality,
            maxWidth: input.maxWidth,
            includeCursor: input.includeCursor,
          },
          signal,
        );
        if (signal.aborted) break;
        consecutiveErrors = 0;

        // Skip pushing unchanged frames so idle screens use zero bandwidth and zero client GPU decodes.
        const imageHash = createHash("sha1").update(frame.base64).digest("hex");
        const signature = `${frame.width}x${frame.height}:${frame.cursor.x},${frame.cursor.y}:${imageHash}`;
        if (signature !== lastFrameSignature) {
          lastFrameSignature = signature;
          try {
            await push({ type: "frame", frame });
          } catch {
            break;
          }
        }
      } catch (error) {
        if (signal.aborted) break;
        consecutiveErrors += 1;
        lastFrameSignature = null;
        const message = error instanceof Error ? error.message : String(error);
        try {
          await push({ type: "error", message });
        } catch {
          break;
        }
        await waitWithSignal(Math.min(5000, 1000 * consecutiveErrors), signal);
        continue;
      }

      const elapsed = Date.now() - startedAt;
      const remaining = frameIntervalMs - elapsed;
      if (remaining > 0) {
        await waitWithSignal(remaining, signal);
      }
    }
  });

  const agentTools = createDesktopAgentTools(desktop, getCurrentSettings);

  // Track the latest Paseo API instance from hooks/RPCs so the on-screen Stop button can interrupt active agents.
  let latestPaseo: Parameters<Parameters<typeof server.addHook<"agent.turn.before">>[1]>[1]["paseo"] | null =
    null;

  const unsubscribeCancel = desktop.onCancelRequested((cancelledAgentIds, reason) => {
    console.log(
      `[computer-control] Control stopped (${reason}); cancelling ${cancelledAgentIds.length} active agent(s)`,
    );
    if (!latestPaseo) return;
    for (const agentId of cancelledAgentIds) {
      void latestPaseo.agents
        .ref(agentId)
        .reload()
        .catch((err) => {
          console.error(`[computer-control] Failed to interrupt agent ${agentId}:`, err);
        });
    }
  });

  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    latestPaseo = paseo;
    if (!desktop.isSupported()) {
      return;
    }
    const settings = await getCurrentSettings();
    if (!shouldAttachDesktopTools(request, settings)) {
      return;
    }

    return {
      ...request,
      tools: [...request.tools, ...agentTools],
      ...(settings.appendAgentInstructions
        ? {
            appendSystemPrompt: [
              ...(request.appendSystemPrompt ?? []),
              DESKTOP_AGENT_INSTRUCTIONS,
            ],
          }
        : {}),
    };
  });

  server.addHook("agent.create.after", async ({ agent }, { paseo }) => {
    latestPaseo = paseo;
    await workQueue.init(paseo);
    await workQueue.onAgentCreated(agent, paseo);
  });

  server.addHook("agent.turn.before", async ({ agent }, { paseo }) => {
    latestPaseo = paseo;
    desktop.clearAgentCancellation(agent.id);
    await workQueue.init(paseo);
    await workQueue.onTurnStarted(agent, paseo);
  });

  server.addHook("agent.turn.after", async ({ agent }, { paseo }) => {
    latestPaseo = paseo;
    await desktop.endAgentControl(agent.id);
    await workQueue.init(paseo);
    await workQueue.onTurnEnded(agent, paseo);
  });

  server.addHook("agent.close.after", async ({ agent }, { paseo }) => {
    latestPaseo = paseo;
    await desktop.endAgentControl(agent.id);
    await workQueue.init(paseo);
    await workQueue.onAgentClosed(agent, paseo);
  });

  server.addHook("agent.archive.after", async ({ agent }, { paseo }) => {
    latestPaseo = paseo;
    await desktop.endAgentControl(agent.id);
    await workQueue.init(paseo);
    await workQueue.onAgentClosed(agent, paseo);
  });

  // Warm up the Windows helper in the background so first capture/action is instant.
  if (desktop.isSupported()) {
    void desktop
      .getState()
      .then((state) => {
        if (state.supported) {
          console.log(
            `[computer-control] Ready on win32 (${state.displays.length} display(s), ${state.virtualBounds.width}x${state.virtualBounds.height})`,
          );
        } else if (state.error) {
          console.error(`[computer-control] Warmup failed: ${state.error}`);
        }
      })
      .catch((error) => {
        console.error("[computer-control] Warmup error:", error);
      });
  }

  return async () => {
    unsubscribeCancel();
    unsubscribeSettings();
    workQueue.dispose();
    await desktop.dispose();
  };
}
