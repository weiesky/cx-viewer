import React, { useEffect, useState } from 'react';
import { Modal } from 'antd';
import { apiUrl, withViewParams } from '../../utils/apiUrl';
import { t } from '../../i18n';

/**
 * Shared HTML file preview modal (sandboxed iframe over /api/file-raw).
 * Extracted from FileExplorer so both the sidebar tree and the file-browser
 * modal reuse the same security-relevant iframe wiring.
 */
export function htmlPreviewUrl(path, { project, instance, target } = {}) {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const viewInstance = instance || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('instance') : '');
  const scopedPrefix = target
    ? `/api/file-raw/target/${encodeURIComponent(JSON.stringify(target))}/${encodeURIComponent(project || '')}/${encodeURIComponent(viewInstance || '')}/`
    : viewInstance
    ? `/api/file-raw/view/${encodeURIComponent(project || '')}/${encodeURIComponent(viewInstance)}/`
    : '/api/file-raw/';
  return apiUrl(scopedPrefix + encodedPath);
}

// srcDoc does not inherit the response CSP. Keep scripts and styles inline
// for self-contained reports, with no access to sibling files or the network.
const standaloneHeader = `<!doctype html><base href="about:blank"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; base-uri 'none'; form-action 'none'">`;

function StandalonePreview({ url, title }) {
  const [html, setHtml] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch(url, { cache: 'no-store', signal }).then(response => {
      if (!response.ok || !/^text\/html\b/i.test(response.headers.get('content-type'))) throw new Error('HTML unavailable');
      return response.text();
    }).then(text => { if (!signal.aborted) setHtml(text); })
      .catch(() => { if (!signal.aborted) setHtml(''); });
    return () => controller.abort();
  }, [url]);
  if (!html) return <div role="status">{t(html === null ? 'ui.loading' : 'ui.fileLoadError.reason.realpath-failed')}</div>;
  return <iframe title={title} sandbox="allow-scripts" referrerPolicy="no-referrer"
    style={{ width: '100%', height: '100%', border: 'none' }} srcDoc={standaloneHeader + html} />;
}

export default function HtmlPreviewModal({ path, onClose, zIndex = 1100, project, instance, target }) {
  if (!path) return null;
  const standalone = !target && /^(?:\/(?![\\/])|[a-z]:[\\/])/i.test(path)
    ? apiUrl(withViewParams(`/api/file-raw?path=${encodeURIComponent(path)}&chatHtml=1`, { instance })) : null;
  return (
    <Modal
      open
      onCancel={onClose}
      footer={null}
      closable
      maskClosable
      zIndex={zIndex}
      width="calc(100vw - 80px)"
      title={<span style={{ color: 'var(--text-primary)', fontSize: 14 }}>{path.split('/').pop() || 'Preview'}</span>}
      styles={{
        header: { background: 'var(--bg-container)', borderBottom: '1px solid var(--border-primary)', padding: '12px 20px' },
        body: { background: '#fff', height: 'calc(100vh - 160px)', overflow: 'hidden', padding: 0 },
        mask: { background: 'rgba(0,0,0,0.7)' },
        content: { background: 'var(--bg-container)', border: '1px solid var(--border-primary)', borderRadius: 8, padding: 0 },
      }}
      centered
    >
      {standalone ? <StandalonePreview key={standalone} url={standalone} title={path} /> : <iframe
        // Path-style URL (not ?path=...): relative `<script src="sorter.js">` in
        // the HTML then resolves to `/api/file-raw/<dir>/sorter.js` (same dir),
        // which c8/nyc-style coverage reports depend on. Each path segment is
        // encoded individually so the separating slashes survive.
        // The scope lives in the path so relative subresources retain it during
        // browser URL resolution; a query string would be dropped.
        src={htmlPreviewUrl(path, { project, instance, target })}
        style={{ width: '100%', height: '100%', border: 'none' }}
        title={path}
        // Only allow-scripts, in sync with the server CSP (intersection applies).
        // No popup / form: c8/nyc reports are purely static interactions
        // (sortable / folding / inline location.hash jumps) and need neither.
        sandbox="allow-scripts"
      />}
    </Modal>
  );
}
