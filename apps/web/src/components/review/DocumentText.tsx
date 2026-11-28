import type { ValueView } from '@lomi/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { pdfUrl } from '../../api/client.js';
import { segments } from '../../lib/highlight.js';

interface Props {
  documentId: string;
  versionNo: number;
  text: string | null;
  values: ValueView[];
  selectedId: string | null;
  onSelect: (valueId: string) => void;
}

/** Parsed text with every quote highlighted (exact API offsets); the selected one scrolls into view. */
export function DocumentText({ documentId, versionNo, text, values, selectedId, onSelect }: Props) {
  const [tab, setTab] = useState<'text' | 'pdf'>('text');
  const container = useRef<HTMLPreElement>(null);

  const parts = useMemo(
    () =>
      segments(
        text ?? '',
        values.flatMap((v) => (v.evidence ? [{ id: v.id, start: v.evidence.start, end: v.evidence.end }] : [])),
      ),
    [text, values],
  );

  useEffect(() => {
    if (!selectedId || tab !== 'text') return;
    container.current?.querySelector(`[data-value="${selectedId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [selectedId, tab]);

  return (
    <aside className="doc-text">
      <div className="doc-text-head">
        <b>Document</b> · v{versionNo}
        <span className="spacer" />
        <span className="tabs">
          <button className={tab === 'text' ? 'on' : ''} onClick={() => setTab('text')}>
            Text
          </button>
          <button className={tab === 'pdf' ? 'on' : ''} onClick={() => setTab('pdf')}>
            PDF
          </button>
        </span>
      </div>
      {tab === 'pdf' ? (
        <iframe className="pdf" title={`PDF v${versionNo}`} src={pdfUrl(documentId, versionNo)} />
      ) : text === null ? (
        <div className="empty">The text appears once the PDF is parsed.</div>
      ) : (
        <pre className="text" ref={container}>
          {parts.map((part, i) =>
            part.kind === 'text' ? (
              <span key={i}>{part.text}</span>
            ) : (
              <mark key={i} data-value={part.id} className={part.id === selectedId ? 'on' : ''} onClick={() => onSelect(part.id)}>
                {part.text}
              </mark>
            ),
          )}
        </pre>
      )}
    </aside>
  );
}
