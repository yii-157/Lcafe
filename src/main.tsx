import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';
import { isConfigured } from './lib/supabase';
// 建置時依 VITE_APP_ROLE 只打包一端（見 vite.config.ts 的 alias）
import App from '@app';

function SetupNeeded() {
  return (
    <div className="setup">
      <div className="card">
        <h1 style={{ fontSize: 24 }}>L咖啡廳惜食平台</h1>
        <p style={{ marginTop: 10 }}>網站尚未連接資料庫，請先完成設定：</p>
        <ol style={{ margin: '12px 0 12px 20px', lineHeight: 2 }}>
          <li>建立 Supabase 專案，依序執行 <code>supabase/schema.sql</code> 與 <code>supabase/seed.sql</code></li>
          <li>在部署平台設定環境變數 <code>VITE_SUPABASE_URL</code>、<code>VITE_SUPABASE_ANON_KEY</code></li>
          <li>設定 <code>VITE_APP_ROLE</code>（消費者填 customer、店家填 merchant）後重新部署</li>
        </ol>
        <p className="muted">詳細步驟見專案 README.md。</p>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isConfigured ? <App /> : <SetupNeeded />}
  </React.StrictMode>,
);
