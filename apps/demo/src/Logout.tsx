import { useEffect, useState } from 'react';
export function Logout() {
  const [enabled, set] = useState(false);
  useEffect(() => {
    fetch('/auth/status')
      .then((r) => r.json())
      .then((d) => set(d.enabled))
      .catch(() => {});
    function restored(e: PageTransitionEvent) {
      if (e.persisted) location.reload();
    }
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);
  if (!enabled) return null;
  return (
    <form action="/logout" method="post" style={{ border: 0, padding: 0, margin: 0 }}>
      <button
        type="submit"
        style={{
          cursor: 'pointer',
          background: 'transparent',
          border: 0,
          color: '#59675e',
          fontSize: 13,
          padding: '5px',
        }}
      >
        退出登录
      </button>
    </form>
  );
}
