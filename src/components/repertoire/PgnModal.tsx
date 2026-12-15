import { useRef, useState, type ChangeEvent } from 'react';
import type { PgnImportResult, Repertoire } from '../../types';
import { exportRepertoirePgn, importPgnIntoRepertoire } from '../../lib/repertoire-pgn';
import { CloseIcon } from '../Icons';

export interface PgnModalProps {
  repertoire: Repertoire;
  onImport: (updated: Repertoire) => void;
  onClose: () => void;
}

export default function PgnModal({ repertoire, onImport, onClose }: PgnModalProps) {
  const [tab, setTab] = useState<'import' | 'export'>('import');
  const [pgnText, setPgnText] = useState('');
  const [result, setResult] = useState<PgnImportResult | null>(null);
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const exportedPgn = exportRepertoirePgn(repertoire);

  function handleImport() {
    if (!pgnText.trim()) return;
    const { repertoire: next, result: res } = importPgnIntoRepertoire(repertoire, pgnText);
    setResult(res);
    if (res.addedMoves > 0 || res.addedNotes > 0) {
      onImport(next);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPgnText(reader.result);
        setResult(null);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(exportedPgn);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in some contexts.
    }
  }

  function handleDownload() {
    const blob = new Blob([exportedPgn], { type: 'application/x-chess-pgn' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = repertoire.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    a.download = `${slug || 'repertoire'}.pgn`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="rep-modal-backdrop" role="dialog" aria-modal="true" aria-label="PGN Import and Export">
      <div className="rep-modal">
        <div className="rep-modal-head">
          <div className="rep-modal-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'import'}
              className={tab === 'import' ? 'active' : ''}
              onClick={() => setTab('import')}
            >
              Import PGN
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'export'}
              className={tab === 'export' ? 'active' : ''}
              onClick={() => setTab('export')}
            >
              Export PGN
            </button>
          </div>
          <button type="button" className="rep-modal-close" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        {tab === 'import' ? (
          <div className="rep-modal-body">
            <p className="muted rep-modal-hint">
              Paste PGN movetext (variations and <code>{'{notes}'}</code> are preserved) or load a <code>.pgn</code>{' '}
              file into <strong>{repertoire.name}</strong>.
            </p>
            <textarea
              className="rep-pgn-textarea mono"
              rows={10}
              value={pgnText}
              onChange={(e) => {
                setPgnText(e.target.value);
                setResult(null);
              }}
              placeholder="1. e4 c5 (1... e5 2. Nf3 Nc6) 2. Nf3 d6 {Mainline Sicilian}"
              aria-label="PGN text to import"
            />
            {result && (
              <div className={`rep-import-result ${result.errors.length > 0 ? 'warn' : 'ok'}`}>
                Added {result.addedMoves} move{result.addedMoves === 1 ? '' : 's'} and {result.addedNotes} note
                {result.addedNotes === 1 ? '' : 's'}.
                {result.errors.length > 0 && (
                  <div className="rep-import-errors">
                    {result.errors.slice(0, 3).map((err, i) => (
                      <div key={i}>{err}</div>
                    ))}
                    {result.errors.length > 3 && <div>…and {result.errors.length - 3} more</div>}
                  </div>
                )}
              </div>
            )}
            <div className="rep-modal-actions">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pgn,text/plain"
                hidden
                onChange={handleFileChange}
              />
              <button type="button" onClick={() => fileInputRef.current?.click()}>
                Load .pgn file
              </button>
              <button type="button" className="primary" onClick={handleImport} disabled={!pgnText.trim()}>
                Import into repertoire
              </button>
            </div>
          </div>
        ) : (
          <div className="rep-modal-body">
            <p className="muted rep-modal-hint">
              Full repertoire PGN with variations and position notes for <strong>{repertoire.name}</strong>.
            </p>
            <textarea
              className="rep-pgn-textarea mono"
              rows={10}
              readOnly
              value={exportedPgn}
              aria-label="Exported PGN text"
            />
            <div className="rep-modal-actions">
              <button type="button" onClick={handleCopy}>
                {copied ? 'Copied!' : 'Copy PGN'}
              </button>
              <button type="button" className="primary" onClick={handleDownload}>
                Download .pgn
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
