import { DocumentType } from '@lomi/shared';
import { type DragEvent, useState } from 'react';
import { ApiRequestError } from '../api/client.js';
import { useUpload } from '../api/queries.js';
import { DOCUMENT_TYPE_LABELS } from '../lib/format.js';
import { documentHref, navigate } from '../lib/router.js';
import { useToast } from './Toast.js';

const MAX_BYTES = 10 * 1024 * 1024;

type Props =
  | { mode: 'document'; onClose: () => void }
  | { mode: 'version'; documentId: string; documentTitle: string; nextVersionNo: number; onClose: () => void };

/** Upload a new document, or a new version of an existing one (which supersedes one still extracting). */
export function UploadDialog(props: Props) {
  const upload = useUpload();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [type, setType] = useState<DocumentType>(DocumentType.invoice);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const pick = (candidate: File | undefined) => {
    setError(null);
    if (!candidate) return;
    if (candidate.type && candidate.type !== 'application/pdf') return setError('Only PDF files can be uploaded.');
    if (candidate.size > MAX_BYTES) return setError('The file is larger than 10 MB.');
    setFile(candidate);
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    pick(event.dataTransfer.files[0]);
  };

  const submit = () => {
    if (!file) return;
    const input =
      props.mode === 'document'
        ? { kind: 'document' as const, file, type, title }
        : { kind: 'version' as const, file, documentId: props.documentId };
    upload.mutate(input, {
      onSuccess: (result) => {
        if (result.duplicate) {
          toast(`Identical to v${result.version_no}; nothing changed.`, 'info');
        } else {
          toast(`Uploaded as v${result.version_no}. Extraction queued.`, 'success');
        }
        props.onClose();
        navigate(documentHref(result.document_id));
      },
      onError: (err) => setError(err instanceof ApiRequestError ? err.errors.join(' ') : 'Upload failed.'),
    });
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="upload-title">
        <div className="dialog-head">
          <h2 id="upload-title">
            {props.mode === 'document' ? 'Upload PDF' : `Upload v${props.nextVersionNo} of “${props.documentTitle}”`}
          </h2>
          <span className="spacer" />
          <button className="btn ghost small" onClick={props.onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="dialog-body">
          {props.mode === 'document' && (
            <>
              <div className="field">
                <label>Document type</label>
                <div className="seg" role="radiogroup">
                  {Object.values(DocumentType).map((t) => (
                    <button key={t} type="button" role="radio" aria-checked={type === t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>
                      {DOCUMENT_TYPE_LABELS[t]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label htmlFor="upload-title-input">Title (optional)</label>
                <input id="upload-title-input" className="input" placeholder="Defaults to the file name" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
              </div>
            </>
          )}

          {file ? (
            <div className="file-chip">
              <span className="icon">PDF</span>
              <div>
                <div className="file-name">{file.name}</div>
                <div className="meta">{Math.max(1, Math.round(file.size / 1024))} KB · ready</div>
              </div>
              <span className="spacer" />
              <button className="btn ghost small" onClick={() => setFile(null)}>
                Remove
              </button>
            </div>
          ) : (
            <label
              className={`drop ${dragging ? 'dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <input type="file" accept="application/pdf,.pdf" hidden onChange={(e) => pick(e.target.files?.[0])} />
              <b>Drop a PDF here</b> or click to browse
              <br />
              <span className="note">PDF only · up to 10 MB</span>
            </label>
          )}

          {props.mode === 'version' && (
            <div className="note">
              If the previous version is still extracting, this one supersedes it. Reviews carry over wherever the evidence is unchanged. Re-uploading the same file changes nothing.
            </div>
          )}
          {error && <div className="form-error">{error}</div>}
        </div>

        <div className="dialog-foot">
          <button className="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!file || upload.isPending} onClick={submit}>
            {upload.isPending ? 'Uploading…' : 'Upload'}
          </button>
        </div>
      </div>
    </div>
  );
}
