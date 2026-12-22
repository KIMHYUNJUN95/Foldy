import type { PluginListenerHandle } from "@capacitor/core";
import { hasNativePlugin } from "@/lib/native-app";

type Edit = { id: string; text: string };
type Result = Edit & { send: boolean };
type Options = Edit & {
  label: string;
  placeholder: string;
  sendLabel: string;
  doneLabel: string;
  canSend: boolean;
  maxLength: number;
};
type NativeReply = {
  edit(options: Options): Promise<Result>;
  dismiss(options: { id: string }): Promise<void>;
  addListener(name: "change", listener: (value: Edit) => void): Promise<PluginListenerHandle>;
};

let plugin: NativeReply | undefined;

export function supportsNativeReply() {
  return hasNativePlugin("NativeReply") && window.top === window &&
    /^\/mobile\/messages\/(?!candidates\/?$)[^/]+\/?$/.test(location.pathname) &&
    window.innerWidth < 600;
}

// Only an explicit result from the active editor can request the normal web submit.
// Never pass account identifiers, attachments or channel credentials to the plugin.
export async function editNativeReply(
  options: Options,
  signal: AbortSignal,
  change: (text: string) => void,
): Promise<Result | null> {
  if (signal.aborted) return null;
  if (!supportsNativeReply()) throw Error("Native editor unavailable");
  const { registerPlugin } = await import("@capacitor/core");
  if (signal.aborted) return null;
  const bridge = plugin ??= registerPlugin<NativeReply>("NativeReply");
  const id = options.id;
  let active = true;
  const valid = (value: Edit) => active && !signal.aborted && value?.id === id && typeof value.text === "string";
  const listener = await bridge.addListener("change", value => {
    if (valid(value)) change(value.text);
  });
  const dismiss = () => { void bridge.dismiss({ id }).catch(() => {}); };
  try {
    if (signal.aborted) return null;
    signal.addEventListener("abort", dismiss, { once: true });
    const result = await bridge.edit(options);
    if (signal.aborted) return null;
    if (!valid(result) || typeof result.send !== "boolean") throw Error("Invalid editor result");
    return result;
  } finally {
    active = false;
    signal.removeEventListener("abort", dismiss);
    void listener.remove().catch(() => {});
  }
}

export function observeNativeReply(refresh: () => void) {
  const width = window.matchMedia("(max-width: 599px)");
  width.addEventListener("change", refresh);
  window.addEventListener("pageshow", refresh);
  window.addEventListener("foldy:native-reply-ready", refresh);
  return () => {
    width.removeEventListener("change", refresh);
    window.removeEventListener("pageshow", refresh);
    window.removeEventListener("foldy:native-reply-ready", refresh);
  };
}
