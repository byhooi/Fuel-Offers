import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { decodeEntities } from "./lib/fuel-fetcher.mjs";
import { parsePrice } from "./update-fuel-price.mjs";
import { parseRentalPrice, parseYueyang92Price } from "./update-rental-fuel-price.mjs";

const indexHtml = await readFile(new URL("../index.html", import.meta.url), "utf8");
const indexScript = indexHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1];
const rentalHtml = await readFile(new URL("../rental-fuel.html", import.meta.url), "utf8");
const rentalScript = rentalHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1];

function makeElement(value = "") {
  const classes = new Set();
  return {
    value,
    textContent: "",
    hidden: false,
    disabled: false,
    style: {},
    dataset: {},
    attributes: {},
    listeners: {},
    children: [],
    classList: {
      toggle(name, enabled) {
        if (enabled === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
          return;
        }
        if (enabled) classes.add(name);
        else classes.delete(name);
      },
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); }
    },
    setAttribute(name, val) { this.attributes[name] = val; },
    addEventListener(name, callback) { this.listeners[name] = callback; },
    appendChild(child) { this.children.push(child); },
    querySelector() { return this.children[0] ??= makeElement(); }
  };
}

async function runHtmlPage(html, script, responses, options = {}) {
  const now = options.now ?? Date.parse("2026-12-08T08:00:00+08:00");
  const elements = new Map([...html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)].map(([tag, id]) => {
    const element = makeElement(tag.match(/\bvalue="([^"]*)"/)?.[1] ?? "");
    element.hidden = /\bhidden\b/.test(tag);
    return [`#${id}`, element];
  }));
  const modes = [...html.matchAll(/data-mode="([^"]+)"/g)].map(([, mode]) => {
    const element = makeElement();
    element.dataset.mode = mode;
    return element;
  });
  const storageMap = new Map(Object.entries(options.storage ?? {}));
  const localStorage = new Proxy({
    getItem: (key) => storageMap.get(key) ?? null,
    setItem: (key, val) => storageMap.set(key, String(val)),
    removeItem: (key) => storageMap.delete(key)
  }, {
    ownKeys: () => [...storageMap.keys()],
    getOwnPropertyDescriptor: (_, prop) => (
      storageMap.has(prop)
        ? { enumerable: true, configurable: true, value: storageMap.get(prop) }
        : undefined
    )
  });

  const context = vm.createContext({
    console,
    URL,
    Intl,
    AbortSignal,
    setTimeout,
    clearTimeout,
    navigator: { clipboard: { writeText: async () => {} } },
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    document: {
      hidden: false,
      querySelector: (selector) => elements.get(selector),
      querySelectorAll: (selector) => (selector === "[data-mode]" ? modes : []),
      createElement: (tagName) => ({ ...makeElement(), tagName })
    },
    localStorage,
    fetch: async (url) => {
      if (options.failFetch === url) throw new Error("网络不可用");
      if (!(url in responses)) throw new Error(`未预期的请求: ${url}`);
      return {
        ok: true,
        status: 200,
        json: async () => responses[url]
      };
    }
  });
  vm.runInContext(script, context, { filename: "page.html" });
  await new Promise((resolve) => setImmediate(resolve));
  return { context, element: (id) => elements.get(`#${id}`), storageMap };
}

test("实体解码正确处理命名实体与数字实体", () => {
  assert.equal(decodeEntities("92#&nbsp;7.96&amp;&#39;test&#x2f;"), "92# 7.96&'test/");
});

test("深圳 95# 小熊解析不被 7.95# 或高于最高价的相邻油号污染", () => {
  const html = `<h1>深圳市油价</h1><div>2026年12月8日</div>
    <div>92# 7.95</div><div>95# 8.71 9.52</div>`;
  const result = parsePrice(html);
  assert.equal(result.price, 8.71);
  assert.equal(result.observedDiscountPrice, null);
});

test("深圳 95# 全文解析忽略导航栏中的城市名干扰", () => {
  const html = `<nav>热门城市：北京 上海 广州 深圳 杭州 成都</nav>
    <p>今日油价播报：深圳市 95# 汽油最新价格为 8.71 元/升。</p>`;
  const result = parsePrice(html);
  assert.equal(result.price, 8.71);
});

test("岳阳 92# 小熊页面与备用表格和文本解析正确", () => {
  const xiaoxiong = `<h1>岳阳市油价</h1><div>2026年12月8日</div>
    <div>92# 7.96 7.76</div>`;
  const parsedPrimary = parseYueyang92Price(xiaoxiong);
  assert.equal(parsedPrimary.price, 7.96);
  assert.equal(parsedPrimary.observedDiscountPrice, 7.76);

  const tableHtml = `<table>
    <tr><th>城市</th><th>89号</th><th>92号</th><th>95号</th><th>98号</th><th>0号</th></tr>
    <tr><td>长沙</td><td>7.40</td><td>7.95</td><td>8.45</td><td>9.25</td><td>7.75</td></tr>
    <tr><td>岳阳</td><td>7.41</td><td>7.96</td><td>8.46</td><td>9.26</td><td>7.76</td></tr>
  </table>`;
  const parsedTable = parseRentalPrice(tableHtml);
  assert.equal(parsedTable.price, 7.96);

  const flatHtml = `<nav>湖南城市：长沙 株洲 岳阳 衡阳</nav>
    <div>最新油价：岳阳 92号汽油 7.96 元/升</div>`;
  const parsedFlat = parseRentalPrice(flatHtml);
  assert.equal(parsedFlat.price, 7.96);
});

test("首页断网时优先使用本地缓存油价，且快捷按钮与校验工作正常", async () => {
  const cachedData = {
    city: "深圳",
    fuel: "95号汽油",
    price: 8.71,
    updatedAt: "2026-12-08T07:47:44.696Z",
    status: "ok",
    nextAdjustmentAt: "2026-12-11T00:00:00+08:00"
  };
  const page = await runHtmlPage(indexHtml, indexScript, {
    "config.json": { defaultDiscountPerLiter: 0.3, defaultTankCapacity: 57 }
  }, {
    failFetch: "fuel-price.json",
    storage: { "fuel-price-cache": JSON.stringify(cachedData) }
  });

  assert.equal(page.element("todayPrice").textContent, "8.71");
  assert.match(page.element("priceMeta").textContent, /本地缓存/);

  page.element("quickChip0").listeners.click();
  assert.equal(page.element("amount").value, "200");
  assert.equal(page.storageMap.get("fuel-input-after-to-before"), "200");

  page.element("basePrice").value = "0";
  page.element("basePrice").listeners.input();
  assert.equal(page.storageMap.has("fuel-base-price"), false);
});

test("租车补油页：错误状态禁用复制，重置挂牌价保留取车油量，清空需二次确认", async () => {
  const page = await runHtmlPage(rentalHtml, rentalScript, {
    "rental-fuel-price.json": {
      city: "岳阳",
      price: 7.96,
      observedDiscountPrice: 7.76,
      updatedAt: "2026-12-08T07:47:46.351Z",
      status: "ok"
    }
  }, {
    storage: {
      "rental-pickupLiters": "45.5",
      "rental-currentLiters": "12.0",
      "rental-yueyang-fuel-price": "7.50"
    }
  });

  assert.match(page.element("priceStatus").textContent, /更新于 12\/08/);
  assert.equal(page.element("copyResult").disabled, false);

  // 点击重置为挂牌价，不清除取车油量。
  page.element("resetPriceButton").listeners.click();
  assert.equal(page.element("fuelPrice").value, "7.96");
  assert.equal(page.element("pickupLiters").value, "45.5");
  assert.equal(page.storageMap.get("rental-pickupLiters"), "45.5");

  // 输入异常时禁用复制。
  page.element("fuelPrice").value = "0";
  page.element("fuelPrice").listeners.input();
  assert.equal(page.element("copyResult").disabled, true);
  assert.equal(page.element("litersResult").textContent, "--");

  // 清空全部记录：第一次仅进入确认态，第二次才执行清空。
  page.element("resetAllButton").listeners.click();
  assert.equal(page.element("resetAllButton").textContent, "确认清空记录？");
  assert.equal(page.storageMap.get("rental-pickupLiters"), "45.5");

  page.element("resetAllButton").listeners.click();
  assert.equal(page.storageMap.has("rental-pickupLiters"), false);
  assert.equal(page.element("pickupLiters").value, "51");
});
