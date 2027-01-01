import { z } from 'zod';
import { validate } from '../../application/auth';
import {
  CURRENCIES, change, currency, daysParam, fxSeries, latestFx, round, seriesStats, type Currency,
} from '../../domain/market';
import { watchlistRoutes, type PluginModule } from '../registry';

const foreign = (Object.keys(CURRENCIES) as Currency[]).filter((c) => c !== 'USD');

export const fxModule: PluginModule = {
  id: 'fx',
  title: 'Currency Exchange',
  description: 'Compare exchange rates, review currency trends and convert amounts.',
  routes(ctx) {
    return [
      {
        method: 'GET',
        path: 'overview',
        async handler({ user, query }) {
          const base = currency(query.base ?? 'USD');
          const days = daysParam(query.days);
          const source = await ctx.market.fx();
          const latest = latestFx(source.data);
          const dates = Object.keys(source.data.rates).sort();
          const previous = source.data.rates[dates[dates.length - 2] ?? dates[dates.length - 1]];
          const rates = (Object.keys(CURRENCIES) as Currency[])
            .filter((c) => c !== base)
            .map((c) => {
              const value = latest.rates[c] / latest.rates[base];
              const prev = previous[c] / previous[base];
              const points = fxSeries(source.data, base, c, days);
              return {
                symbol: c,
                name: CURRENCIES[c],
                rate: round(value, 8),
                dailyChangePercent: change(prev, value),
                ...seriesStats(points, 252),
                points,
              };
            });
          return {
            base,
            asOf: latest.date,
            source: source.source,
            mode: source.mode,
            recordedAt: source.recordedAt,
            currencies: CURRENCIES,
            watchlist: (await ctx.repo.getWatchlist(user.id, 'fx')) ?? ['EUR', 'GBP', 'INR', 'JPY'],
            rates,
          };
        },
      },
      {
        method: 'POST',
        path: 'convert',
        async handler({ body }) {
          const input = validate(z.object({
            amount: z.number().finite().min(0).max(1_000_000_000_000),
            from: z.string(),
            to: z.string(),
          }), body);
          const from = currency(input.from);
          const to = currency(input.to);
          const source = await ctx.market.fx();
          const latest = latestFx(source.data);
          const rate = latest.rates[to] / latest.rates[from];
          return {
            amount: input.amount,
            from,
            to,
            rate: round(rate, 8),
            result: round(input.amount * rate, 2),
            asOf: latest.date,
            mode: source.mode,
          };
        },
      },
      {
        method: 'POST',
        path: 'ask',
        async handler({ user, body, query }) {
          const base = currency(query.base ?? 'USD');
          return ctx.ai.ask(user.id, body, async (days) => {
            const source = await ctx.market.fx();
            const latest = latestFx(source.data);
            const watchlist = (await ctx.repo.getWatchlist(user.id, 'fx')) ?? ['EUR', 'GBP', 'INR', 'JPY'];
            const selected = (watchlist.length ? watchlist : foreign).filter((c) => c !== base) as Currency[];
            return {
              module: 'fx',
              asOf: latest.date,
              dataMode: source.mode,
              days,
              assets: selected.map((c) => {
                const stats = seriesStats(fxSeries(source.data, base, c, days), 252);
                return {
                  symbol: base + '/' + c,
                  name: CURRENCIES[c],
                  value: round(latest.rates[c] / latest.rates[base], 8),
                  unit: c,
                  ...stats,
                };
              }),
            };
          });
        },
      },
      {
        method: 'GET',
        path: 'insights',
        handler: async ({ user }) => ({ insights: await ctx.repo.listInsights(user.id, 'fx', 10) }),
      },
      ...watchlistRoutes('fx', ctx, Object.keys(CURRENCIES), ['EUR', 'GBP', 'INR', 'JPY']),
    ];
  },
};
