// Serves the files of one folder on 127.0.0.1 so the installers can be tried against them in CI.
//   node serve-dir.mjs <dir> <port>
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {basename, join, resolve} from 'node:path';

const dir = resolve(process.argv[2] || '');
const port = Number(process.argv[3]);
if (!process.argv[2] || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('usage: node serve-dir.mjs <dir> <port>');
  process.exit(2);
}

createServer(async (req, res) => {
  try {
    const name = basename(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const body = await readFile(join(dir, name));
    res.writeHead(200, {'content-type': 'application/octet-stream', 'content-length': body.length});
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`Serving ${dir} on http://127.0.0.1:${port}`));
