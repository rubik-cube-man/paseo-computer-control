import {
  defineAgentTool,
  type AgentToolDefinition,
  type PluginSessionOpenRequest,
} from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  AGENT_METADATA_KEY,
  mouseButtonSchema,
  rectSchema,
  type ComputerControlSettingsValues,
  type DesktopRect,
} from "../shared/contracts";
import type { DesktopService } from "./desktop-service";

interface LastScreenshotMeta {
  width: number;
  height: number;
  sourceBounds: DesktopRect;
}

export const DESKTOP_AGENT_INSTRUCTIONS = [
  "Desktop control tools are attached for this Windows host.",
  "Workflow: call desktop_screenshot first to see the screen, then inspect the returned image path with your file/image reader before clicking or typing.",
  "Coordinates: desktop_mouse_action accepts either coordinateSpace='desktop' (virtual desktop physical pixels) or coordinateSpace='screenshot' (pixel coordinates directly from your most recent desktop_screenshot, automatically scaled and offset to the captured monitor/region).",
  "After UI actions (clicking, typing, opening apps, switching windows), take another desktop_screenshot to verify the result.",
].join(" ");

export function shouldAttachDesktopTools(
  request: PluginSessionOpenRequest,
  settings: ComputerControlSettingsValues,
): boolean {
  if (request.purpose === "history") {
    return false;
  }
  if (settings.agentToolsMode === "off") {
    return false;
  }
  if (request.background && !settings.allowBackgroundAgents) {
    return false;
  }

  const override = request.metadata[AGENT_METADATA_KEY];
  if (override === true) {
    return true;
  }
  if (override === false) {
    return false;
  }

  return settings.agentToolsMode === "all";
}

function mapPoint(
  x: number,
  y: number,
  coordinateSpace: "desktop" | "screenshot",
  lastShot: LastScreenshotMeta | undefined,
): { x: number; y: number } {
  if (coordinateSpace === "desktop") {
    return { x: Math.round(x), y: Math.round(y) };
  }
  if (!lastShot || lastShot.width <= 0 || lastShot.height <= 0) {
    throw new Error(
      "coordinateSpace='screenshot' requires calling desktop_screenshot first in this session.",
    );
  }
  const scaledX =
    lastShot.sourceBounds.x + (x / lastShot.width) * lastShot.sourceBounds.width;
  const scaledY =
    lastShot.sourceBounds.y + (y / lastShot.height) * lastShot.sourceBounds.height;
  return { x: Math.round(scaledX), y: Math.round(scaledY) };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Wait aborted."));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Wait aborted."));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function createDesktopAgentTools(
  desktop: DesktopService,
  getSettings: () => Promise<ComputerControlSettingsValues>,
): AgentToolDefinition[] {
  const lastShots = new Map<string, LastScreenshotMeta>();

  const listDisplaysTool = defineAgentTool({
    name: "desktop_list_displays",
    title: "List desktop displays",
    description:
      "List connected monitors on this computer with physical pixel bounds, DPI scale factors, virtual desktop bounds, cursor position, and the currently focused window.",
    input: z.object({}),
    async execute(_input, { signal }) {
      const state = await desktop.getState(signal);
      if (!state.supported) {
        return {
          isError: true,
          text: state.error ?? "Desktop control is not supported on this host.",
        };
      }
      const lines = [
        `Virtual desktop: x=${state.virtualBounds.x}, y=${state.virtualBounds.y}, ${state.virtualBounds.width}x${state.virtualBounds.height}`,
        `Cursor: (${state.cursor.x}, ${state.cursor.y})`,
        `Active window: ${state.activeWindow ? `${state.activeWindow.title} (${state.activeWindow.processName}, hwnd=${state.activeWindow.hwnd})` : "none"}`,
        "Displays:",
        ...state.displays.map(
          (d) =>
            `  - id="${d.id}"${d.primary ? " [primary]" : ""}: ${d.bounds.width}x${d.bounds.height} at (${d.bounds.x}, ${d.bounds.y}), scale=${d.scaleFactor}x`,
        ),
      ];
      return {
        text: lines.join("\n"),
        structuredContent: state,
      };
    },
  });

  const screenshotTool = defineAgentTool({
    name: "desktop_screenshot",
    title: "Capture desktop screenshot",
    description:
      "Capture a screenshot of a monitor, all monitors, or a specific desktop region and save it to disk. Returns the saved file path and coordinate metadata so you can inspect the image with your file reader.",
    input: z.object({
      displayId: z
        .string()
        .default("primary")
        .describe('Display to capture: "primary", "all", or a display index like "0", "1".'),
      format: z.enum(["png", "jpeg"]).default("png").describe("Image format."),
      maxWidth: z
        .number()
        .int()
        .min(480)
        .max(3840)
        .optional()
        .describe("Optional maximum image width in pixels; preserves aspect ratio."),
      includeCursor: z
        .boolean()
        .default(true)
        .describe("Whether to draw the mouse cursor onto the screenshot."),
      region: rectSchema
        .optional()
        .describe("Optional virtual-desktop pixel rectangle { x, y, width, height } to capture."),
    }),
    async execute(input, { agent, signal }) {
      const settings = await getSettings();
      const captured = await desktop.captureToFile(
        {
          displayId: input.displayId,
          format: input.format,
          maxWidth: input.maxWidth ?? settings.agentScreenshotMaxWidth,
          includeCursor: input.includeCursor,
          region: input.region,
        },
        signal,
      );

      lastShots.set(agent.id, {
        width: captured.width,
        height: captured.height,
        sourceBounds: captured.sourceBounds,
      });

      const scaleX = Number((captured.sourceBounds.width / Math.max(1, captured.width)).toFixed(4));
      const scaleY = Number(
        (captured.sourceBounds.height / Math.max(1, captured.height)).toFixed(4),
      );

      return {
        text: [
          `Saved screenshot to: ${captured.path}`,
          `Image dimensions: ${captured.width}x${captured.height} (${captured.mimeType}, ${captured.byteLength} bytes)`,
          `Captured desktop bounds: x=${captured.sourceBounds.x}, y=${captured.sourceBounds.y}, ${captured.sourceBounds.width}x${captured.sourceBounds.height} (scaleX=${scaleX}, scaleY=${scaleY})`,
          `Cursor: (${captured.cursor.x}, ${captured.cursor.y})`,
          `Read "${captured.path}" to inspect the image. You can pass coordinates in screenshot pixels by setting coordinateSpace="screenshot" on desktop_mouse_action.`,
        ].join("\n"),
        structuredContent: {
          ...captured,
          scaleX,
          scaleY,
        },
      };
    },
  });

  const mouseActionTool = defineAgentTool({
    name: "desktop_mouse_action",
    title: "Perform desktop mouse action",
    description:
      "Move the mouse, click, double-click, press/release buttons, drag between two points, or scroll on the desktop.",
    input: z.object({
      action: z
        .enum(["move", "click", "double_click", "right_click", "down", "up", "drag", "scroll"])
        .describe("Mouse action to perform."),
      coordinateSpace: z
        .enum(["desktop", "screenshot"])
        .default("desktop")
        .describe(
          '"desktop" uses physical virtual-desktop pixel coordinates; "screenshot" uses pixel coordinates from your latest desktop_screenshot.',
        ),
      x: z.number().optional().describe("Target X coordinate."),
      y: z.number().optional().describe("Target Y coordinate."),
      toX: z.number().optional().describe("Destination X coordinate for drag."),
      toY: z.number().optional().describe("Destination Y coordinate for drag."),
      button: mouseButtonSchema.default("left").describe("Mouse button (left, right, middle)."),
      clicks: z.number().int().min(1).max(3).default(1).describe("Click count for action='click'."),
      deltaX: z
        .number()
        .default(0)
        .describe("Horizontal wheel notches for action='scroll' (positive = right)."),
      deltaY: z
        .number()
        .default(0)
        .describe("Vertical wheel notches for action='scroll' (positive = up, negative = down)."),
      durationMs: z
        .number()
        .int()
        .min(0)
        .max(5000)
        .default(180)
        .describe("Drag duration in milliseconds for action='drag'."),
    }),
    async execute(input, { agent, signal }) {
      const lastShot = lastShots.get(agent.id);

      if (input.action === "scroll") {
        let target: { x: number; y: number } | undefined;
        if (input.x !== undefined && input.y !== undefined) {
          target = mapPoint(input.x, input.y, input.coordinateSpace, lastShot);
        }
        const res = await desktop.mouse(
          {
            action: "scroll",
            ...(target ? { x: target.x, y: target.y } : {}),
            deltaX: input.deltaX,
            deltaY: input.deltaY,
          },
          signal,
        );
        return {
          text: `Scrolled (deltaX=${input.deltaX}, deltaY=${input.deltaY}). Cursor at (${res.cursor.x}, ${res.cursor.y}).`,
          structuredContent: res,
        };
      }

      if (input.x === undefined || input.y === undefined) {
        return {
          isError: true,
          text: `x and y are required for mouse action "${input.action}".`,
        };
      }

      const pt = mapPoint(input.x, input.y, input.coordinateSpace, lastShot);

      if (input.action === "drag") {
        if (input.toX === undefined || input.toY === undefined) {
          return {
            isError: true,
            text: 'toX and toY are required for action="drag".',
          };
        }
        const dst = mapPoint(input.toX, input.toY, input.coordinateSpace, lastShot);
        const res = await desktop.mouse(
          {
            action: "drag",
            fromX: pt.x,
            fromY: pt.y,
            toX: dst.x,
            toY: dst.y,
            button: input.button,
            steps: 14,
            durationMs: input.durationMs,
          },
          signal,
        );
        return {
          text: `Dragged ${input.button} button from (${pt.x}, ${pt.y}) to (${dst.x}, ${dst.y}).`,
          structuredContent: res,
        };
      }

      if (input.action === "move") {
        const res = await desktop.mouse({ action: "move", x: pt.x, y: pt.y }, signal);
        return {
          text: `Moved cursor to (${res.cursor.x}, ${res.cursor.y}).`,
          structuredContent: res,
        };
      }

      if (input.action === "down" || input.action === "up") {
        const res = await desktop.mouse(
          { action: input.action, x: pt.x, y: pt.y, button: input.button },
          signal,
        );
        return {
          text: `Mouse ${input.button} ${input.action} at (${pt.x}, ${pt.y}).`,
          structuredContent: res,
        };
      }

      const button = input.action === "right_click" ? "right" : input.button;
      const count = input.action === "double_click" ? 2 : input.clicks;
      const res = await desktop.mouse(
        { action: "click", x: pt.x, y: pt.y, button, count },
        signal,
      );
      return {
        text: `Clicked ${button} x${count} at (${pt.x}, ${pt.y}).`,
        structuredContent: res,
      };
    },
  });

  const keyboardTypeTool = defineAgentTool({
    name: "desktop_keyboard_type",
    title: "Type text on desktop",
    description:
      "Type Unicode text into the currently focused desktop window. Newlines send Enter and tabs send Tab.",
    input: z.object({
      text: z.string().min(1).describe("Text to type."),
      delayMs: z
        .number()
        .int()
        .min(0)
        .max(200)
        .default(0)
        .describe("Optional delay in ms between characters."),
    }),
    async execute(input, { signal }) {
      const res = await desktop.keyboardType(input, signal);
      return {
        text: `Typed ${res.length} character(s).`,
        structuredContent: res,
      };
    },
  });

  const keyboardPressTool = defineAgentTool({
    name: "desktop_keyboard_press",
    title: "Press key or hotkey",
    description:
      'Press a single key or key combination (for example ["enter"], ["ctrl", "c"], ["alt", "tab"], ["win", "r"], ["ctrl", "shift", "escape"]).',
    input: z.object({
      keys: z
        .array(z.string().min(1))
        .min(1)
        .max(6)
        .describe("Keys to press together in order (modifiers first)."),
      action: z
        .enum(["tap", "down", "up"])
        .default("tap")
        .describe('"tap" presses and releases; "down"/"up" holds or releases keys.'),
    }),
    async execute(input, { signal }) {
      const res = await desktop.keyboardPress(input, signal);
      return {
        text: `Key ${input.action}: ${input.keys.join("+")}.`,
        structuredContent: res,
      };
    },
  });

  const listWindowsTool = defineAgentTool({
    name: "desktop_list_windows",
    title: "List open windows",
    description:
      "List visible desktop windows with their handle (hwnd), title, process name, PID, bounds, and minimized/maximized/focused state.",
    input: z.object({
      includeMinimized: z.boolean().default(true).describe("Include minimized windows."),
    }),
    async execute(input, { signal }) {
      const res = await desktop.listWindows(input, signal);
      const lines =
        res.windows.length === 0
          ? ["No visible windows found."]
          : res.windows.map(
              (w) =>
                `- [${w.hwnd}] "${w.title}" (${w.processName}, pid=${w.pid}) ${w.bounds.width}x${w.bounds.height}@(${w.bounds.x},${w.bounds.y})${w.isFocused ? " [focused]" : ""}${w.isMinimized ? " [minimized]" : ""}${w.isMaximized ? " [maximized]" : ""}`,
            );
      return {
        text: lines.join("\n"),
        structuredContent: res,
      };
    },
  });

  const windowActionTool = defineAgentTool({
    name: "desktop_window_action",
    title: "Manage a desktop window",
    description:
      "Focus, minimize, maximize, restore, move/resize, or close a desktop window by hwnd or case-insensitive title substring.",
    input: z.object({
      action: z
        .enum(["focus", "minimize", "maximize", "restore", "close", "move"])
        .describe("Window operation to perform."),
      hwnd: z.string().optional().describe("Exact window handle from desktop_list_windows."),
      titleContains: z
        .string()
        .optional()
        .describe("Case-insensitive window title substring to match if hwnd is omitted."),
      x: z.number().optional().describe("Target X position for action='move'."),
      y: z.number().optional().describe("Target Y position for action='move'."),
      width: z.number().optional().describe("Target width for action='move'."),
      height: z.number().optional().describe("Target height for action='move'."),
    }),
    async execute(input, { signal }) {
      const settings = await getSettings();
      const res = await desktop.windowAction(input, settings, signal);
      return {
        text: `Window "${res.window.title}" (${res.window.hwnd}): ${input.action} succeeded.`,
        structuredContent: res,
      };
    },
  });

  const clipboardTool = defineAgentTool({
    name: "desktop_clipboard",
    title: "Read or write desktop clipboard",
    description: "Read plain text from or write plain text to the Windows clipboard.",
    input: z.object({
      action: z.enum(["get", "set"]).describe('"get" reads clipboard text; "set" writes text.'),
      text: z.string().optional().describe('Text to write when action="set".'),
    }),
    async execute(input, { signal }) {
      if (input.action === "get") {
        const res = await desktop.getClipboard(signal);
        return {
          text: res.text.length > 0 ? res.text : "(clipboard is empty)",
          structuredContent: res,
        };
      }
      const res = await desktop.setClipboard({ text: input.text ?? "" }, signal);
      return {
        text: `Updated clipboard (${(input.text ?? "").length} characters).`,
        structuredContent: res,
      };
    },
  });

  const waitTool = defineAgentTool({
    name: "desktop_wait",
    title: "Wait for desktop UI",
    description: "Wait for a short duration (100ms to 30000ms) for desktop animations or apps to settle.",
    input: z.object({
      ms: z.number().int().min(100).max(30_000).default(1000).describe("Milliseconds to wait."),
    }),
    async execute(input, { signal }) {
      await sleep(input.ms, signal);
      return {
        text: `Waited ${input.ms}ms.`,
        structuredContent: { waitedMs: input.ms },
      };
    },
  });

  const rawTools = [
    listDisplaysTool,
    screenshotTool,
    mouseActionTool,
    keyboardTypeTool,
    keyboardPressTool,
    listWindowsTool,
    windowActionTool,
    clipboardTool,
    waitTool,
  ];

  return rawTools.map((tool) => ({
    ...tool,
    async execute(input, context) {
      const settings = await getSettings();
      await desktop.beginAgentControl(context.agent.id, context.agent.title, settings);
      return await tool.execute(input, context);
    },
  }));
}
