// 存档码编解码核心（纯函数、无依赖、浏览器与 node 自检脚本共用同一份实现）。
//
// 定版（2026-12-05 站长批准，见 goals 文档 2026-12-05-save-code-decision.md）：
//   key 本身即存档、无服务器。格式 = 版本前缀 `MS1-` + 分段编码 + 尾部校验。
//   - bundle：{ v: 1, d: [[localStorage 键, 原始字符串值], ...] }，条目按键盘序
//     排列后 canonical JSON 序列化——同一状态永远生成同一串码（不掺随机/时间）。
//   - 压缩：自研确定性 LZ（贪心最长匹配，字典只记最近位置），编解码同在本文件，
//     不依赖任何平台的压缩实现，保证跨浏览器结果一致。
//   - 校验：CRC-16/CCITT-FALSE 覆盖压缩后字节流，附在流尾一同 base32 编码；
//     CRC-16 能检出全部 ≤16 bit 的突发错误，改一个字符必然被拦下。
//   - 编码：RFC 4648 base32（大写、无填充），每 4 字符一组以 `-` 分隔方便抄读。
//
// decodeSaveCode 的失败一律给结构化 reason，绝不静默产出半个存档：
//   not_found（文本里没有码）/ bad_version（MS 前缀但版本不是 1）/
//   bad_format（字符集或长度不对）/ bad_checksum（校验不过，多半抄漏改错）/
//   bad_payload（校验过了但内容解不开，不是合法存档）。

export const SAVE_CODE_PREFIX = "MS1";
export const SAVE_CODE_VERSION = 1;

const B32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const B32_LOOKUP = new Map([...B32_ALPHABET].map((c, i) => [c, i]));

// ---------------------------------------------------------------- CRC-16

export function crc16(bytes) {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

// ---------------------------------------------------------------- LZ

const LZ_MIN_MATCH = 4;
const LZ_MAX_MATCH = 130; // token 128 + (len - 3)，len 上限 130 → token ≤ 255
const LZ_MAX_DIST = 65535;
const LZ_MAX_OUTPUT = 1_000_000; // 解压上限，防损坏输入炸开

function lzCompress(input) {
  const out = [];
  const table = new Map(); // 3 字节序列 → 最近 4 个出现位置（新→旧）
  const key3 = (p) => (input[p] << 16) | (input[p + 1] << 8) | input[p + 2];
  const register = (p) => {
    if (p + 2 >= input.length) return;
    const k = key3(p);
    const list = table.get(k);
    if (list) {
      list.unshift(p);
      if (list.length > 4) list.pop();
    } else {
      table.set(k, [p]);
    }
  };
  let litStart = 0;
  const flushLiterals = (end) => {
    let p = litStart;
    while (p < end) {
      const n = Math.min(128, end - p);
      out.push(n - 1);
      for (let k = 0; k < n; k++) out.push(input[p + k]);
      p += n;
    }
  };
  let i = 0;
  while (i < input.length) {
    let bestLen = 0;
    let bestDist = 0;
    if (i + 2 < input.length) {
      const candidates = table.get(key3(i));
      if (candidates) {
        const maxLenCap = Math.min(LZ_MAX_MATCH, input.length - i);
        for (const prev of candidates) {
          const dist = i - prev;
          if (dist < 1 || dist > LZ_MAX_DIST) continue;
          let len = 0;
          while (len < maxLenCap && input[prev + len] === input[i + len]) len++;
          if (len >= LZ_MIN_MATCH && (len > bestLen || (len === bestLen && dist < bestDist))) {
            bestLen = len;
            bestDist = dist;
            if (len >= maxLenCap) break;
          }
        }
      }
    }
    if (bestLen >= LZ_MIN_MATCH) {
      flushLiterals(i);
      out.push(128 + (bestLen - 3), (bestDist >> 8) & 0xff, bestDist & 0xff);
      for (let p = i; p < i + bestLen; p++) register(p);
      i += bestLen;
      litStart = i;
    } else {
      register(i);
      i++;
    }
  }
  flushLiterals(input.length);
  return Uint8Array.from(out);
}

function lzDecompress(data) {
  const out = [];
  let i = 0;
  while (i < data.length) {
    const token = data[i++];
    if (token < 128) {
      const n = token + 1;
      if (i + n > data.length) throw new Error("literal overrun");
      for (let k = 0; k < n; k++) out.push(data[i++]);
    } else {
      const len = token - 128 + 3;
      if (i + 2 > data.length) throw new Error("match overrun");
      const dist = (data[i] << 8) | data[i + 1];
      i += 2;
      if (dist < 1 || dist > out.length) throw new Error("bad distance");
      let p = out.length - dist;
      for (let k = 0; k < len; k++) out.push(out[p++]);
    }
    if (out.length > LZ_MAX_OUTPUT) throw new Error("output too large");
  }
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------- base32

function base32Encode(bytes) {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < bytes.length; i++) {
    buffer = (buffer << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += B32_ALPHABET[(buffer >> bits) & 0x1f];
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += B32_ALPHABET[(buffer << (5 - bits)) & 0x1f];
  return out;
}

function base32Decode(str) {
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of str) {
    const v = B32_LOOKUP.get(ch);
    if (v === undefined) return null;
    buffer = (buffer << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
    buffer &= (1 << bits) - 1;
  }
  return Uint8Array.from(bytes);
}

// ---------------------------------------------------------------- bundle

/** bundle 校验：{ v: 1, d: [[key, rawValue], ...] }，键与值都必须是字符串。 */
export function isValidBundle(bundle) {
  if (!bundle || typeof bundle !== "object") return false;
  if (bundle.v !== SAVE_CODE_VERSION || !Array.isArray(bundle.d)) return false;
  return bundle.d.every(
    (e) => Array.isArray(e) && e.length === 2 && typeof e[0] === "string" && typeof e[1] === "string",
  );
}

/** canonical 序列化：条目按键盘序（collect 时已排好，这里再排一次兜底），
 *  JSON.stringify 对同一对象形状输出确定——同状态同码的地基。 */
export function canonicalBundleString(bundle) {
  const entries = [...bundle.d].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify({ v: SAVE_CODE_VERSION, d: entries });
}

/** bundle → 存档码字符串（MS1-XXXX-XXXX-…）。 */
export function encodeBundle(bundle) {
  const json = canonicalBundleString(bundle);
  const raw = new TextEncoder().encode(json);
  const compressed = lzCompress(raw);
  const crc = crc16(compressed);
  const framed = new Uint8Array(compressed.length + 2);
  framed.set(compressed, 0);
  framed[compressed.length] = (crc >> 8) & 0xff;
  framed[compressed.length + 1] = crc & 0xff;
  const b32 = base32Encode(framed);
  const grouped = b32.replace(/(.{4})(?=.)/g, "$1-");
  return `${SAVE_CODE_PREFIX}-${grouped}`;
}

/** 从自由文本里找出存档码候选（访客可能把码嵌在句子里贴过来）。
 *  返回归一化候选（去空白、大写）或 null。 */
export function extractSaveCode(text) {
  if (typeof text !== "string") return null;
  const m = text.match(/MS(\d+)-([A-Z2-7][A-Z2-7\s-]{6,}[A-Z2-7])/i);
  if (!m) return null;
  return `MS${m[1]}-${m[2].replace(/[\s-]/g, "").toUpperCase()}`;
}

/** 解码并校验一串存档码（可嵌在自由文本里）。失败返回结构化 reason。 */
export function decodeSaveCode(text) {
  const candidate = extractSaveCode(text);
  if (!candidate) {
    // 有 MS<数字>- 形状但内容对不上编码字符集 → 是码但已损坏；完全没形状 → 没找到
    if (typeof text === "string" && /MS\d+-/i.test(text)) {
      const vm = text.match(/MS(\d+)-/i);
      if (vm && vm[1] !== String(SAVE_CODE_VERSION)) {
        return { ok: false, reason: "bad_version", version: Number(vm[1]) };
      }
      return { ok: false, reason: "bad_format" };
    }
    return { ok: false, reason: "not_found" };
  }
  const vm = candidate.match(/^MS(\d+)-/);
  if (!vm || vm[1] !== String(SAVE_CODE_VERSION)) {
    return { ok: false, reason: "bad_version", version: vm ? Number(vm[1]) : null };
  }
  const body = candidate.slice(vm[0].length);
  if (body.length < 8 || /[^A-Z2-7]/.test(body)) return { ok: false, reason: "bad_format" };
  const framed = base32Decode(body);
  if (!framed || framed.length < 3) return { ok: false, reason: "bad_format" };
  const compressed = framed.subarray(0, framed.length - 2);
  const storedCrc = (framed[framed.length - 2] << 8) | framed[framed.length - 1];
  if (crc16(compressed) !== storedCrc) return { ok: false, reason: "bad_checksum" };
  try {
    const raw = lzDecompress(compressed);
    const json = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    const bundle = JSON.parse(json);
    if (!isValidBundle(bundle)) return { ok: false, reason: "bad_payload" };
    return { ok: true, bundle };
  } catch {
    return { ok: false, reason: "bad_payload" };
  }
}
