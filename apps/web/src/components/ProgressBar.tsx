import type { ReviewCounts } from '@lomi/shared';

/** Approved (green) · corrected (purple) · carried over (teal); the rest is still to review. */
export function ProgressBar({ counts }: { counts: ReviewCounts }) {
  const pct = (n: number) => (counts.total ? `${(n / counts.total) * 100}%` : '0%');
  const reviewed = counts.approved + counts.corrected + counts.carried_over;
  const parts = [
    counts.total ? `${reviewed} of ${counts.total} reviewed` : 'nothing extracted yet',
    counts.carried_over ? `${counts.carried_over} carried over` : null,
    counts.gaps ? `${counts.gaps} gap${counts.gaps > 1 ? 's' : ''}` : null,
  ].filter(Boolean);

  return (
    <div>
      <div className="progress" aria-hidden>
        <i className="p-ok" style={{ width: pct(counts.approved) }} />
        <i className="p-cor" style={{ width: pct(counts.corrected) }} />
        <i className="p-car" style={{ width: pct(counts.carried_over) }} />
      </div>
      <div className="progress-label">{parts.join(' · ')}</div>
    </div>
  );
}
