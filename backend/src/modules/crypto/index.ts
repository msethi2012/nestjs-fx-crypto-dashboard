import { COINS, change, coin, daysParam, round, seriesStats, type Coin } from '../../domain/market';
import { watchlistRoutes, type ModuleContext, type PluginModule } from '../registry';

const defaultWatchlist = ['BTC', 'ETH', 'SOL'];

async function coinView(ctx: ModuleContext, symbol: Coin, days: number) {
  const source = await ctx.market.coin(symbol);
  const points = source.data.points.slice(-days);
  const s = source.data.stats;
  return {
    symbol,
    name: COINS[symbol],
    price: s.last,
    dailyChangePercent: change(s.open, s.last),
    high24h: s.high,
    low24h: s.low,
    volume24h: s.volume,
    volumeUsd24h: round(s.volume * s.last, 2),
    ...seriesStats(points, 365),
    points,
    mode: source.mode,
    source: source.source,
    asOf: points[points.length - 1].date,
    recordedAt: source.recordedAt,
  };
}

export const cryptoModule: PluginModule = {
  id: 'crypto',
  title: 'Crypto Markets',
  description: 'Track cryptocurrency prices, volatility and drawdowns with AI analysis.',
  routes(ctx) {
    return [
      {
        method: 'GET',
        path: 'overview',
        async handler({ user, query }) {
          const days = daysParam(query.days);
          const coins = await Promise.all((Object.keys(COINS) as Coin[]).map((c) => coinView(ctx, c, days)));
          const modes = new Set(coins.map((c) => c.mode));
          return {
            coins,
            mode: modes.has('fallback') ? 'fallback' : coins[0].mode,
            source: 'Coinbase Exchange',
            asOf: coins.map((c) => c.asOf).sort().at(-1),
            watchlist: (await ctx.repo.getWatchlist(user.id, 'crypto')) ?? [...defaultWatchlist],
          };
        },
      },
      {
        method: 'GET',
        path: 'coins/:symbol',
        handler: async ({ params, query }) => coinView(ctx, coin(params.symbol), daysParam(query.days)),
      },
      {
        method: 'POST',
        path: 'ask',
        handler: async ({ user, body, query }) => {
          const selected = query.symbol === undefined ? null : coin(query.symbol);
          return ctx.ai.ask(user.id, body, async (days) => {
            const watchlist = (await ctx.repo.getWatchlist(user.id, 'crypto')) ?? defaultWatchlist;
            const symbols = selected ? [selected] : ((watchlist.length ? watchlist : Object.keys(COINS)) as Coin[]);
            const coins = await Promise.all(symbols.map((c) => coinView(ctx, c, days)));
            const modes = new Set(coins.map((c) => c.mode));
            return {
              module: 'crypto',
              asOf: coins.map((c) => c.asOf).sort().at(-1)!,
              dataMode: modes.has('fallback') ? 'fallback' : coins[0].mode,
              days,
              assets: coins.map((c) => ({
                symbol: c.symbol,
                name: c.name,
                value: c.price,
                unit: 'USD',
                changePercent: c.changePercent,
                volatilityPercent: c.volatilityPercent,
                maxDrawdownPercent: c.maxDrawdownPercent,
                trend: c.trend,
              })),
            };
          });
        },
      },
      {
        method: 'GET',
        path: 'insights',
        handler: async ({ user }) => ({ insights: await ctx.repo.listInsights(user.id, 'crypto', 10) }),
      },
      ...watchlistRoutes('crypto', ctx, Object.keys(COINS), defaultWatchlist),
    ];
  },
};
