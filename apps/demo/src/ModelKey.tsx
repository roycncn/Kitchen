import { useState, useEffect, useRef } from 'react';
import './model-key.css';

let personal = '';
export function modelHeaders() {
  return personal ? { 'X-New-API-Key': personal } : ({} as Record<string, string>);
}
export function ModelKey({ onUse }: { onUse?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState(false),
    [gateway, setGateway] = useState<{ host: string; model: string }>();
  useEffect(() => {
    fetch('/api/model-gateway')
      .then((r) => r.json())
      .then(setGateway)
      .catch(() => {});
  }, []);
  if (!gateway) return null;
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()}>
        {active ? '个人 Key · 本页' : 'New API'}
      </button>
      <dialog
        ref={dialog}
        className="model-key"
        onClose={() => dialog.current?.querySelector('form')?.reset()}
      >
        <form
          method="dialog"
          onSubmit={(e) => {
            e.preventDefault();
            const value = String(new FormData(e.currentTarget).get('key')).trim();
            personal = value;
            setActive(true);
            onUse?.();
            dialog.current?.close();
          }}
        >
          <h3>New API · 个人密钥</h3>
          <p>
            {gateway.host} · {gateway.model}
          </p>
          <p>
            仅用于本页的模型请求，由 Kitchen
            转交给上述网关。刷新页面即清除。留用服务端默认配置可直接关闭。
          </p>
          {window.isSecureContext ? (
            <input
              type="password"
              name="key"
              aria-label="New API Key"
              placeholder="sk-…"
              required
              pattern="sk-[!-~]{8,500}"
              autoComplete="off"
            />
          ) : (
            <p>请在 HTTPS 或 localhost 页面使用个人密钥。</p>
          )}
          <div>
            <button type="button" onClick={() => dialog.current?.close()}>
              关闭
            </button>
            {active && (
              <button
                type="button"
                onClick={() => {
                  personal = '';
                  setActive(false);
                  dialog.current?.close();
                }}
              >
                清除个人密钥
              </button>
            )}
            {window.isSecureContext && (
              <button type="submit" className="primary">
                本页使用
              </button>
            )}
          </div>
        </form>
      </dialog>
    </>
  );
}
