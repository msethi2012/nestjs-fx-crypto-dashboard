import { useEffect, useState, type FormEvent } from 'react';
import { api, errorText, formatNumber } from '../api';
import type { Insight, Point } from '../types';

export function Delta({ value }: { value: number }) {
  return <span className={value > 0 ? 'delta up' : value < 0 ? 'delta down' : 'delta'}>
    {value > 0 ? '+' : ''}{value.toFixed(2)}%
  </span>;
}

export function ModeBadge({ mode, asOf, source }: { mode: string; asOf: string; source: string }) {
  return <div className="source-line" data-testid="data-source">
    <span className={'status status-' + mode}>{mode === 'live' ? 'Live data' : mode === 'fallback' ? 'Recorded fallback' : 'Offline demo data'}</span>
    <span>{source} · as of {asOf}</span>
  </div>;
}

export function Chart({ points, label }: { points: Point[]; label: string }) {
  if (points.length < 2) return <p className="muted">Not enough history to draw a chart.</p>;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const left = 12, right = 788, top = 18, bottom = 210;
  const coords = points.map((p, i) => [
    left + (i / (points.length - 1)) * (right - left),
    bottom - ((p.value - min) / range) * (bottom - top),
  ]);
  const line = coords.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
  const rising = values[values.length - 1] >= values[0];
  const color = rising ? '#087f6b' : '#c4493d';
  return <div>
    <svg className="chart" viewBox="0 0 800 225" role="img" aria-label={label} preserveAspectRatio="none">
      <defs>
        <linearGradient id="chart-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity=".22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[18, 82, 146, 210].map((y) => <line key={y} x1={left} x2={right} y1={y} y2={y} stroke="#e8ece7" strokeDasharray="4 5" />)}
      <polygon points={left + ',' + bottom + ' ' + line + ' ' + right + ',' + bottom} fill="url(#chart-fill)" />
      <polyline points={line} fill="none" stroke={color} strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
    <div className="chart-axis"><span>{points[0].date}</span><span>{formatNumber(min)} – {formatNumber(max)}</span><span>{points[points.length - 1].date}</span></div>
  </div>;
}

export function Period({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return <div className="segmented" role="group" aria-label="Time period">
    {[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={value === d} className={value === d ? 'selected' : ''} onClick={() => onChange(d)}>{d}D</button>)}
  </div>;
}

export function InsightPanel({ module, context = '', contextLabel, days = 30 }: { module: string; context?: string; contextLabel: string; days?: number }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<Insight[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const path = '/api/modules/' + module;

  useEffect(() => {
    let active = true;
    api<{ insights: Insight[] }>(path + '/insights')
      .then((d) => { if (active) setHistory(d.insights); })
      .catch((e) => { if (active) setError(errorText(e)); });
    return () => { active = false; };
  }, [path]);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = question.trim() ? { question: question.trim(), days } : { days };
      const answer = await api<Insight>(path + '/ask' + (context ? '?' + context : ''), 'POST', body);
      setHistory((h) => [answer, ...h].slice(0, 10));
      setQuestion('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return <section className="card ai-card" aria-label="AI analyst">
    <div className="card-heading">
      <div><span className="eyebrow">AI ANALYST</span><h2>Ask about the market</h2></div>
      <span className="spark" aria-hidden="true">✦</span>
    </div>
    <p className="muted small">{contextLabel}</p>
    <form onSubmit={submit} className="ask-form">
      <label htmlFor={'question-' + module}>Your question</label>
      <textarea id={'question-' + module} rows={3} maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="What are the main trends and risks?" />
      <button className="primary" disabled={busy}>{busy ? 'Analyzing…' : 'Ask analyst'}</button>
    </form>
    {error && <div className="error" role="alert">{error}</div>}
    <div className="answers" aria-live="polite">
      {history.length === 0 && <p className="muted small">Your answers will be saved here.</p>}
      {history.map((item, i) => {
        const content = <>
          <p className="answer">{item.answer}</p>
          <span className="muted small">{item.mode === 'bedrock' ? 'Amazon Bedrock' : item.mode === 'fallback' ? 'Calculated summary · AI unavailable' : 'Offline analyst'}</span>
        </>;
        return i === 0
          ? <article key={item.id} className="answer-box" data-testid="latest-answer"><h3>{item.question}</h3>{content}</article>
          : <details key={item.id} className="answer-box"><summary>{item.question}</summary>{content}</details>;
      })}
    </div>
  </section>;
}
