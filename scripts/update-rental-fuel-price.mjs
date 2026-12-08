import { pathToFileURL } from "node:url";
import {
  extractPrice,
  extractRows,
  fetchText,
  normalize,
  readPrevious,
  stripTags,
  toValidPrice,
  windowAroundAll,
  writePrice
} from "./lib/fuel-fetcher.mjs";

const OUTPUT_FILE = new URL("../rental-fuel-price.json", import.meta.url);

const defaultSources = [
  {
    name: "小熊油耗岳阳市油价页",
    url: "https://www.xiaoxiongyouhao.com/fprice/cityprice.php?city=%E5%B2%B3%E9%98%B3%E5%B8%82"
  },
  {
    name: "全国油价网湖南页",
    url: "https://www.qiyoujiage.com/hunan.shtml"
  },
  {
    name: "15天气岳阳油价页",
    url: "https://youjia.15tianqi.com/yueyang/"
  },
  {
    name: "查价格岳阳油价页",
    url: "https://www.chajiage.com/youjia/yueyang.html"
  }
];

const envSource = process.env.RENTAL_FUEL_PRICE_SOURCE_URL
  ? [{ name: process.env.RENTAL_FUEL_PRICE_SOURCE_NAME || "自定义岳阳油价来源", url: process.env.RENTAL_FUEL_PRICE_SOURCE_URL }]
  : [];

const sources = [...envSource, ...defaultSources];

async function main() {
  const previous = await readPrevious(OUTPUT_FILE, {
    city: "岳阳",
    province: "湖南",
    fuel: "92号汽油",
    price: 7.96,
    currency: "CNY",
    unit: "L",
    source: sources[0].name,
    sourceUrl: sources[0].url,
    status: "manual",
    note: "手动初始值，请以当地加油站挂牌价为准。"
  });
  const errors = [];

  for (const source of sources) {
    try {
      const html = await fetchText(source.url);
      const result = parseRentalPrice(html);
      if (result) {
        const now = new Date().toISOString();
        await writePrice(OUTPUT_FILE, {
          city: "岳阳",
          province: "湖南",
          fuel: "92号汽油",
          price: result.price,
          currency: "CNY",
          unit: "L",
          source: source.name,
          sourceUrl: source.url,
          updatedAt: now,
          lastAttemptAt: now,
          status: "ok",
          note: result.note,
          observedDiscountPrice: result.observedDiscountPrice ?? null,
          observedDiscountPerLiter: result.observedDiscountPrice
            ? Number((result.price - result.observedDiscountPrice).toFixed(2))
            : null
        });
        console.log(`已更新岳阳 92 号汽油价格：${result.price.toFixed(2)} 元/升，来源：${source.name}`);
        return;
      }
      errors.push(`${source.name}: 未在页面中解析到岳阳 92 号汽油价格`);
    } catch (error) {
      errors.push(`${source.name}: ${error.message}`);
    }
  }

  await writePrice(OUTPUT_FILE, {
    ...previous,
    lastAttemptAt: new Date().toISOString(),
    status: "stale",
    note: `自动抓取失败，保留上次价格。失败信息：${errors.join("；")}`
  });
  console.error(errors.join("\n"));
}

export function parseRentalPrice(html) {
  const fromXiaoxiong = parseYueyang92Price(html);
  if (fromXiaoxiong) return fromXiaoxiong;

  const rows = extractRows(html);
  const fromRows = parseTableRows(rows);
  if (fromRows) return fromRows;

  const text = normalize(stripTags(html));
  return parseFlatText(text);
}

export function parseYueyang92Price(html) {
  const text = normalize(stripTags(html));
  if (!/小熊油耗|岳阳市油价/.test(text)) return null;

  const matchedDate = text.match(/岳阳市油价\s+(\d{4}年\d{1,2}月\d{1,2}日)/);
  const pairPatterns = [
    /岳阳市?\s*92\s*#\s*汽油最高价[：:]\s*(\d+(?:\.\d+)?)[，,]\s*优惠价[：:]\s*(\d+(?:\.\d+)?)/i,
    /(?<![\d.])92\s*#\s*最高价[：:]\s*(\d+(?:\.\d+)?)[，,]\s*优惠价[：:]\s*(\d+(?:\.\d+)?)/i,
    /(?<![\d.])92\s*#\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)/i
  ];

  for (const pattern of pairPatterns) {
    const matched = text.match(pattern);
    if (!matched) continue;
    const highestPrice = toValidPrice(matched[1]);
    if (!highestPrice) continue;
    const rawDiscount = toValidPrice(matched[2]);
    const discountPrice = rawDiscount && rawDiscount <= highestPrice ? rawDiscount : null;

    const noteParts = ["按小熊油耗岳阳市油价页解析，92# 最高价作为保守预算油价。"];
    if (matchedDate) noteParts.push(`页面日期：${matchedDate[1]}。`);
    if (discountPrice) noteParts.push(`页面优惠价：${discountPrice.toFixed(2)} 元/升。`);
    return {
      price: highestPrice,
      observedDiscountPrice: discountPrice,
      note: noteParts.join("")
    };
  }

  const titleMatch = text.match(/岳阳市油价[^。]{0,100}92\s*#\s*汽油\s*(\d+(?:\.\d+)?)\s*元\/升/i);
  const fallbackPrice = titleMatch ? toValidPrice(titleMatch[1]) : null;
  if (!fallbackPrice) return null;
  return {
    price: fallbackPrice,
    observedDiscountPrice: null,
    note: "按小熊油耗页面标题中的岳阳 92# 汽油价格解析。"
  };
}

function parseTableRows(rows) {
  let headers = [];

  for (const cells of rows) {
    if (!cells.length) continue;

    const rowText = cells.join(" ");
    if (hasFuel92(rowText) && !hasYueyang(rowText)) {
      headers = cells;
      continue;
    }

    if (!hasYueyang(rowText)) continue;

    const labelIndex = headers.findIndex((cell) => hasFuel92(cell));
    if (labelIndex >= 0 && cells[labelIndex]) {
      const price = extractPrice(cells[labelIndex]);
      if (price) {
        return { price, observedDiscountPrice: null, note: "按表头中的 92 号汽油列解析。" };
      }
    }

    const labeled = cells.find((cell) => hasFuel92(cell) && extractPrice(cell));
    if (labeled) {
      return { price: extractPrice(labeled), observedDiscountPrice: null, note: "按同一单元格中的 92 号汽油标签解析。" };
    }

    const numericCells = cells
      .map((cell) => extractPrice(cell))
      .filter(Boolean);

    if (numericCells.length >= 5) {
      return { price: numericCells[1], observedDiscountPrice: null, note: "按常见列序 89/92/95/98/0 解析。" };
    }
    if (numericCells.length >= 4) {
      return { price: numericCells[0], observedDiscountPrice: null, note: "按常见列序 92/95/98/0 解析。" };
    }
  }

  return null;
}

function parseFlatText(text) {
  const directPatterns = [
    /岳阳\s*92\s*#\s*汽油\s*(\d+(?:\.\d+)?)/i,
    /岳阳\s*92\s*号汽油(?:为|价格为|最新价格为)?\s*(\d+(?:\.\d+)?)/i,
    /92\s*号汽油(?:为|价格为|最新价格为)?\s*(\d+(?:\.\d+)?)\s*元/i,
    /(?<![\d.])92\s*#\s*汽油\s*(\d+(?:\.\d+)?)/i
  ];

  for (const pattern of directPatterns) {
    const matched = text.match(pattern);
    const value = matched ? toValidPrice(matched[1]) : null;
    if (value) return { price: value, observedDiscountPrice: null, note: "按页面中的岳阳 92 号汽油明确价格解析。" };
  }

  for (const cityWindow of windowAroundAll(text, /岳阳/)) {
    const labeled = cityWindow.match(/(?<![\d.])92\s*(?:号|#)?\s*(?:汽油)?[^\d]{0,16}(\d+(?:\.\d+)?)/i);
    if (labeled) {
      const value = toValidPrice(labeled[1]);
      if (value) return { price: value, observedDiscountPrice: null, note: "按岳阳附近的 92 号汽油文本解析。" };
    }
  }

  for (const fuelWindow of windowAroundAll(text, /(?<![\d.])92\s*(?:号|#)?\s*(?:汽油)?/i)) {
    if (hasYueyang(fuelWindow)) {
      const prices = [...fuelWindow.matchAll(/\d+(?:\.\d+)?/g)]
        .map((match) => toValidPrice(match[0]))
        .filter(Boolean);
      if (prices.length) {
        return { price: prices[0], observedDiscountPrice: null, note: "按页面中同时包含岳阳和 92 号汽油的文本片段解析。" };
      }
    }
  }

  return null;
}

function hasYueyang(value) {
  return /岳阳|Yueyang/i.test(value);
}

function hasFuel92(value) {
  return /(?<![\d.])92\s*(?:号|#|汽油)/i.test(value);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
