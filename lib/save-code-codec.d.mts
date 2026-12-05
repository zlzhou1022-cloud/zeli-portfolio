// lib/save-code-codec.mjs 的类型声明（实现是纯 JS，站点与 node 自检脚本共用）。
export declare const SAVE_CODE_PREFIX: string;
export declare const SAVE_CODE_VERSION: number;

export interface SaveBundle {
  v: number;
  d: [string, string][];
}

export type SaveDecodeFailureReason =
  | "not_found"
  | "bad_version"
  | "bad_format"
  | "bad_checksum"
  | "bad_payload";

export type SaveDecodeResult =
  | { ok: true; bundle: SaveBundle }
  | { ok: false; reason: SaveDecodeFailureReason; version?: number | null };

export declare function crc16(bytes: Uint8Array): number;
export declare function isValidBundle(bundle: unknown): bundle is SaveBundle;
export declare function canonicalBundleString(bundle: SaveBundle): string;
export declare function encodeBundle(bundle: SaveBundle): string;
export declare function extractSaveCode(text: unknown): string | null;
export declare function decodeSaveCode(text: unknown): SaveDecodeResult;
