import type { DocumentSummary } from '@lomi/shared';
import { useState } from 'react';
import { ApiRequestError } from '../api/client.js';
import { useDocuments, useRetry } from '../api/queries.js';
import { ProgressBar } from '../components/ProgressBar.js';
import { StatusBadge } from '../components/StatusBadge.js';
import { useToast } from '../components/Toast.js';
import { UploadDialog } from '../components/UploadDialog.js';
import { DOCUMENT_TYPE_LABELS, timeAgo } from '../lib/format.js';
import { documentHref } from '../lib/router.js';

/** All documents, sorted by the API by what needs attention: failed, then most pending, then newest. */
export function DocumentListPage() {
  const documents = useDocuments();
  const [uploading, setUploading] = useState(false);

  return (
    <main>
      <div className="page-head">
        <div>
          <h1>Documents</h1>
          <p>Sorted by what needs attention: failed first, then most fields to review.</p>
        </div>
        <span className="spacer" />
        <button className="btn primary" onClick={() => setUploading(true)}>
          ＋ Upload PDF
        </button>
      </div>

      {documents.isPending ? (
        <div className="empty">Loading…</div>
      ) : documents.isError ? (
        <div className="empty error">Could not load documents: {documents.error.message}</div>
      ) : documents.data.length === 0 ? (
        <div className="empty">No documents yet. Upload a PDF to start.</div>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: '36%' }}>Document</th>
              <th>Version</th>
              <th>Status</th>
              <th>Review progress</th>
              <th>Needs review</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {documents.data.map((doc) => (
              <DocumentRow key={doc.id} doc={doc} />
            ))}
          </tbody>
        </table>
      )}

      {uploading && <UploadDialog mode="document" onClose={() => setUploading(false)} />}
    </main>
  );
}

function DocumentRow({ doc }: { doc: DocumentSummary }) {
  const retry = useRetry();
  const toast = useToast();
  const current = doc.current_version;
  const showingOlder = doc.active_version_no !== null && doc.active_version_no !== current.version_no;
  const fieldCount = doc.progress.total;

  const onRetry = () =>
    retry.mutate(doc.id, {
      onSuccess: (r) => toast(`Retrying v${r.version_no} from the ${r.stage} stage.`, 'success'),
      onError: (err) => toast(err instanceof ApiRequestError ? err.message : 'Retry failed.', 'error'),
    });

  return (
    <tr>
      <td>
        <a className="doc-title" href={documentHref(doc.id)}>
          {doc.title}
        </a>
        <div className="doc-sub">
          {DOCUMENT_TYPE_LABELS[doc.type]} · {fieldCount ? `${fieldCount} fields` : `updated ${timeAgo(doc.updated_at)}`}
        </div>
      </td>
      <td>
        <span className="ver">v{showingOlder ? doc.active_version_no : current.version_no}</span>
        {showingOlder && (
          <span className="doc-sub">
            {' '}
            · v{current.version_no} {current.status}
          </span>
        )}
      </td>
      <td>
        <StatusBadge status={current.status} stage={current.stage} />
        {current.status === 'failed' && current.error && (
          <div className="err">
            {current.error.code} — {current.error.message}
          </div>
        )}
      </td>
      <td>
        <ProgressBar counts={doc.progress} />
      </td>
      <td>
        <span className={`need ${doc.progress.pending ? '' : 'zero'}`}>{doc.active_version_no === null ? '—' : doc.progress.pending}</span>
      </td>
      <td className="row-actions">
        {current.status === 'failed' ? (
          <button className="btn small" disabled={retry.isPending} onClick={onRetry}>
            ↻ Retry
          </button>
        ) : doc.active_version_no !== null ? (
          <a className={`btn small ${doc.progress.pending ? '' : 'ghost'}`} href={documentHref(doc.id)}>
            {doc.progress.pending ? 'Review' : 'Open'}
          </a>
        ) : null}
      </td>
    </tr>
  );
}
