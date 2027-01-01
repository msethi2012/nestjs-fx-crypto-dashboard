import { useEffect, useState } from 'react';
import { api, errorText } from '../api';

export function useOverview<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api<T>(path)
      .then((d) => { if (active) setData(d); })
      .catch((e) => { if (active) { setError(errorText(e)); setData(null); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [path]);
  return { data, setData, error, loading };
}
