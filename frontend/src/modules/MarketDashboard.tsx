import { useState } from 'react';
import { api, errorText, formatNumber } from '../api';
import { Chart, Delta, InsightPanel, ModeBadge, Period } from '../components/Common';
import { useOverview } from '../components/useOverview';
import type { CryptoOverview, FxOverview, ModuleInfo, Point, Stats } from '../types';
import { Converter } from './Converter';

interface Asset extends Stats {
  symbol: string;
  name: string;
  value: number;
  dailyChangePercent: number;
  points: Point[];
  extra: string;
}

interface ViewData {
  assets: Asset[];
  title: (a: Asset) => string;
  mode: string;
  source: string;
  asOf: string;
  watchlist: string[];
}

function normalize(kind: 'fx' | 'crypto', data: FxOverview | CryptoOverview): ViewData {
  if (kind === 'fx') {
    const d = data as FxOverview;
    return {
      ...d,
      title: (a) => d.base + ' / ' + a.symbol,
      assets: d.rates.map((r) => ({ ...r, value: r.rate, extra: r.maxDrawdownPercent.toFixed(2) + '%' })),
    };
  }
  const d = data as CryptoOverview;
  return {
    ...d,
    title: (a) => a.name,
    assets: d.coins.map((c) => ({
      ...c, value: c.price, extra: 'USD ' + (c.volumeUsd24h / 1_000_000).toFixed(1) + 'M',
    })),
  };
}

export function MarketDashboard({ info, kind }: { info: ModuleInfo; kind: 'fx' | 'crypto' }) {
  const [base, setBase] = useState('USD');
  const [days, setDays] = useState(30);
  const [selected, setSelected] = useState(kind === 'fx' ? 'EUR' : 'BTC');
  const [onlySaved, setOnlySaved] = useState(false);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('default');
  const [watchError, setWatchError] = useState('');
  const path = '/api/modules/' + kind;
  const { data: raw, setData, error, loading } = useOverview<FxOverview | CryptoOverview>(
    path + '/overview?days=' + days + (kind === 'fx' ? '&base=' + base : ''),
  );
  const data = raw ? normalize(kind, raw) : null;
  const current = data?.assets.find((a) => a.symbol === selected) ?? data?.assets[0];

  async function toggle(symbol: string) {
    if (!data) return;
    setWatchError('');
    try {
      const enabled = !data.watchlist.includes(symbol);
      const result = await api<{ symbols: string[] }>(path + '/watchlist/' + symbol, 'PUT', { enabled });
      setData((d) => d ? { ...d, watchlist: result.symbols } : d);
    } catch (e) { setWatchError(errorText(e)); }
  }

  const visible = data ? data.assets.filter((a) =>
    (!onlySaved || data.watchlist.includes(a.symbol)) &&
    (a.symbol + ' ' + a.name).toLowerCase().includes(search.trim().toLowerCase())) : [];
  if (sort === 'gainers') visible.sort((a, b) => b.changePercent - a.changePercent);
  if (sort === 'losers') visible.sort((a, b) => a.changePercent - b.changePercent);
  if (sort === 'volatility') visible.sort((a, b) => b.volatilityPercent - a.volatilityPercent);

  const currencyOptions = raw && 'currencies' in raw ? Object.keys(raw.currencies) : [base];
  const price = (n: number) => (kind === 'crypto' ? 'USD ' : '') + formatNumber(n);
  const cryptoDetail = kind === 'crypto' && raw && current
    ? (raw as CryptoOverview).coins.find((c) => c.symbol === current.symbol)
    : undefined;

  return <>
    <header className="page-heading">
      <div><span className="eyebrow">{kind === 'fx' ? 'FOREIGN EXCHANGE' : 'DIGITAL ASSETS'}</span><h1>{info.title}</h1><p className="muted">{info.description}</p></div>
      <div className="controls">
        {kind === 'fx' && <label className="inline-label">Base currency
          <select aria-label="Base currency" value={base} onChange={(e) => setBase(e.target.value)}>
            {currencyOptions.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>}
        <Period value={days} onChange={setDays} />
      </div>
    </header>
    {error && <div className="error" role="alert">{error}</div>}
    {loading && <p className="muted">Loading market data…</p>}
    {data && current && !loading && <>
      <ModeBadge mode={data.mode} asOf={data.asOf} source={data.source} />
      <div className="main-grid">
        <div className="stack">
          <section className="card" data-testid={kind + '-detail'}>
            <div className="card-heading">
              <div><span className="eyebrow">{kind === 'fx' ? current.name.toUpperCase() : current.symbol + ' / USD'}</span><h2>{data.title(current)}</h2></div>
              <div className="right">
                <div className="big-number">{price(current.value)}</div>
                <Delta value={current.changePercent} /><span className="muted small"> over {days} days</span>
              </div>
            </div>
            <Chart points={current.points} label={data.title(current) + ' history'} />
            <dl className="metrics">
              <div><dt>Period high</dt><dd>{formatNumber(current.high)}</dd></div>
              <div><dt>Period low</dt><dd>{formatNumber(current.low)}</dd></div>
              <div><dt>7-period average</dt><dd>{formatNumber(current.average7)}</dd></div>
              <div><dt>Annualized volatility</dt><dd>{current.volatilityPercent.toFixed(2)}%</dd></div>
            </dl>
          </section>
          <section className="card">
            <div className="card-heading wrap">
              <h2>{kind === 'fx' ? 'Exchange rates' : 'Market overview'}</h2>
              <label className="checkbox"><input type="checkbox" checked={onlySaved} onChange={(e) => setOnlySaved(e.target.checked)} /> Watchlist only</label>
            </div>
            <div className="table-controls">
              <input aria-label="Search assets" type="search" placeholder={kind === 'fx' ? 'Search currencies…' : 'Search cryptocurrencies…'} value={search} onChange={(e) => setSearch(e.target.value)} />
              <label className="inline-label">Sort by
                <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="default">Default</option>
                  <option value="gainers">Best performance</option>
                  <option value="losers">Worst performance</option>
                  <option value="volatility">Highest volatility</option>
                </select>
              </label>
            </div>
            {watchError && <div className="error" role="alert">{watchError}</div>}
            <div className="table-wrap"><table>
              <thead><tr><th aria-label="Watchlist"></th><th>{kind === 'fx' ? 'Currency' : 'Asset'}</th><th>{kind === 'fx' ? 'Rate' : 'Price'}</th><th>Daily</th><th>{days} days</th><th>{kind === 'fx' ? 'Max drawdown' : '24h volume'}</th></tr></thead>
              <tbody>
                {visible.map((a) => {
                  const saved = data.watchlist.includes(a.symbol);
                  return <tr key={a.symbol} data-testid={'asset-' + a.symbol} className={a.symbol === current.symbol ? 'active-row' : ''}>
                    <td><button className={'star ' + (saved ? 'saved' : '')} aria-label={'Watch ' + a.symbol} aria-pressed={saved} onClick={() => toggle(a.symbol)}>{saved ? '★' : '☆'}</button></td>
                    <td><button className="asset-button" aria-label={a.symbol + ' ' + a.name} onClick={() => setSelected(a.symbol)}><strong>{a.symbol}</strong><span>{a.name}</span></button></td>
                    <td className="numeric">{price(a.value)}</td>
                    <td><Delta value={a.dailyChangePercent} /></td>
                    <td><Delta value={a.changePercent} /></td>
                    <td className="numeric">{a.extra}</td>
                  </tr>;
                })}
                {visible.length === 0 && <tr><td colSpan={6} className="muted">No assets match your filters.</td></tr>}
              </tbody>
            </table></div>
          </section>
        </div>
        <aside className="stack">
          {kind === 'fx' ? <Converter currencies={currencyOptions} /> : cryptoDetail && <section className="card risk-card">
            <span className="eyebrow">RISK SNAPSHOT</span>
            <h2>{cryptoDetail.name} risk</h2>
            <p className="risk-level">{cryptoDetail.volatilityPercent >= 80 ? 'Very high volatility' : cryptoDetail.volatilityPercent >= 50 ? 'High volatility' : cryptoDetail.volatilityPercent >= 25 ? 'Moderate volatility' : 'Lower volatility'}</p>
            <dl className="risk-list">
              <div><dt>Trend</dt><dd>{cryptoDetail.trend}</dd></div>
              <div><dt>Maximum drawdown</dt><dd>{cryptoDetail.maxDrawdownPercent.toFixed(2)}%</dd></div>
              <div><dt>24h high</dt><dd>{price(cryptoDetail.high24h)}</dd></div>
              <div><dt>24h low</dt><dd>{price(cryptoDetail.low24h)}</dd></div>
            </dl>
            <p className="muted small">Historical volatility is calculated from daily returns and does not predict future prices.</p>
          </section>}
          <InsightPanel
            module={kind}
            days={days}
            context={kind === 'fx' ? 'base=' + base : 'symbol=' + current.symbol}
            contextLabel={kind === 'fx'
              ? 'Analyzes your saved currencies against ' + base + ' over ' + days + ' days.'
              : 'Analyzes ' + current.name + ' over ' + days + ' days.'}
          />
        </aside>
      </div>
    </>}
  </>;
}
