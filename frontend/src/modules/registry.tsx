import type { ModuleInfo, PluginView } from '../types';
import { MarketDashboard } from './MarketDashboard';

function FxView({ info }: { info: ModuleInfo }) { return <MarketDashboard info={info} kind="fx" />; }
function CryptoView({ info }: { info: ModuleInfo }) { return <MarketDashboard info={info} kind="crypto" />; }

// Match each id to a module registered in backend/src/modules/index.ts.
export const views: PluginView[] = [
  { id: 'fx', component: FxView },
  { id: 'crypto', component: CryptoView },
];
