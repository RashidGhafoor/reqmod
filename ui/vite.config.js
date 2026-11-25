import {defineConfig} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import path from 'node:path';

export default defineConfig({
    root: import.meta.dirname,
    plugins: [svelte()],
    resolve: {alias: {$shared: path.resolve(import.meta.dirname, '../src/server/rules')}},
    server: {fs: {allow: ['..']}},
    build: {outDir: 'dist', emptyOutDir: true, target: 'es2022', reportCompressedSize: true, chunkSizeWarningLimit: 900},
});
