import type { DocumentDetail, ValueView } from '@lomi/shared';
import { useMemo, useState } from 'react';
import { ApiRequestError } from '../api/client.js';
import { useDocument, useRetry, useVersion } from '../api/queries.js';
import { DocumentText } from '../components/review/DocumentText.js';
import { ValueCard } from '../components/review/ValueCard.js';
import { StatusBadge } from '../components/StatusBadge.js';
import { useToast } from '../components/Toast.js';
import { UploadDialog } from '../components/UploadDialog.js';
import { DOCUMENT_TYPE_LABELS } from '../lib/format.js';
import { documentHref, navigate } from '../lib/router.js';

/** Review order: changed first, then other pending values; gaps in their own group; done collapsed. */
function group(values: ValueView[]) {
  const pending = values.filter((v) => v.review_status === 'pending');
  return {
    needsReview: pending
      .filter((v) => !v.gap)
      .sort((a, b) => Number(b.change.kind === 'changed') - Number(a.change.kind === 'changed')),
    gaps: pending.filter((v) => v.gap),
    done: values.filter((v) => v.review_status !== 'pending'),
  };
}

export function DocumentDetailPage({ id, version }: { id: string; version: number | null }) {
  const document = useDocument(id);
  const shownVersionNo = version ?? document.data?.active_version_no ?? null;
  const versionDetail = useVersion(id, shownVersionNo);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const values = versionDetail.data?.values ?? [];
  const groups = useMemo(() => group(values), [values]);

  if (document.isPending) return <main className="empty">Loading…</main>;
  if (document.isError) {
    return (
      <main>
        <Crumbs />
        <div className="empty error">
          {document.error instanceof ApiRequestError && document.error.status === 404 ? 'Document not found.' : document.error.message}
        </div>
      </main>
    );
  }

  const doc = document.data;
  const current = doc.current_version;
  const reviewable = shownVersionNo !== null && shownVersionNo === doc.active_version_no;
  const counts = {
    pending: values.filter((v) => v.review_status === 'pending').length,
    carried: values.filter((v) => v.review_status === 'carried_over').length,
    gaps: values.filter((v) => v.gap).length,
  };

  return (
    <main>
      <Crumbs title={doc.title} />

      <div className="doc-head">
        <div className="doc-head-row">
          <h1>{doc.title}</h1>
          <span className="tag plain">{DOCUMENT_TYPE_LABELS[doc.type]}</span>
          <span className="spacer" />
          {doc.versions.length > 0 && shownVersionNo !== null && (
            <select
              className="select"
              value={shownVersionNo}
              onChange={(e) => {
                const n = Number(e.target.value);
                navigate(documentHref(doc.id, n === doc.active_version_no ? null : n));
              }}
              aria-label="Version"
            >
              {[...doc.versions].reverse().map((v) => (
                <option key={v.version_no} value={v.version_no} disabled={v.status !== 'extracted'}>
                  v{v.version_no} · {v.version_no === doc.active_version_no ? 'latest extracted' : v.status}
                </option>
              ))}
            </select>
          )}
          <StatusBadge status={current.status} stage={current.stage} />
          <button className="btn" onClick={() => setUploading(true)}>
            ⇪ Upload v{current.version_no + 1}
          </button>
        </div>
        {shownVersionNo !== null && (
          <div className="summary">
            <span className="warn">
              <b>{counts.pending}</b> need review
            </span>
            {counts.carried > 0 && (
              <span>
                <b>{counts.carried}</b> carried over
              </span>
            )}
            <span>
              <b>{counts.gaps}</b> gap{counts.gaps === 1 ? '' : 's'}
            </span>
            {!reviewable && <span className="readonly">read-only history</span>}
          </div>
        )}
        <VersionBanner doc={doc} shownVersionNo={shownVersionNo} />
      </div>

      {shownVersionNo === null ? (
        <FirstExtraction doc={doc} />
      ) : (
        <div className="split">
          <div>
            <Group title="Needs review" count={groups.needsReview.length} empty="Nothing left to review here.">
              {groups.needsReview.map((v) => (
                <ValueCard key={v.id} value={v} documentId={doc.id} reviewable={reviewable} selected={selectedId === v.id} onSelect={() => setSelectedId(v.id)} />
              ))}
            </Group>
            <Group title="Gaps" count={groups.gaps.length} empty="No open gaps: every field has verbatim evidence or a decision.">
              {groups.gaps.map((v) => (
                <ValueCard key={v.id} value={v} documentId={doc.id} reviewable={reviewable} selected={selectedId === v.id} onSelect={() => setSelectedId(v.id)} />
              ))}
            </Group>
            {groups.done.length > 0 && (
              <>
                <div className="section-title">Done</div>
                <details className="done" open={groups.needsReview.length + groups.gaps.length === 0}>
                  <summary>
                    {groups.done.length} reviewed
                    {counts.carried > 0 && <span className="tag carried">↺ {counts.carried} carried over</span>}
                  </summary>
                  <div className="done-cards">
                    {groups.done.map((v) => (
                      <ValueCard key={v.id} value={v} documentId={doc.id} reviewable={reviewable} selected={selectedId === v.id} onSelect={() => setSelectedId(v.id)} />
                    ))}
                  </div>
                </details>
              </>
            )}
          </div>
          {versionDetail.data ? (
            <DocumentText
              documentId={doc.id}
              versionNo={shownVersionNo}
              text={versionDetail.data.text}
              values={values}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          ) : (
            <aside className="doc-text">
              <div className="empty">Loading text…</div>
            </aside>
          )}
        </div>
      )}

      {uploading && (
        <UploadDialog mode="version" documentId={doc.id} documentTitle={doc.title} nextVersionNo={current.version_no + 1} onClose={() => setUploading(false)} />
      )}
    </main>
  );
}

function Crumbs({ title }: { title?: string }) {
  return (
    <div className="crumbs">
      <a href="#/">Documents</a>
      {title && <> / {title}</>}
    </div>
  );
}

function Group({ title, count, empty, children }: { title: string; count: number; empty: string; children: React.ReactNode }) {
  return (
    <>
      <div className="section-title">
        {title} <span className="count">{count}</span>
      </div>
      {count === 0 ? <div className="card muted">{empty}</div> : children}
    </>
  );
}

/** What the latest upload is doing when it is not the version on screen. */
function VersionBanner({ doc, shownVersionNo }: { doc: DocumentDetail; shownVersionNo: number | null }) {
  const current = doc.current_version;
  if (shownVersionNo === null || current.version_no === shownVersionNo) return null;
  if (current.status === 'queued' || current.status === 'extracting') {
    return (
      <div className="banner">
        ⓘ v{current.version_no} is {current.status}
        {current.stage ? ` (stage: ${current.stage})` : ''}. You're viewing v{shownVersionNo}; reviews made now carry over to v{current.version_no}{' '}
        wherever its evidence is unchanged.
      </div>
    );
  }
  if (current.status === 'failed') {
    return (
      <div className="banner danger">
        ⚠ v{current.version_no} failed: {current.error?.message ?? 'unknown error'}. <RetryButton documentId={doc.id} />
      </div>
    );
  }
  if (doc.active_version_no !== shownVersionNo) {
    return (
      <div className="banner">
        ⓘ You're viewing v{shownVersionNo} (read-only). <a href={documentHref(doc.id)}>Go to the latest extracted version</a>
      </div>
    );
  }
  return null;
}

/** Nothing extracted yet: progress for the first version, or its failure. */
function FirstExtraction({ doc }: { doc: DocumentDetail }) {
  const current = doc.current_version;
  if (current.status === 'failed') {
    return (
      <div className="card failure">
        <b>Extraction failed</b> ({current.error?.code ?? 'error'}): {current.error?.message ?? 'unknown error'}
        <div className="actions">
          <RetryButton documentId={doc.id} />
        </div>
      </div>
    );
  }
  return (
    <div className="card working">
      <span className="spinner" /> Extracting v{current.version_no}
      {current.stage ? ` — ${current.stage === 'parse' ? 'reading the PDF' : 'asking the model'}` : ''}…
      <div className="note">This page updates by itself.</div>
    </div>
  );
}

function RetryButton({ documentId }: { documentId: string }) {
  const retry = useRetry();
  const toast = useToast();
  return (
    <button
      className="btn small"
      disabled={retry.isPending}
      onClick={() =>
        retry.mutate(documentId, {
          onSuccess: (r) => toast(`Retrying v${r.version_no} from the ${r.stage} stage.`, 'success'),
          onError: (err) => toast(err instanceof ApiRequestError ? err.message : 'Retry failed.', 'error'),
        })
      }
    >
      ↻ Retry
    </button>
  );
}
