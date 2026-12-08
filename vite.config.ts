import { defineConfig, type PluginOption } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

const API_TARGET = `http://localhost:${process.env.PORT ?? 8787}`;

export default defineConfig(({ mode }) => {
  const plugins: PluginOption[] = [react(), tailwindcss()];
  // `pnpm dev:https` — camera access on phones requires a secure context, so LAN
  // testing on real devices needs HTTPS (self-signed certificate).
  if (mode === 'https') plugins.push(basicSsl());

  return {
    root: 'web',
    plugins,
    server: {
      port: 5173,
      proxy: {
        '/api': { target: API_TARGET, changeOrigin: false },
        '/ws': { target: API_TARGET, ws: true, changeOrigin: false },
      },
    },
    build: {
      outDir: '../dist/web',
      emptyOutDir: true,
      sourcemap: true,
    },
  };
});
