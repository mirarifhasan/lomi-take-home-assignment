import type { HealthData } from '@lomi/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api/client.js';

export function App() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api<HealthData>('/health'),
    refetchInterval: 5000,
    retry: false,
  });

  const status = health.isPending ? 'checking…' : health.isError ? 'API unreachable' : 'API healthy';

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 960, margin: '2rem auto', padding: '0 1rem' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h1 style={{ margin: 0 }}>Extraction review</h1>
        <small data-testid="health">
          {status}
          {health.data && ` · postgres ${health.data.postgres} · redis ${health.data.redis} · storage ${health.data.storage}`}
        </small>
      </header>
      <p style={{ color: '#666' }}>Document list and review screens arrive in M6.</p>
    </main>
  );
}
