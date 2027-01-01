import type { ComponentType } from 'react';

export interface User { id: string; email: string; name: string }
export interface Session { token: string; user: User }
export interface ModuleInfo { id: string; title: string; description: string }
export interface PluginView { id: string; component: ComponentType<{ info: ModuleInfo }> }
export interface Point { date: string; value: number }

export interface Stats {
  changePercent: number;
  high: number;
  low: number;
  average7: number;
  volatilityPercent: number;
  maxDrawdownPercent: number;
  trend: string;
}
export interface FxRate extends Stats {
  symbol: string; name: string; rate: number; dailyChangePercent: number; points: Point[];
}
export interface FxOverview {
  base: string; asOf: string; source: string; mode: string; recordedAt?: string;
  currencies: Record<string, string>; watchlist: string[]; rates: FxRate[];
}
export interface Coin extends Stats {
  symbol: string; name: string; price: number; dailyChangePercent: number;
  high24h: number; low24h: number; volume24h: number; volumeUsd24h: number;
  points: Point[]; asOf: string; mode: string; source: string;
}
export interface CryptoOverview {
  coins: Coin[]; mode: string; source: string; asOf: string; watchlist: string[];
}
export interface Insight {
  id: string; question: string; answer: string; mode: string; createdAt: string;
}
