export interface SourceTarget {
  path: string;
  write(text: string): Promise<void>;
}

/**
 * ホスト環境（OS のファイル入出力やウィンドウ操作）の抽象です。
 * Tauri 版はネイティブダイアログとファイルシステム、Web 版は
 * File System Access API やダウンロードなどで実装します。
 */
export interface TintHost {
  openSource(): Promise<(SourceTarget & { text: string }) | null>;

  saveSource(defaultPath: string | null): Promise<SourceTarget | null>;

  setTitle(title: string): Promise<void>;
}
