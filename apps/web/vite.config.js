import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const port = Number(env.PORT || env.VITE_PORT) || 3000;
  const proxyTarget = env.VITE_PROXY_TARGET || env.VITE_API_URL || 'http://localhost:4000';

  return {
    plugins: [react()],
    build: {
      rollupOptions: {
        output: {
          // Libraries change far less often than the app: in their own files
          // they stay cached across deploys (assets are served immutable, see
          // vercel.json), so a returning visitor downloads only the app chunk.
          manualChunks(id) {
            if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
            if (/node_modules\/(gsap|@gsap)\//.test(id)) return 'gsap';
            if (id.includes('/packages/engine/')) return 'engine';
            return undefined;
          }
        }
      }
    },
    server: {
      port,
      proxy: {
        '/api': {
          target: proxyTarget,
          changeOrigin: true
        }
      }
    },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: './src/test/setup.js',
      testTimeout: 10000
    }
  };
});
