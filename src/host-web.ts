import type { SourceTarget, TintHost } from "./host";

interface OpenFilePickerOptions {
  multiple?: boolean;
  types?: PickerType[];
}

interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: PickerType[];
}

interface PickerType {
  description?: string;
  accept: Record<string, string[]>;
}

interface WritableStreamLike {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

interface FileHandleLike {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<WritableStreamLike>;
}

interface PickerWindow {
  showOpenFilePicker?: (
    options?: OpenFilePickerOptions,
  ) => Promise<FileHandleLike[]>;

  showSaveFilePicker?: (
    options?: SaveFilePickerOptions,
  ) => Promise<FileHandleLike>;
}

const CERUNE_TYPES: PickerType[] = [
  {
    description: "Cerune",
    accept: { "text/plain": [".ceru"] },
  },
];

function isAbort(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    error.name === "AbortError"
  );
}

function pickWithInput(): Promise<File | null> {
  return new Promise((resolve) => {
    const input =
      document.createElement("input");

    input.type = "file";
    input.accept = ".ceru";
    input.style.display = "none";

    input.addEventListener("change", () => {
      const file = input.files?.[0] ?? null;

      input.remove();

      resolve(file);
    });

    input.addEventListener("cancel", () => {
      input.remove();
      resolve(null);
    });

    document.body.appendChild(input);

    input.click();
  });
}

async function download(name: string, text: string) {
  const blob = new Blob([text], {
    type: "text/plain",
  });

  const url = URL.createObjectURL(blob);

  const anchor =
    document.createElement("a");

  anchor.href = url;
  anchor.download = name;
  anchor.click();

  URL.revokeObjectURL(url);
}

// Each picker result owns its writer. Two directories may contain the same name.
function target(handle: FileHandleLike): SourceTarget {
  return {
    path: handle.name,
    async write(text) {
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
    },
  };
}

export function createWebHost(): TintHost {
  return {
    async openSource() {
      const picker = window as unknown as PickerWindow;
      if (!picker.showOpenFilePicker) {
        const file = await pickWithInput();
        return file ? { path: file.name, text: await file.text(), write: (text) => download(file.name, text) } : null;
      }
      try {
        const [handle] = await picker.showOpenFilePicker({ multiple: false, types: CERUNE_TYPES });
        if (!handle) return null;
        return { ...target(handle), text: await (await handle.getFile()).text() };
      } catch (error) {
        if (isAbort(error)) return null;
        throw error;
      }
    },

    async saveSource(defaultPath) {
      const picker = window as unknown as PickerWindow;
      const suggestedName = defaultPath?.split(/[\\/]/).pop() || "Untitled.ceru";
      if (!picker.showSaveFilePicker) {
        return { path: suggestedName, write: (text) => download(suggestedName, text) };
      }
      try {
        return target(await picker.showSaveFilePicker({ suggestedName, types: CERUNE_TYPES }));
      } catch (error) {
        if (isAbort(error)) return null;
        throw error;
      }
    },

    async setTitle(title) {
      document.title = title;
    },
  };
}
