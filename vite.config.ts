import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 依 VITE_APP_ROLE 在建置時只打包對應介面：
// 消費者版的產出完全不含店家後台程式碼，店家版不含消費者前台。
const role = process.env.VITE_APP_ROLE === 'merchant' ? 'MerchantApp' : 'CustomerApp';
const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@app': path.resolve(rootDir, `src/components/${role}.tsx`),
    },
  },
});
