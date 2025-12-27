import path from 'node:path';
import { fileURLToPath } from 'node:url';
import typography from '@tailwindcss/typography';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('tailwindcss').Config} */
const config = {
  content: [
    path.resolve(__dirname, './index.html'),
    path.resolve(__dirname, './App.tsx'),
    path.resolve(__dirname, './index.tsx'),
    path.resolve(__dirname, './types.ts'),
    path.resolve(__dirname, './utils.ts'),
    path.resolve(__dirname, './components/**/*.{ts,tsx,js,jsx}'),
    path.resolve(__dirname, './services/**/*.{ts,tsx,js,jsx}'),
  ],
  theme: {
    extend: {},
  },
  plugins: [typography],
};

export default config;
