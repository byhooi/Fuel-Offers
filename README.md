# 深圳 95 号汽油优惠计算器

这是一个部署在 GitHub Pages 上的静态网页，用于读取 `fuel-price.json` 中的深圳 95 号汽油价格，并根据每升优惠金额换算优惠前后的油费。

线上地址：[汽油优惠计算器](https://jy.468024.xyz/) · [租车还车补油](https://jy.468024.xyz/rental-fuel.html)。当前自定义域名以仓库根目录的 `CNAME` 为准。

项目同时提供 `rental-fuel.html`，用于计算湖南岳阳租车还车前需要补加的 92 号汽油量和费用。该页面根据租车 App 油量传感器显示的取车与当前剩余升数直接相减得到缺口，按加油站实际枪价折算建议加油金额（向上取整到 10 元），并显示相比挂牌价省了多少。

## 功能

- 显示深圳 95 号汽油今日挂牌价
- 在油价区域显示下一次预计调价时间（北京时间）
- 设置每升优惠金额，例如 `0.40` 元/升
- 通过 `config.json` 配置默认每升优惠金额
- 从优惠前油费推算实际支付金额
- 从实际支付金额反推优惠前油费
- 从加油量推算优惠前油费、实际支付金额和节省金额
- 显示约加油量和节省金额
- 使用 GitHub Actions 定时更新 `fuel-price.json`
- 默认从小熊油耗深圳市油价页抓取 `95#` 的最高价和车友实测优惠价
- 从小熊油耗岳阳市油价页抓取 `92#` 最高价和优惠价，写入独立的 `rental-fuel-price.json`
- 按租车 App 显示的取车/当前剩余升数相减计算还车补油量与建议加油金额
- 显示实际枪价相比挂牌价的每升优惠和本次补油节省金额

## 本地预览

直接用浏览器打开 `index.html` 即可。由于浏览器对本地 `fetch` 有限制，直接打开时可能读不到 `fuel-price.json`，页面会自动使用手动输入的油价。

如果要模拟线上静态托管的读取方式，可以在目录中启动一个静态服务：

```bash
python -m http.server 8000
```

然后访问 `http://localhost:8000`。

租车还车补油页面地址为 `http://localhost:8000/rental-fuel.html`。

## GitHub Pages 部署

本项目无需构建，可从仓库根目录直接发布。分支发布方式的配置如下，实际发布来源以仓库设置为准：

1. 将本目录推送到 GitHub 仓库的 `main` 分支。
2. 打开仓库 `Settings` → `Pages`，将 `Source` 设为 `Deploy from a branch`。
3. 发布分支选择 `main`，目录选择 `/ (root)`，保存后等待部署完成。
4. 在 `Custom domain` 中配置 `jy.468024.xyz`，并确保根目录 `CNAME` 保持相同域名；文件只包含域名，不带协议或路径。
5. 在 DNS 服务商处将子域名 `jy` 的 CNAME 记录指向 `byhooi.github.io`。等待 DNS 校验和证书签发完成后，在 Pages 设置中启用 `Enforce HTTPS`。

按分支发布时，仓库中的 `CNAME` 用于自定义域名配置，不再只是备忘文件；如果使用自定义 GitHub Actions 发布，GitHub 会忽略该文件，应在 Pages 设置中配置域名。参见 [GitHub Pages 自定义域名说明](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)。

## 默认配置

默认每升优惠金额和默认油箱容积写在 `config.json`：

```json
{
  "defaultDiscountPerLiter": 0.4,
  "defaultTankCapacity": 57
}
```

例如想把默认优惠改成每升 `0.7` 元，只需要把 `defaultDiscountPerLiter` 改成 `0.7`。

用户在网页中手动输入过优惠金额或油箱容积后，浏览器会优先使用用户自己的本地设置；点击“恢复默认”会清除本地记忆，恢复并重新跟随 `config.json` 中的默认值与最新线上挂牌价。

## 下次调价时间

首页“今日挂牌价”区域内只显示一行下次调价时间，日期来自同一个 [小熊油耗深圳市油价页](https://www.xiaoxiongyouhao.com/fprice/cityprice.php?city=%E6%B7%B1%E5%9C%B3%E5%B8%82)。`scripts/update-fuel-price.mjs` 抓取油价时，同时提取看板上的“下次调价”月日及分享文案中的完整日期，核对一致后写入 `fuel-price.json` 的 `nextAdjustmentAt`。无需额外请求、独立配置文件或人工维护，沿用现有 GitHub Actions 更新流程。

小熊显示新价格生效日，例如页面的 `10-16` 与完整日期 `2026-10-16` 对应北京时间 `2026-10-16T00:00:00+08:00`，即 10 月 15 日 24 时；不会再额外加一天。前端显示“下次调价：2026年10月16日 0时（预计）”，不显示剩余时间，也不启动计时器。日期按北京时间展示，只提示窗口，不预测涨跌。

来源缺少日期、日期无效、月日与完整日期不一致，或者改用不提供调价时间的备用油价源时，写入 `nextAdjustmentAt: null`，页面隐藏这一行，不影响油价与计算。所有来源抓取失败时随原有逻辑保留上次数据，并将日期标为“待核实”；加载页面时若发现窗口已过，显示“下次调价：待更新”，不自动推算下一轮。

运行 `node --test` 可检查日期解析、爬虫解析、北京时间边界、过期日期、异常数据、离线缓存和计算逻辑。

## 自动更新油价

`.github/workflows/update-fuel-price.yml` 会每天运行两次 `scripts/update-fuel-price.mjs`（北京时间约 6:17 和 12:23，避开整半点高峰，后者作为失败重试），抓取深圳 95 号汽油价格并提交更新 `fuel-price.json`。

同一工作流还会运行 `scripts/update-rental-fuel-price.mjs`，抓取岳阳 92 号汽油最高价和优惠价（优先小熊油耗岳阳市油价页，并支持全国油价网湖南页、15 天气、查价格等备用来源回退），并更新 `rental-fuel-price.json`。租车页面把最高价作为默认枪价和优惠对比基准，可一键改用页面提供的车友实测优惠价，也可手动填入常去油站的实际枪价（会被浏览器记住）。

两个脚本共用 `scripts/lib/fuel-fetcher.mjs` 公共抓取与解析模块，采用相同的更新策略：每次抓取成功都会写入对应 JSON，并刷新 `updatedAt` 和 `lastAttemptAt`，即使价格没有变化；手动运行与定时运行行为一致。抓取失败时仍保留上次价格和 `updatedAt`，更新 `lastAttemptAt`、`status: "stale"` 和失败说明，提交之后工作流会检测并标红失败以触发告警，同时页面检测到 `stale` 状态或数据超过 48 小时未更新时会显示提醒。

**发布验证：** 油价数据提交和网站部署是两个环节。检查自动更新时，应在 GitHub Actions 中确认油价提交对应的 `pages build and deployment` 已成功，再核对线上 `fuel-price.json` 与 `rental-fuel-price.json`。分支发布使用 GitHub 管理的 Pages 流程，仓库没有独立的部署 YAML 不代表缺少部署。2026-10-08 的实际记录显示，自动油价提交 `34ae475` 已完成 [Pages 构建与部署](https://github.com/byhooi/Fuel-Offers/actions/runs/37770829007)，不应将当前流程描述为发布中断。

当前默认数据源优先级：

- **深圳 95 号汽油**：小熊油耗深圳市油价页 → 全国油价网广东页 → 15 天气深圳油价页 → 查价格深圳油价页 → 汽车之家深圳油价页 → 车主手册深圳 95 号汽油页
- **岳阳 92 号汽油**：小熊油耗岳阳市油价页 → 全国油价网湖南页 → 15 天气岳阳油价页 → 查价格岳阳油价页

小熊油耗页面中，对应油号的 `最高价` 会写入 `price`，作为页面里的优惠前挂牌价；`车友实测优惠价` 会写入 `observedDiscountPrice`，并在 `note` 中记录。

如果默认数据源不可用，可以在 GitHub 仓库的 `Settings` → `Secrets and variables` → `Actions` → `Variables` 中配置：

- `FUEL_PRICE_SOURCE_URL` / `FUEL_PRICE_SOURCE_NAME`：深圳 95 号汽油自定义油价页面地址与来源名称
- `RENTAL_FUEL_PRICE_SOURCE_URL` / `RENTAL_FUEL_PRICE_SOURCE_NAME`：岳阳 92 号汽油自定义油价页面地址与来源名称

如果配置了自定义来源，脚本会优先使用自定义来源，再回退到内置公开页面。网页抓取受目标站点结构、访问限制和服务稳定性影响；如果抓取失败，会保留上一次价格，将 `status` 置为 `stale` 并在 `note` 中记录失败原因。
