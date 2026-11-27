export interface Hotkey {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  key: string;
  label: string;
}

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Parses strings like "Ctrl+Shift+L". On macOS, Ctrl in the config also accepts Cmd. */
export function parseHotkey(spec: string): Hotkey {
  const parts = spec.split("+").map((p) => p.trim().toLowerCase());
  const key = parts[parts.length - 1] ?? "l";
  const has = (...names: string[]) => parts.some((p) => names.includes(p));
  return {
    ctrl: has("ctrl", "control"),
    shift: has("shift"),
    alt: has("alt", "option"),
    meta: has("cmd", "meta", "command"),
    key,
    label: spec
      .split("+")
      .map((p) => p.trim())
      .join("+"),
  };
}

export function matchesHotkey(e: KeyboardEvent, hk: Hotkey): boolean {
  if (e.key.toLowerCase() !== hk.key && e.code.toLowerCase() !== `key${hk.key}`) return false;
  if (e.shiftKey !== hk.shift || e.altKey !== hk.alt) return false;
  const mac = isMac();
  if (hk.ctrl && mac) return (e.ctrlKey || e.metaKey) && !(e.ctrlKey && e.metaKey);
  return e.ctrlKey === hk.ctrl && e.metaKey === hk.meta;
}

/** Human label for the current platform, for example "Ctrl+Shift+L" or "Cmd+Shift+L". */
export function hotkeyLabel(hk: Hotkey): string {
  if (isMac() && hk.ctrl) return hk.label.replace(/ctrl/i, "Cmd");
  return hk.label;
}
