import { useState, type FormEvent } from 'react';
import { api, errorText, formatNumber } from '../api';

interface Conversion { amount: number; from: string; to: string; rate: number; result: number; asOf: string }

export function Converter({ currencies }: { currencies: string[] }) {
  const [amount, setAmount] = useState('100');
  const [from, setFrom] = useState('USD');
  const [to, setTo] = useState('INR');
  const [result, setResult] = useState<Conversion | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function convert(e: FormEvent) {
    e.preventDefault();
    setError('');
    setResult(null);
    if (amount.trim() === '' || !Number.isFinite(Number(amount)) || Number(amount) < 0) {
      setError('Enter an amount of zero or more.');
      return;
    }
    setBusy(true);
    try {
      setResult(await api<Conversion>('/api/modules/fx/convert', 'POST', { amount: Number(amount), from, to }));
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  return <section className="card">
    <span className="eyebrow">CONVERTER</span><h2>Convert currency</h2>
    <form onSubmit={convert} className="form">
      <label>Amount<input aria-label="Amount" type="number" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
      <div className="convert-row">
        <label>From<select aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)}>{currencies.map((c) => <option key={c}>{c}</option>)}</select></label>
        <button type="button" className="secondary swap" aria-label="Swap currencies" onClick={() => { setFrom(to); setTo(from); setResult(null); }}>⇄</button>
        <label>To<select aria-label="To" value={to} onChange={(e) => setTo(e.target.value)}>{currencies.map((c) => <option key={c}>{c}</option>)}</select></label>
      </div>
      <button className="primary" disabled={busy}>{busy ? 'Converting…' : 'Convert'}</button>
    </form>
    {error && <div className="error" role="alert">{error}</div>}
    {result && <div className="conversion" data-testid="conversion-result">
      <strong>{result.result.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {result.to}</strong>
      <span className="muted small">1 {result.from} = {formatNumber(result.rate)} {result.to} · {result.asOf}</span>
    </div>}
  </section>;
}
