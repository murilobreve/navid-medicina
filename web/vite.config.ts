import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// `uv run uvicorn app.main:app --port 8000` serves the API during `npm run dev`
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': { target: 'http://localhost:8000', ws: true } } },  // ws: the video room's signalling
})
