# 第三方开源评分组件

- @kamuira/stock-analyzer 1.4.1, author: guiwzh
- Package: https://www.npmjs.com/package/@kamuira/stock-analyzer/v/1.4.1
- GitHub: https://github.com/guiwzh/stock-analyzer/tree/d6d5b4a5c8d74d65721ab4012bc7d68eaf2edc44
- SPDX-License-Identifier: MIT (as declared in upstream package.json / README)
- This app executes the original scoring.js computeScore and its indicators.js dependency. It does not run the plugin server, CLI, market feeds, news, valuation/fundamentals scoring or orders. Published files verified against the pinned GitHub commit.

## 隆神如何使用这一套

1. 东方财富沪深京行情先做有效成交检查。只取 A 股，排除 ST、退市、无有效成交或过旧行情；未核对的股票不进入结果。行情、财报、日线分别显示各自的日期。
2. 隆神沿用条件交集：成交额至少 1 亿元、换手率 1%–20%、量比至少 1；动态 PE 大于 0 且不超过 50、市净率大于 0 且不超过 8；归母净利润、营收同比、归母净利润同比、ROE 均为正。季度用已公告财报，未启用的维度不作判断。
3. 技术面开启时，至多取 126 根前复权日线，至少需要 80 根有效已收盘 K 线。隆神先做原来的 8 项门槛（至少 5 项）；个股详情显示每条门槛的原始计算值、命中与否。
4. 对通过初筛的同一段 K 线调用上游原版 `computeScore`，不重写它的打分。ADX 达到 25 时进入趋势分支，增强均线、MACD、ADX、趋势项；否则提升 RSI、KDJ、布林等项。原版还根据多周期趋势一致性、ADX、ATR 和成交量做修正。未接大盘指数，因此不加减大盘分。详情显示实际各分项、技术信号、原始加权分 `summary.totalScore`（保留 1 位小数）及插件的 0–100 换算展示分；实际排序不用换算分。
5. 先按插件原始技术分降序，再按成交额降序，最后按股票代码字典序。技术面没有启用时不调用插件，只按成交额和股票代码排序。首页只显示排名最前的 30 名，范围和实际通过数另行说明；行情不可用时显示报错，不生成占位股票。

入口：`client/components/StockScreenerPanel.tsx`。本地筛选和排序：`server/engine/screener.ts`。插件适配：`server/engine/github-stock-analyzer.ts`。插件仅提供技术评分；本轮没有整合它的消息、回测、估值或基本面评分模块，也不执行下单。


## 行情故障时的备用来源

- 东方财富首批行情失败时，以沪、深、北三家交易所正式上市清单为扫描范围，逐页核对主板、科创板、创业板和北交所，再由腾讯财经取报价。这个范围不等同于旧供应商自己的统计口径。独立验收 5,585/5,585 只均取得报价。
- 腾讯 A 股官方网页行情解析将字段 52 标为动态 PE，46 是 PB、38 是换手率、49 是量比、30 是北京时间。成交额优先用 35 的组合字段中的元数，其次由 37 的万元转换。不会把字段 39 当动态 PE。
- 财报继续用东方财富已公告数据。日线可用腾讯新前复权接口，只接受 qfqday；没有足量前复权日线的个股不入选。两家供应商的快照可能存在时间差，页面同时披露逐股来源与时间、分板覆盖和缺数。
- 网页后端和 Android 客户端都使用这条备用链；Android 通过原生网络桥直连公共数据源，无需电脑后端。

## MIT License

Copyright (c) guiwzh

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
IN THE SOFTWARE.
