import { render, screen, waitFor, within, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import fixture from './test/fixtures.json';
import { Chart, Delta, ModeBadge } from './components/Common';
import { api, errorText, formatNumber, getToken, setToken } from './api';

type Fixture = typeof fixture;
let data: Fixture;
let history: Record<string, any[]>;
let failures: Record<string, string>;
let requests: { path: string; method: string; body: any }[];

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  data = structuredClone(fixture);
  history = { fx: [], crypto: [] };
  failures = {};
  requests = [];
  window.location.hash = '';
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ path, method, body });
    const url = new URL(path, 'http://localhost');
    const p = url.pathname;
    for (const [prefix, error] of Object.entries(failures)) {
      if (path.startsWith(prefix)) return json({ error }, 500);
    }
    if (p === '/api/auth/demo') return json({ enabled: true, email: 'demo@example.com', password: 'FxDemo12345!' });
    if (p === '/api/auth/login') {
      if (body.password !== 'FxDemo12345!') return json({ error: 'Invalid email or password' }, 401);
      return json(data.session);
    }
    if (p === '/api/auth/register') return json({ ...data.session, user: { ...data.session.user, name: body.name } });
    if (p === '/api/auth/me') return json({ user: data.session.user });
    if (p === '/api/modules') return json(data.modules);
    if (p === '/api/modules/fx/overview') {
      const base = url.searchParams.get('base') ?? 'USD';
      return json({ ...data.fx, base, rates: data.fx.rates });
    }
    if (p === '/api/modules/crypto/overview') return json(data.crypto);
    if (p === '/api/modules/fx/convert') {
      return json({ amount: body.amount, from: body.from, to: body.to, rate: 90, result: body.amount * 90, asOf: data.fx.asOf });
    }
    const watch = p.match(/^\/api\/modules\/(fx|crypto)\/watchlist\/(.+)$/);
    if (watch) {
      const module = data[watch[1] as 'fx' | 'crypto'];
      module.watchlist = module.watchlist.filter((s) => s !== watch[2]);
      if (body.enabled) module.watchlist.push(watch[2]);
      return json({ symbols: module.watchlist });
    }
    const insight = p.match(/^\/api\/modules\/(fx|crypto)\/(ask|insights)$/);
    if (insight) {
      const list = history[insight[1]];
      if (insight[2] === 'insights') return json({ insights: list });
      const item = {
        id: String(list.length + 1), question: body.question ?? 'Market summary',
        answer: 'Market analysis result ' + (list.length + 1),
        mode: list.length === 0 ? 'mock' : list.length === 1 ? 'bedrock' : 'fallback',
        createdAt: '2027-01-01T00:00:00Z',
      };
      list.unshift(item);
      return json(item);
    }
    return json({ error: 'not found' }, 404);
  }));
});

async function demoLogin() {
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Use demo account' }));
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByTestId('fx-detail');
  return user;
}

describe('authentication', () => {
  it('shows login errors, signs in with demo account and signs out', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(screen.getByLabelText('Email'), 'demo@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    await user.click(await screen.findByRole('button', { name: 'Use demo account' }));
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Currency Exchange' });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(getToken()).toBeNull();
  });

  it('creates an account', async () => {
    failures['/api/auth/demo'] = 'Unavailable';
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Create an account' }));
    await user.click(screen.getByRole('button', { name: 'Sign in instead' }));
    await user.click(screen.getByRole('button', { name: 'Create an account' }));
    await user.type(screen.getByLabelText('Name'), 'Alice');
    await user.type(screen.getByLabelText('Email'), 'alice@example.com');
    await user.type(screen.getByLabelText('Password'), 'Password123!');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(requests.find((r) => r.path === '/api/auth/register')?.body).toEqual({
      name: 'Alice', email: 'alice@example.com', password: 'Password123!',
    });
  });

  it('restores sessions and handles expiration', async () => {
    setToken(data.session.token);
    render(<App />);
    await screen.findByTestId('fx-detail');
    act(() => { window.dispatchEvent(new Event('session-expired')); });
    expect(await screen.findByRole('alert')).toHaveTextContent('session has expired');
  });

  it('drops an invalid saved session', async () => {
    setToken('expired');
    failures['/api/auth/me'] = 'Invalid';
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(getToken()).toBeNull();
  });

  it('reports module loading errors', async () => {
    setToken(data.session.token);
    failures['/api/modules'] = 'Modules unavailable';
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Modules unavailable');
  });

  it('shows a message for an unregistered view', async () => {
    setToken(data.session.token);
    data.modules.modules = [{ id: 'other', title: 'Other', description: 'Other module' }];
    render(<App />);
    expect(await screen.findByText('No dashboard view is registered for this module.')).toBeInTheDocument();
  });
});

describe('market dashboards', () => {
  it('selects currencies, converts and saves watchlists', async () => {
    const user = await demoLogin();
    await user.click(within(screen.getByTestId('asset-GBP')).getByRole('button', { name: /GBP British Pound/ }));
    expect(screen.getByRole('img', { name: 'USD / GBP history' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Convert' }));
    expect(await screen.findByTestId('conversion-result')).toHaveTextContent('9,000.00 INR');
    await user.click(screen.getByRole('button', { name: 'Swap currencies' }));
    expect(screen.getByLabelText('From')).toHaveValue('INR');
    await user.selectOptions(screen.getByLabelText('To'), 'EUR');
    await user.selectOptions(screen.getByLabelText('From'), 'GBP');
    await user.clear(screen.getByLabelText('Amount'));
    await user.type(screen.getByLabelText('Amount'), '2');
    failures['/api/modules/fx/convert'] = 'Conversion failed';
    await user.click(screen.getByRole('button', { name: 'Convert' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Conversion failed');
    delete failures['/api/modules/fx/convert'];

    const amount = screen.getByLabelText('Amount');
    fireEvent.change(amount, { target: { value: '-1' } });
    fireEvent.submit(amount.closest('form')!);
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an amount of zero or more');

    await user.click(screen.getByRole('button', { name: 'Watch CAD' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Watch CAD' })).toHaveAttribute('aria-pressed', 'true'));
    await user.click(screen.getByRole('button', { name: 'Watch CAD' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Watch CAD' })).toHaveAttribute('aria-pressed', 'false'));
    await user.click(screen.getByLabelText('Watchlist only'));
    expect(screen.queryByTestId('asset-CAD')).not.toBeInTheDocument();

    failures['/api/modules/fx/watchlist'] = 'Watchlist failed';
    await user.click(screen.getByRole('button', { name: 'Watch EUR' }));
    expect(await screen.findByText('Watchlist failed')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search assets'), 'nothing');
    expect(screen.getByText('No assets match your filters.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Search assets'));
    for (const sort of ['gainers', 'losers', 'volatility', 'default']) {
      await user.selectOptions(screen.getByLabelText('Sort by'), sort);
    }

    await user.click(screen.getByRole('button', { name: '7D' }));
    await screen.findByTestId('fx-detail');
    await user.selectOptions(screen.getByLabelText('Base currency'), 'EUR');
    await waitFor(() => expect(requests.some((r) => r.path.includes('days=7&base=EUR'))).toBe(true));
  });

  it('opens crypto market, asks analyst and restores saved answers', async () => {
    const user = await demoLogin();
    await user.click(screen.getByRole('link', { name: 'Crypto Markets' }));
    await screen.findByTestId('crypto-detail');
    await user.click(within(screen.getByTestId('asset-ETH')).getByRole('button', { name: /ETH Ethereum/ }));
    expect(screen.getByRole('img', { name: 'Ethereum history' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ask analyst' }));
    expect(await screen.findByTestId('latest-answer')).toHaveTextContent('Offline analyst');
    const sent = requests.find((r) => r.path.startsWith('/api/modules/crypto/ask'))!;
    expect(sent.path).toContain('symbol=ETH');
    expect(sent.body).toEqual({ days: 30 });

    await user.type(screen.getByLabelText('Your question'), 'What is the risk?');
    await user.click(screen.getByRole('button', { name: 'Ask analyst' }));
    expect(await screen.findByText('Amazon Bedrock')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ask analyst' }));
    expect(await screen.findByText('Calculated summary · AI unavailable')).toBeInTheDocument();

    failures['/api/modules/crypto/ask'] = 'Analyst unavailable';
    await user.click(screen.getByRole('button', { name: 'Ask analyst' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Analyst unavailable');

    await user.click(screen.getByRole('link', { name: 'Currency Exchange' }));
    await screen.findByTestId('fx-detail');
    act(() => {
      window.location.hash = '#crypto';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await screen.findByTestId('crypto-detail');
    expect(await screen.findByTestId('latest-answer')).toHaveTextContent('Market analysis result 3');
  });

  it('shows dashboard and insight history errors', async () => {
    failures['/api/modules/crypto/overview'] = 'Crypto unavailable';
    failures['/api/modules/fx/insights'] = 'History unavailable';
    const user = await demoLogin();
    expect(await screen.findByText('History unavailable')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Crypto Markets' }));
    expect(await screen.findByText('Crypto unavailable')).toBeInTheDocument();
  });

  it.each([
    [90, 'Very high volatility'],
    [60, 'High volatility'],
    [30, 'Moderate volatility'],
    [10, 'Lower volatility'],
  ])('classifies volatility %s', async (volatility, label) => {
    data.crypto.coins[0].volatilityPercent = volatility as number;
    window.location.hash = '#crypto';
    setToken(data.session.token);
    render(<App />);
    expect(await screen.findByText(label as string)).toBeInTheDocument();
  });
});

describe('shared UI and API helpers', () => {
  it('renders changes, modes and empty charts', () => {
    render(<>
      <Delta value={1} /><Delta value={-1} /><Delta value={0} />
      <ModeBadge mode="live" asOf="today" source="test" />
      <ModeBadge mode="fallback" asOf="today" source="test" />
      <Chart points={[]} label="empty" />
      <Chart points={[{ date: 'a', value: 2 }, { date: 'b', value: 1 }]} label="down" />
      <Chart points={[{ date: 'a', value: 1 }, { date: 'b', value: 1 }]} label="flat" />
    </>);
    expect(screen.getByText('+1.00%')).toHaveClass('up');
    expect(screen.getByText('-1.00%')).toHaveClass('down');
    expect(screen.getByText('Live data')).toBeInTheDocument();
    expect(screen.getByText('Recorded fallback')).toBeInTheDocument();
    expect(screen.getByText('Not enough history to draw a chart.')).toBeInTheDocument();
  });

  it('handles expired API sessions and generic errors', async () => {
    const expired = vi.fn();
    window.addEventListener('session-expired', expired);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));
    await expect(api('/api/modules')).rejects.toThrow('Request failed (401)');
    expect(expired).toHaveBeenCalledTimes(1);
    await expect(api('/api/auth/login', 'POST', {})).rejects.toThrow();
    expect(expired).toHaveBeenCalledTimes(1);
    window.removeEventListener('session-expired', expired);
    expect(errorText('x')).toBe('Something went wrong');
    expect(formatNumber(0)).toBe('0.00');
    expect(formatNumber(0.125)).toContain('0.1250');
    expect(formatNumber(1234.5)).toBe('1,234.50');
  });
});
