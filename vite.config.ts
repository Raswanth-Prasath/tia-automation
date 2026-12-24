import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One HTML file that opens with a double click and needs no server or internet.
export default defineConfig({ plugins: [react(), viteSingleFile()] });
