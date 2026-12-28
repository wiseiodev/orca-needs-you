// Shows the screens in a plain browser, with invented questions. node mock/serve.mjs [port]
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'

const root = join(import.meta.dirname, '..')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
const port = Number(process.argv[2]) || 4173
createServer(async (request, response) => {
  const path = normalize(new URL(request.url, 'http://localhost').pathname).replace(/\/$/, '/index.html')
  const type = types[extname(path)]
  try {
    if (!type || !/^\/(ui|mock)\//.test(path)) throw new Error('Not one of the screens')
    response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(await readFile(join(root, path)))
  } catch {
    response.writeHead(404).end('Not found')
  }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/mock/`))
