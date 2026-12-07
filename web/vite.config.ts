import react from '@vitejs/plugin-react'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { defineConfig, type Plugin } from 'vite'

// every built text file also as .br and .gz, made once here: the server (app/main.py _arquivo) sends the one the browser
// takes, instead of compressing on each visit
function comprimir(): Plugin {
  let pasta = 'dist'
  const arquivos = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(d, e.name)) : [join(d, e.name)]))
  return {
    name: 'comprimir',
    apply: 'build',
    configResolved(c) { pasta = resolve(c.root, c.build.outDir) },
    closeBundle() {
      for (const f of arquivos(pasta)) {
        if (!/\.(js|mjs|css|json|svg|html|webmanifest|txt|xml)$/.test(f) || statSync(f).size < 1024) continue
        const b = readFileSync(f)
        writeFileSync(`${f}.br`, brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }))
        writeFileSync(`${f}.gz`, gzipSync(b, { level: 9 }))
      }
    },
  }
}

// `uv run uvicorn app.main:app --port 8000` serves the API during `npm run dev`
export default defineConfig({
  plugins: [react(), comprimir()],
  server: { proxy: { '/api': { target: 'http://localhost:8000', ws: true } } },  // ws: the video room's signalling
  // React in a chunk of its own: it changes only when React does, so a new version of the app keeps it in the browser's cache
  build: { rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }] } } } },
})
