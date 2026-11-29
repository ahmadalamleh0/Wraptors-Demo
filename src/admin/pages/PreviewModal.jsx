import { useEffect, useRef, useState } from 'react';
import { Modal } from '../ui';

const SIZES = { Desktop: 1440, Tablet: 834, Phone: 390 };

// Shows the draft in the real page components, inside an isolated frame
// (admin/preview.html). The draft is handed over with postMessage; nothing is
// saved or published by previewing.
export default function PreviewModal({ type, recordKey, data, onClose }) {
  const frame = useRef(null);
  const [size, setSize] = useState('Desktop');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const onMessage = (e) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return;
      if (e.data?.source === 'wraptors-cms-preview' && e.data.ready) setReady(true);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  useEffect(() => {
    if (!ready) return;
    frame.current?.contentWindow?.postMessage({ source: 'wraptors-cms', type, key: recordKey, data }, window.location.origin);
  }, [ready, type, recordKey, data]);

  return (
    <Modal title="Preview (not published)" onClose={onClose} wide>
      <div className="row wrap preview-bar">
        {Object.keys(SIZES).map((s) => (
          <button type="button" key={s} className={`btn btn-sm${s === size ? ' btn-primary' : ''}`} onClick={() => setSize(s)}>{s} {SIZES[s]}px</button>
        ))}
        <span className="muted small">Draft content in the real page design. Links are not followed.</span>
      </div>
      <div className="preview-stage">
        <iframe ref={frame} title="Draft preview" src={`${import.meta.env.BASE_URL}preview.html`} style={{ width: SIZES[size] }} className="preview-frame" />
      </div>
    </Modal>
  );
}
