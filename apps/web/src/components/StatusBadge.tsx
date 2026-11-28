import type { CurrentVersionView, VersionStatus } from '@lomi/shared';

export function StatusBadge({ status, stage }: { status: VersionStatus; stage?: CurrentVersionView['stage'] }) {
  const label = status === 'extracting' && stage ? `extracting · ${stage}` : status;
  return <span className={`badge ${status}`}>{label}</span>;
}
