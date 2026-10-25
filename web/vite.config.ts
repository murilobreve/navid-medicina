import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// `uv run uvicorn app.main:app --port 8000` serves the API during `npm run dev`
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': { target: 'http://localhost:8000', ws: true } } },  // ws: the video room's signalling
  // React in a chunk of its own: it changes only when React does, so a new version of the app keeps it in the browser's cache
  build: { rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }] } } } },
})
