import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        // 重型依赖独立分块：应用代码频繁变动，第三方库极少变动，
        // 分块后回访只需重新下载业务 chunk（长期缓存命中）。
        manualChunks: {
          'vendor-three': ['three', 'three-mesh-bvh'],
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
});
