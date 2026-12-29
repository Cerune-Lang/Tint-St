import { groupForOutput } from "./capabilities";
import type { Settings } from "./settings";
import type { OutputKind } from "./types";

type OutputValues = Partial<Record<OutputKind, string>>;
type Notice = { state: "working" | "error"; status: string; detail?: string };

export function escapeOutput(text: string): string {
  // JSON leaves some line breaks and bidirectional controls unescaped.
  return JSON.stringify(text).replace(/[\u007f-\u009f\u2028\u2029\p{Bidi_Control}]/gu,
    (control) => "\\u" + control.charCodeAt(0).toString(16).padStart(4, "0"));
}

export function outputBytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

// One Emit request produces all pipeline and backend tabs together.
function owner(kind: OutputKind) {
  const group = groupForOutput(kind);
  return group === "pipeline" || group === "backends" ? "emit" : kind;
}

export class Outputs {
  private values: OutputValues = {};
  private requests = new Map<OutputKind, symbol>();
  readonly notices = new Map<OutputKind, Notice>();

  read(kind: OutputKind) {
    return this.values[kind];
  }

  snapshot(): Record<string, string> {
    return { ...this.values };
  }

  private clear(matches: (kind: OutputKind) => boolean) {
    for (const kind of Object.keys(this.values) as OutputKind[]) {
      if (matches(kind)) delete this.values[kind];
    }
    for (const kind of this.notices.keys()) {
      if (matches(kind)) this.notices.delete(kind);
    }
    for (const key of this.requests.keys()) {
      if (matches(key)) this.requests.delete(key);
    }
  }

  reset() {
    this.clear(() => true);
  }

  settingsChanged(before: Settings, after: Settings) {
    const heap = before.arrayHeapLimit !== after.arrayHeapLimit ||
      before.stringHeapLimit !== after.stringHeapLimit;
    const flags = before.origins !== after.origins || before.nativeSsa !== after.nativeSsa;
    const target = before.target !== after.target;
    if (!heap && !flags && !target) return false;
    this.clear((kind) => {
      switch (groupForOutput(kind)) {
        case "modules": return false;
        case "execution": return heap;
        case "compare": return heap || flags;
        default: return true;
      }
    });
    return true;
  }

  begin(kind: OutputKind) {
    const key = owner(kind);
    this.clear((other) => owner(other) === key);
    const token = Symbol();
    this.requests.set(kind, token);
    const current = () => this.requests.get(kind) === token;
    return {
      current,
      accept: (values: OutputValues) => {
        if (!current()) return false;
        Object.assign(this.values, values);
        this.notices.delete(kind);
        return true;
      },
    };
  }
}
