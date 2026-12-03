import { Linking, Platform } from "react-native";

// This plugin typechecks without the DOM library. Declare only what this module uses.
declare const window: {
  open(url: string, target: string, features: string): unknown;
};
declare const atob: (encoded: string) => string;
declare const Blob: new (parts: Uint8Array[], options?: { type?: string }) => unknown;
declare const URL: {
  createObjectURL(blob: unknown): string;
  revokeObjectURL(url: string): void;
};
declare const document: {
  visibilityState?: string;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

export async function openExternal(url: string): Promise<void> {
  if (Platform.OS === "web") {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await Linking.openURL(url);
}

export interface FrameObjectUrl {
  uri: string;
  revoke: () => void;
}

/**
 * On web/Electron, turn base64 JPEG/PNG bytes into a revocable Blob Object URL so
 * Chromium does not retain hundreds of unique `data:` URLs and decoded GPU textures
 * in its memory/image cache. Falls back to a data URI on native platforms.
 */
export function createFrameObjectUrl(base64: string, mimeType: string): FrameObjectUrl {
  if (Platform.OS === "web") {
    try {
      const binary = atob(base64);
      const len = binary.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: mimeType });
      const url = URL.createObjectURL(blob);
      let revoked = false;
      return {
        uri: url,
        revoke: () => {
          if (revoked) return;
          revoked = true;
          try {
            URL.revokeObjectURL(url);
          } catch {
            // Ignore revoke failures during teardown.
          }
        },
      };
    } catch {
      // Fall back to data URI if Blob/URL APIs are unavailable.
    }
  }

  return {
    uri: `data:${mimeType};base64,${base64}`,
    revoke: () => {},
  };
}

/**
 * Subscribe to web/Electron page visibility changes so live desktop streaming pauses
 * automatically while the window or tab is hidden. Always reports visible on native.
 */
export function subscribeDocumentVisibility(
  onChange: (visible: boolean) => void,
): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") {
    return () => {};
  }

  const emit = () => {
    onChange(document.visibilityState !== "hidden");
  };

  emit();
  document.addEventListener("visibilitychange", emit);
  return () => {
    document.removeEventListener("visibilitychange", emit);
  };
}
