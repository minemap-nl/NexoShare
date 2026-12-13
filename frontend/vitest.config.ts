import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
    plugins: [react(), tailwindcss()],
    resolve: {
        // DOMPurify ships dual CJS/ESM; pin the browser build so Vitest/jsdom imports stay stable.
        alias: {
            dompurify: path.resolve(rootDir, 'node_modules/dompurify/dist/purify.es.mjs'),
        },
    },
    test: {
        environment: 'jsdom',
        include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
        server: {
            deps: {
                inline: ['dompurify'],
            },
        },
    },
});
