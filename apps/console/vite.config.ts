import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Пульт жюри. В продукте его раздаёт шлюз на /console/ из apps/console/dist (tz/05).
 * В разработке — Vite на :5174 с прокси к шлюзу; адрес шлюза можно сменить через GATEWAY_URL.
 * Внешних адресов нет: шрифты лежат в public/fonts, QR рисуется локально.
 */
const gateway = process.env.GATEWAY_URL ?? 'http://127.0.0.1:4020';

export default defineConfig({
  base: '/console/',
  plugins: [react()],
  // порт шлюза для QR в разработке: телефону нужен шлюз, который раздаёт собранный пульт
  define: {
    'import.meta.env.VITE_GATEWAY_PORT': JSON.stringify(new URL(gateway).port || '80'),
  },
  server: {
    port: 5174,
    host: '0.0.0.0',
    strictPort: true,
    proxy: {
      '/v1': gateway,
      '/__admin': gateway,
      '/__bank': gateway,
      '/healthz': gateway,
    },
  },
  preview: {
    port: 5174,
    host: '0.0.0.0',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
