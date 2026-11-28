import { useHealth } from './api/queries.js';
import { DocumentDetailPage } from './pages/DocumentDetailPage.js';
import { DocumentListPage } from './pages/DocumentListPage.js';
import { useRoute } from './lib/router.js';

export function App() {
  const route = useRoute();
  return (
    <>
      <header className="topbar">
        <a className="brand" href="#/">
          lomi<span>·</span>review
        </a>
        <span className="spacer" />
        <HealthDot />
      </header>
      {route.page === 'document' ? <DocumentDetailPage key={route.id} id={route.id} version={route.version} /> : <DocumentListPage />}
    </>
  );
}

function HealthDot() {
  const health = useHealth();
  const down = health.isError || (health.data && Object.values(health.data).some((s) => s !== 'up'));
  const title = health.data ? Object.entries(health.data).map(([k, v]) => `${k} ${v}`).join(' · ') : 'API unreachable';
  return (
    <span className={`health ${health.isPending ? '' : down ? 'down' : 'up'}`} title={title}>
      {health.isPending ? 'checking…' : down ? 'degraded' : 'all systems up'}
    </span>
  );
}
