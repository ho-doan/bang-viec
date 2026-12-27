import { useEffect, useState } from 'react';

let renderId = 0;

async function loadDiagram(source: string) {
  const code = source.trim().replace(/^```mermaid\s*\n([\s\S]*?)\n```$/i, '$1');
  // Keep user-supplied diagram configuration, links and remote images out of the preview.
  if (code.length > 12000 || /^(?:---|[\t ]*click\s)|%%\s*\{|<\s*(?:img|iframe|script)\b|(?:url|image)\s*[:(]/im.test(code)) {
    throw new Error('Unsupported diagram');
  }
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', htmlLabels: false, suppressErrorRendering: true,
    theme: 'neutral', maxTextSize: 12000, maxEdges: 250, flowchart: { htmlLabels: false },
  });
  const { svg } = await mermaid.render(`memoryFlow${++renderId}`, code);
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export function MermaidDiagram({ source, label }: { source: string; label: string }) {
  const [image, setImage] = useState<string>();
  useEffect(() => {
    let active = true;
    setImage(undefined);
    const timer = window.setTimeout(() => {
      loadDiagram(source).then((url) => { if (active) setImage(url); })
        .catch(() => { if (active) setImage(''); });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [source]);

  return (
    <div className="min-w-0 space-y-1.5 text-xs">
      {image === undefined ? <span>Đang vẽ sơ đồ…</span> : image ? (
        <img src={image} alt={label} className="mx-auto max-h-96 w-full rounded-md bg-white p-2 object-contain" />
      ) : (
        <p className="text-amber-800 dark:text-amber-300">Không thể vẽ sơ đồ. Kiểm tra cú pháp hoặc chỉ thị Mermaid.</p>
      )}
      <details open={image === ''}>
        <summary className="cursor-pointer text-slate-600 dark:text-slate-300">Mã Mermaid</summary>
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words">{source}</pre>
      </details>
    </div>
  );
}
