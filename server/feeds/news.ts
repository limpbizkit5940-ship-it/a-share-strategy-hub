import { MarketOverview, NewsItem } from '../../shared/types.js';
import { AShareFeed } from './ashare.js';

const BULLISH_WORDS = [
  '大涨', '涨停', '净流入', '增持', '回购', '突破', '新高', '利好', '降准', '降息',
  '业绩预增', '翻倍', '走强', '反弹', '放量拉升', '主力抢筹', '政策支持', '活跃'
];

const BEARISH_WORDS = [
  '大跌', '跌停', '净流出', '减持', '立案', '亏损', '下挫', '跳水', '利空', '承压',
  '预亏', '预警', '退市', '监管函', '业绩下滑', '缩量阴跌', '重挫', '风险提示'
];

function scoreTitle(title: string): { sentiment: 'BULLISH' | 'NEUTRAL' | 'BEARISH'; impactScore: number } {
  let score = 0;
  for (const w of BULLISH_WORDS) {
    if (title.includes(w)) score += 1;
  }
  for (const w of BEARISH_WORDS) {
    if (title.includes(w)) score -= 1;
  }
  if (score > 0) return { sentiment: 'BULLISH', impactScore: Math.min(3, score) };
  if (score < 0) return { sentiment: 'BEARISH', impactScore: Math.max(-3, score) };
  return { sentiment: 'NEUTRAL', impactScore: 0 };
}

function parseRssItems(xml: string, source: string): NewsItem[] {
  const items: NewsItem[] = [];
  const matches = xml.matchAll(/<item[\s\S]*?<\/item>/gi);
  for (const m of matches) {
    const block = m[0];
    const titleMatch = block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
    const linkMatch = block.match(/<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/i);
    const dateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    const rawTitle = (titleMatch?.[1] ?? '').replace(/<[^>]+>/g, '').trim();
    if (!rawTitle || rawTitle.length < 6) continue;
    const { sentiment, impactScore } = scoreTitle(rawTitle);
    items.push({
      title: rawTitle,
      source,
      pubDate: dateMatch?.[1]?.trim() ?? new Date().toISOString(),
      link: (linkMatch?.[1] ?? '').trim() || 'https://finance.eastmoney.com/',
      sentiment,
      impactScore
    });
    if (items.length >= 6) break;
  }
  return items;
}

export class MarketOverviewService {
  private feed: AShareFeed;
  private newsCache: { items: NewsItem[]; ts: number } | null = null;

  constructor(feed: AShareFeed) {
    this.feed = feed;
  }

  private async fetchNews(): Promise<NewsItem[]> {
    const now = Date.now();
    if (this.newsCache && now - this.newsCache.ts < 5 * 60_000) {
      return this.newsCache.items;
    }

    const sources = [
      { name: '东方财富', url: 'https://rss.eastmoney.com/rss_partener.xml' },
      { name: '新浪财经', url: 'https://rss.sina.com.cn/roll/finance/hot_roll.xml' },
      { name: '财联社电报', url: 'https://www.cls.cn/nodeapi/telegraphList?rn=12' }
    ];

    const collected: NewsItem[] = [];

    // 优先尝试财联社公开电报 JSON（中文 A 股最快）
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(sources[2].url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
        },
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as {
          data?: { roll_data?: Array<{ title?: string; content?: string; ctime?: number; shareurl?: string }> };
        };
        const rows = json?.data?.roll_data ?? [];
        for (const r of rows.slice(0, 8)) {
          const title = (r.title || r.content || '').replace(/\s+/g, ' ').trim().slice(0, 80);
          if (!title) continue;
          const { sentiment, impactScore } = scoreTitle(title);
          collected.push({
            title,
            source: '财联社电报',
            pubDate: r.ctime ? new Date(r.ctime * 1000).toISOString() : new Date().toISOString(),
            link: r.shareurl || 'https://www.cls.cn/telegraph',
            sentiment,
            impactScore
          });
        }
      }
    } catch {
      // 忽略，走 RSS 兜底
    }

    if (collected.length < 4) {
      for (const s of sources.slice(0, 2)) {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 4500);
          const res = await fetch(s.url, { signal: ctrl.signal });
          clearTimeout(timer);
          if (res.ok) {
            const xml = await res.text();
            collected.push(...parseRssItems(xml, s.name));
          }
        } catch {
          // ignore
        }
      }
    }

    const items =
      collected.length > 0
        ? collected.slice(0, 8)
        : [
            {
              title: 'A股两市维持结构性轮动，建议紧跟均线多头与量价共振标的',
              source: '市场观察',
              pubDate: new Date().toISOString(),
              link: 'https://quote.eastmoney.com/',
              sentiment: 'NEUTRAL' as const,
              impactScore: 0
            },
            {
              title: '注意 T+1 交易纪律与板块涨跌停幅度，分批低吸严控回撤',
              source: '风控提示',
              pubDate: new Date().toISOString(),
              link: 'https://quote.eastmoney.com/',
              sentiment: 'NEUTRAL' as const,
              impactScore: 0
            }
          ];

    this.newsCache = { items, ts: now };
    return items;
  }

  public async getOverview(): Promise<MarketOverview> {
    const now = Date.now();
    const [indices, newsItems] = await Promise.all([
      this.feed.getMajorIndices(),
      this.fetchNews()
    ]);
    const breadth = await this.feed.getMarketBreadth(indices);

    // 计算大盘情绪温度（0..100）
    const total = Math.max(1, breadth.upCount + breadth.downCount);
    const upRatio = breadth.upCount / total; // 0..1
    const avgIdxPct = indices.reduce((s, x) => s + x.changePct, 0) / Math.max(1, indices.length);
    const amountBonus = breadth.totalAmountYi >= 15000 ? 10 : breadth.totalAmountYi >= 10000 ? 5 : -4;
    const rawScore = 50 + (upRatio - 0.5) * 65 + avgIdxPct * 8 + amountBonus;
    const score = Math.max(5, Math.min(96, Math.round(rawScore)));

    const labelCn =
      score >= 76
        ? '情绪过热 · 谨防追高'
        : score >= 60
          ? '多头活跃 · 顺势做多'
          : score >= 44
            ? '震荡分歧 · 精选低吸'
            : score >= 28
              ? '偏弱谨慎 · 轻仓防守'
              : '情绪冰点 · 耐心等右侧';

    // 新闻情绪分
    const impactSum = newsItems.reduce((s, n) => s + n.impactScore, 0);
    const newsScore = Math.max(10, Math.min(90, 50 + impactSum * 6));
    const newsSentiment =
      newsScore >= 58 ? 'BULLISH' : newsScore <= 42 ? 'BEARISH' : 'NEUTRAL';
    const newsSummaryCn =
      newsSentiment === 'BULLISH'
        ? '今日盘面资讯偏暖，资金活跃度较高'
        : newsSentiment === 'BEARISH'
          ? '消息面偏谨慎，注意规避高位回撤'
          : '消息面中性偏稳，以结构性个股行情为主';

    const sh = indices.find((i) => i.code === '000001');
    const oneLinerCn = `上证 ${sh ? sh.last.toFixed(2) : '--'}（${
      sh ? (sh.changePct >= 0 ? '+' : '') + sh.changePct.toFixed(2) + '%' : '--'
    }）· 全市场涨 ${breadth.upCount} 家 / 跌 ${breadth.downCount} 家 · 两市成交约 ${
      breadth.totalAmountYi
    } 亿，当前属于「${labelCn.split(' · ')[0]}」环境。`;

    return {
      sentiment: {
        score,
        labelCn,
        upCount: breadth.upCount,
        downCount: breadth.downCount,
        flatCount: breadth.flatCount,
        limitUpCount: breadth.limitUpCount,
        limitDownCount: breadth.limitDownCount,
        totalAmountYi: breadth.totalAmountYi,
        updatedAt: now
      },
      indices,
      news: {
        score: newsScore,
        sentiment: newsSentiment,
        summaryCn: newsSummaryCn,
        items: newsItems,
        updatedAt: now
      },
      oneLinerCn,
      updatedAt: now
    };
  }
}
