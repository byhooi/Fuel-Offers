import { readFile, writeFile } from "node:fs/promises";

export const PRICE_MIN = 5;
export const PRICE_MAX = 12;

export async function readPrevious(fileUrl, fallback) {
  try {
    const raw = await readFile(fileUrl, "utf8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export async function writePrice(fileUrl, data) {
  await writeFile(fileUrl, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export async function fetchText(url) {
  const response = await fetch(url, {
    headers: {
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8"
    },
    signal: AbortSignal.timeout(15_000)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const buffer = await response.arrayBuffer();
  const contentType = response.headers.get("content-type") || "";
  const charset = contentType.match(/charset=([^;\s]+)/i)?.[1];
  return decodeBuffer(buffer, charset);
}

export function decodeBuffer(buffer, charset) {
  const candidates = [charset, "utf-8", "gb18030"].filter(Boolean);
  for (const encoding of candidates) {
    try {
      const text = new TextDecoder(encoding).decode(buffer);
      if (!text.includes("\uFFFD")) return text;
    } catch {
      // 继续尝试下一个编码。
    }
  }
  return new TextDecoder("utf-8").decode(buffer);
}

export function stripTags(value) {
  return value
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

export function decodeEntities(value) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const point = Number(code);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : _;
    })
    .replace(/&#x([a-f0-9]+);/gi, (_, code) => {
      const point = Number.parseInt(code, 16);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : _;
    });
}

export function normalize(value) {
  return decodeEntities(value)
    .replace(/\s+/g, " ")
    .trim();
}

export function extractRows(html) {
  return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((rowMatch) => {
      return [...rowMatch[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
        .map((cellMatch) => normalize(stripTags(cellMatch[1])))
        .filter(Boolean);
    })
    .filter((cells) => cells.length);
}

export function toValidPrice(value, min = PRICE_MIN, max = PRICE_MAX) {
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) return null;
  if (number < min || number > max) return null;
  return Number(number.toFixed(2));
}

export function extractPrice(value, min = PRICE_MIN, max = PRICE_MAX) {
  const prices = [...value.matchAll(/\d+(?:\.\d+)?/g)]
    .map((match) => toValidPrice(match[0], min, max))
    .filter(Boolean);
  return prices[0] || null;
}

export function windowAroundAll(text, pattern, before = 220, after = 420) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const globalPattern = new RegExp(pattern.source, flags);
  const windows = [];
  for (const match of text.matchAll(globalPattern)) {
    if (match.index === undefined) continue;
    const start = Math.max(0, match.index - before);
    const end = Math.min(text.length, match.index + after);
    windows.push(text.slice(start, end));
  }
  return windows;
}
