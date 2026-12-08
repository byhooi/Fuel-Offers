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

const OUTPUT_FILE = new URL("../fuel-price.json", import.meta.url);

const defaultSources = [
  {
    name: "小熊油耗深圳市油价页",
    url: "https://www.xiaoxiongyouhao.com/fprice/cityprice.php?city=%E6%B7%B1%E5%9C%B3%E5%B8%82"
  },
  {
    name: "全国油价网广东页",
    url: "https://www.qiyoujiage.com/guangdong.shtml"
  },
  {
    name: "15天气深圳油价页",
    url: "https://youjia.15tianqi.com/shenzhen/"
  },
  {
    name: "查价格深圳油价页",
    url: "https://www.chajiage.com/youjia/shenzhen.html"
  },
  {
    name: "汽车之家深圳油价页",
    url: "https://www.autohome.com.cn/oil/440300.html"
  },
  {
    name: "车主手册深圳95号汽油页",
    url: "https://www.icauto.com.cn/oil/price_440300_4.html"
  }
];

const envSource = process.env.FUEL_PRICE_SOURCE_URL
  ? [{ name: process.env.FUEL_PRICE_SOURCE_NAME || "自定义油价来源", url: process.env.FUEL_PRICE_SOURCE_URL }]
  : [];

const sources = [...envSource, ...defaultSources];

async function main() {
  const previous = await readPrevious(OUTPUT_FILE, {
    city: "深圳",
    province: "广东",
    fuel: "95号汽油",
    price: 8.3,
    currency: "CNY",
    unit: "L",
    source: "手动初始值",
    sourceUrl: "",
    status: "manual",
    note: "尚无可用抓取结果。"
  });
  const errors = [];

  for (const source of sources) {
    try {
      const html = await fetchText(source.url);
      const result = parsePrice(html);
      if (result) {
        const now = new Date().toISOString();
        await writePrice(OUTPUT_FILE, {
          city: "深圳",
          province: "广东",
          fuel: "95号汽油",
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
          observedDiscountPerLiter: result.observedDiscountPerLiter ?? null,
          nextAdjustmentAt: result.nextAdjustmentAt ?? null
        });
        console.log(`已更新深圳 95 号汽油价格：${result.price.toFixed(2)} 元/升，来源：${source.name}`);
        return;
      }
      errors.push(`${source.name}: 未在页面中解析到深圳 95 号汽油价格`);
    } catch (error) {
      errors.push(`${source.name}: ${error.message}`);
    }
  }

  // 保留上次价格和 updatedAt（价格最后确认时间），只更新尝试时间和状态，
  // 前端依赖真实的 updatedAt 判断数据是否过期。
  await writePrice(OUTPUT_FILE, {
    ...previous,
    lastAttemptAt: new Date().toISOString(),
    status: "stale",
    note: `自动抓取失败，保留上次价格。失败信息：${errors.join("；")}`
  });
  console.error(errors.join("\n"));
}

export function parsePrice(html) {
  const text = normalize(stripTags(html));
  const fromXiaoxiong = parseXiaoxiongPrice(text);
  if (fromXiaoxiong) {
    return { ...fromXiaoxiong, nextAdjustmentAt: parseXiaoxiongAdjustmentDate(html) };
  }

  const rows = extractRows(html);
  const fromRows = parseTableRows(rows);
  if (fromRows) return fromRows;

  return parseFlatText(text);
}

export function parseXiaoxiongAdjustmentDate(html) {
  const text = normalize(stripTags(html));
  const visibleDate = text.match(/下次调价[：:]\s*(\d{1,2})-(\d{1,2})(?!\d)/);
  // 小熊看板只显示月日，分享文案提供完整年份；只提取文本，不执行来源脚本。
  const fullDate = html.match(/预计下次调价日期[：:]\s*(\d{4}-\d{2}-\d{2})(?![\d-])/);
  if (!visibleDate || !fullDate) return null;

  const [year, month, day] = fullDate[1].split("-").map(Number);
  if (month !== Number(visibleDate[1]) || day !== Number(visibleDate[2])) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.toISOString().slice(0, 10) !== fullDate[1]) return null;

  // 小熊显示的是新价格生效日，直接取该日北京时间零点，不再额外加一天。
  return `${fullDate[1]}T00:00:00+08:00`;
}

function parseXiaoxiongPrice(text) {
  if (!/小熊油耗|深圳市油价/.test(text)) return null;

  const matchedDate = text.match(/深圳市油价\s+(\d{4}年\d{1,2}月\d{1,2}日)/);
  const pairPatterns = [
    /(?<![\d.])95\s*#\s*(?:汽油)?\s*最高价[：:]\s*(\d+(?:\.\d+)?)[，,\s]+(?:车友实测)?优惠价[：:]\s*(\d+(?:\.\d+)?)/i,
    /(?<![\d.])95\s*#\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)/i
  ];

  let officialPrice = null;
  let observedPrice = null;

  for (const pattern of pairPatterns) {
    const matched = text.match(pattern);
    if (!matched) continue;
    const primary = toValidPrice(matched[1]);
    if (!primary) continue;
    const secondary = toValidPrice(matched[2]);
    officialPrice = primary;
    // 优惠价不应高于挂牌最高价，避免把相邻列（如 98#）误认成实测优惠价。
    observedPrice = secondary && secondary <= primary ? secondary : null;
    break;
  }

  if (!officialPrice) {
    const single = text.match(/(?<![\d.])95\s*#\s*(?:汽油)?(?:最高价)?[：:\s]*(\d+(?:\.\d+)?)/i);
    officialPrice = single ? toValidPrice(single[1]) : null;
  }

  if (!officialPrice) return null;

  const noteParts = [
    "按小熊油耗深圳市油价页解析，95# 最高价作为优惠前挂牌价。"
  ];
  if (matchedDate) noteParts.push(`页面日期：${matchedDate[1]}。`);
  if (observedPrice) noteParts.push(`车友实测优惠价：${observedPrice.toFixed(2)} 元/升。`);

  return {
    price: officialPrice,
    observedDiscountPrice: observedPrice,
    observedDiscountPerLiter: observedPrice ? Number((officialPrice - observedPrice).toFixed(2)) : null,
    note: noteParts.join("")
  };
}

function parseTableRows(rows) {
  let headers = [];

  for (const cells of rows) {
    if (!cells.length) continue;

    const rowText = cells.join(" ");
    if (hasFuel95(rowText) && !hasShenzhen(rowText)) {
      headers = cells;
      continue;
    }

    if (!hasShenzhen(rowText)) continue;

    const labelIndex = headers.findIndex((cell) => hasFuel95(cell));
    if (labelIndex >= 0 && cells[labelIndex]) {
      const price = extractPrice(cells[labelIndex]);
      if (price) {
        return { price, note: "按表头中的 95 号汽油列解析。" };
      }
    }

    const labeled = cells.find((cell) => hasFuel95(cell) && extractPrice(cell));
    if (labeled) {
      return { price: extractPrice(labeled), note: "按同一单元格中的 95 号汽油标签解析。" };
    }

    const numericCells = cells
      .map((cell, index) => ({ cell, index, price: extractPrice(cell) }))
      .filter((item) => item.price);

    if (numericCells.length >= 5) {
      return { price: numericCells[2].price, note: "按常见列序 89/92/95/98/0 解析。" };
    }
    if (numericCells.length >= 4) {
      return { price: numericCells[1].price, note: "按常见列序 92/95/98/0 解析。" };
    }
  }

  return null;
}

function parseFlatText(text) {
  const directPatterns = [
    /深圳\s*95\s*#\s*汽油\s*(\d+(?:\.\d+)?)/i,
    /深圳\s*95\s*号汽油(?:为|价格为|最新价格为)?\s*(\d+(?:\.\d+)?)/i,
    /95\s*号汽油(?:为|价格为|最新价格为)?\s*(\d+(?:\.\d+)?)\s*元/i,
    /(?<![\d.])95\s*#\s*汽油\s*(\d+(?:\.\d+)?)/i
  ];

  for (const pattern of directPatterns) {
    const matched = text.match(pattern);
    const value = matched ? toValidPrice(matched[1]) : null;
    if (value) return { price: value, note: "按页面中的深圳 95 号汽油明确价格解析。" };
  }

  for (const cityWindow of windowAroundAll(text, /深圳/)) {
    const labeled = cityWindow.match(/(?<![\d.])95\s*(?:号|#)?\s*(?:汽油)?[^\d]{0,16}(\d+(?:\.\d+)?)/i);
    if (labeled) {
      const value = toValidPrice(labeled[1]);
      if (value) return { price: value, note: "按深圳附近的 95 号汽油文本解析。" };
    }
  }

  for (const fuelWindow of windowAroundAll(text, /(?<![\d.])95\s*(?:号|#)?\s*(?:汽油)?/i)) {
    if (hasShenzhen(fuelWindow)) {
      const prices = [...fuelWindow.matchAll(/\d+(?:\.\d+)?/g)]
        .map((match) => toValidPrice(match[0]))
        .filter(Boolean);
      if (prices.length) {
        return { price: prices[0], note: "按页面中同时包含深圳和 95 号汽油的文本片段解析。" };
      }
    }
  }

  return null;
}

function hasShenzhen(value) {
  return /深圳|Shenzhen/i.test(value);
}

function hasFuel95(value) {
  // 负向断言避免把 7.95、1995 之类的数字误判成 95 号汽油标签。
  return /(?<![\d.])95\s*(?:号|#|汽油)/i.test(value);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
