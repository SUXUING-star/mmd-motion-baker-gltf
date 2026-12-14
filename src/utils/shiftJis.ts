// src/utils/shiftJis.ts

let unicodeToSjisCache: Map<string, number[]> | null = null;
let sjisDecoderCache: TextDecoder | null = null;

function getSjisDecoder(): TextDecoder {
  if (!sjisDecoderCache) {
    sjisDecoderCache = new TextDecoder('shift-jis', { fatal: false });
  }
  return sjisDecoderCache;
}

/**
 * 懒构建完整的 Unicode -> Shift-JIS (CP932 / JIS X 0208) 编码映射表
 * 利用浏览器原生 TextDecoder('shift-jis') 零依赖、毫秒级构建
 */
function getUnicodeToSjisMap(): Map<string, number[]> {
  if (unicodeToSjisCache) return unicodeToSjisCache;

  const map = new Map<string, number[]>();
  const decoder = getSjisDecoder();

  // 1. 单字节 ASCII (0x00..0x7F) 与半角片假名 (0xA1..0xDF)
  for (let b = 0x00; b <= 0x7f; b++) {
    map.set(String.fromCharCode(b), [b]);
  }
  const halfKanaBytes = new Uint8Array(0xdf - 0xa1 + 1);
  for (let i = 0; i < halfKanaBytes.length; i++) {
    halfKanaBytes[i] = 0xa1 + i;
  }
  const halfKanaStr = decoder.decode(halfKanaBytes);
  for (let i = 0; i < halfKanaStr.length && i < halfKanaBytes.length; i++) {
    const ch = halfKanaStr[i];
    if (ch !== '\uFFFD' && !map.has(ch)) {
      map.set(ch, [halfKanaBytes[i]]);
    }
  }

  // 2. 双字节 Shift-JIS (lead: 0x81..0x9F, 0xE0..0xFC; trail: 0x40..0x7E, 0x80..0xFC)
  const leads: number[] = [];
  for (let l = 0x81; l <= 0x9f; l++) leads.push(l);
  for (let l = 0xe0; l <= 0xfc; l++) leads.push(l);

  const trails: number[] = [];
  for (let t = 0x40; t <= 0x7e; t++) trails.push(t);
  for (let t = 0x80; t <= 0xfc; t++) trails.push(t);

  const pairCount = leads.length * trails.length;
  // 用 0x0A 分隔每个双字节，防止非法序列吞并下一个字符导致偏移错位
  const buf = new Uint8Array(pairCount * 3);
  let off = 0;
  for (let li = 0; li < leads.length; li++) {
    const lead = leads[li];
    for (let ti = 0; ti < trails.length; ti++) {
      buf[off++] = lead;
      buf[off++] = trails[ti];
      buf[off++] = 0x0a;
    }
  }

  const decoded = decoder.decode(buf).split('\n');
  let idx = 0;
  for (let li = 0; li < leads.length; li++) {
    const lead = leads[li];
    for (let ti = 0; ti < trails.length; ti++) {
      const ch = decoded[idx++];
      if (ch && ch.length === 1 && ch !== '\uFFFD' && !map.has(ch)) {
        map.set(ch, [lead, trails[ti]]);
      }
    }
  }

  // 常见全角/符号兼容补丁
  if (!map.has('〜') && map.has('～')) {
    map.set('〜', map.get('～')!);
  }
  if (!map.has('−') && map.has('－')) {
    map.set('−', map.get('－')!);
  }

  unicodeToSjisCache = map;
  return map;
}

/**
 * 将字符串编码为 Shift-JIS 字节数组
 */
export function encodeShiftJis(str: string): Uint8Array {
  const map = getUnicodeToSjisMap();
  const out: number[] = [];
  for (const ch of str) {
    const bytes = map.get(ch);
    if (bytes) {
      for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
    } else {
      // 尝试将无法直接映射的字符降级为 ASCII 近似值或 '_'
      const code = ch.charCodeAt(0);
      if (code >= 0xff01 && code <= 0xff5e) {
        out.push(code - 0xfee0);
      } else {
        out.push(0x5f); // '_'
      }
    }
  }
  return new Uint8Array(out);
}

/**
 * 将字符串编码为固定长度的 Shift-JIS 字节块（以 0x00 填充，绝不截断双字节字符）
 */
export function encodeShiftJisFixed(str: string, byteLen: number): Uint8Array {
  const map = getUnicodeToSjisMap();
  const out = new Uint8Array(byteLen);
  let pos = 0;
  for (const ch of str) {
    let bytes = map.get(ch);
    if (!bytes) {
      const code = ch.charCodeAt(0);
      bytes = code >= 0xff01 && code <= 0xff5e ? [code - 0xfee0] : [0x5f];
    }
    if (pos + bytes.length > byteLen) break;
    for (let i = 0; i < bytes.length; i++) {
      out[pos++] = bytes[i];
    }
  }
  return out;
}

/**
 * 从固定字节块解码 Shift-JIS 字符串（遇到首个 0x00 截断）
 */
export function decodeShiftJisFixed(bytes: Uint8Array): string {
  let end = bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) {
      end = i;
      break;
    }
  }
  if (end === 0) return '';
  return getSjisDecoder().decode(bytes.subarray(0, end)).trim();
}

/**
 * 判断一段 VMD 名称字节是否为干净合法的 Shift-JIS（检测乱码/控制字符）
 */
export function isValidShiftJisName(bytes: Uint8Array): boolean {
  let end = bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) {
      end = i;
      break;
    }
  }
  if (end === 0) return false;
  const decoded = getSjisDecoder().decode(bytes.subarray(0, end));
  if (!decoded.trim()) return false;
  if (decoded.includes('\uFFFD')) return false;
  // 检测不可见控制字符
  for (let i = 0; i < decoded.length; i++) {
    const c = decoded.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return false;
  }
  return true;
}
