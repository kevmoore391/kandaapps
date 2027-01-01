// The site, plus a stand-in for Supabase's API over a throwaway local Postgres
// with the real migration in it. Nothing here touches the live project.
import { createServer } from 'node:http';
import { execFileSync, execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, chmodSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const asRoot = process.getuid() === 0;
const pgBin = process.env.PG_BIN ?? (() => {
  const v = readdirSync('/usr/lib/postgresql').sort((a, b) => b - a)[0];
  return `/usr/lib/postgresql/${v}/bin`;
})();
// Postgres won't run as root.
const pg = (cmd, args) => execFileSync(...(asRoot
  ? ['runuser', ['-u', 'postgres', '--', join(pgBin, cmd), ...args]]
  : [join(pgBin, cmd), args]), { stdio: ['ignore', 'pipe', 'pipe'], cwd: '/' });

export async function serve() {
  const dir = mkdtempSync(join(tmpdir(), 'calendar-test-'));
  if (asRoot) execFileSync('chown', ['postgres', dir]);
  else chmodSync(dir, 0o700);
  const data = join(dir, 'data');
  pg('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8']);
  pg('pg_ctl', ['-D', data, '-w', '-l', join(dir, 'log'), '-o', `-k ${dir} -c listen_addresses=''`, 'start']);
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', dir, '-U', 'postgres'];
  const sql = (text) => execFileSync('psql', args, { input: text, stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();
  sql(`create role anon; create role authenticated; create role service_role;
       create schema extensions; create extension pgcrypto schema extensions;
       alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  for (const f of ['kanda_0003_shared_calendar', 'kanda_0004_calendar_names', 'kanda_0005_calendar_private_links']) {
    sql(readFileSync(join(root, `supabase/migrations/${f}.sql`), 'utf8'));
  }

  const quote = (v) => (v == null ? 'null' : `'${(typeof v === 'object' ? JSON.stringify(v) : String(v)).replaceAll("'", "''")}'`);
  const rpc = (name, body, role = 'anon') => new Promise((done) => {
    const named = Object.entries(body).map(([k, v]) => `${k} => ${quote(v)}`).join(', ');
    execFile('psql', [...args, '-c', `set role ${role}`, '-c', `select coalesce(to_jsonb(${name}(${named})), 'null')`],
      (err, out, errOut) => done(err
        ? { status: 400, body: { message: /ERROR:\s+(.*)/.exec(errOut)?.[1] ?? errOut } }
        : { status: 200, body: JSON.parse(out) }));
  });

  const state = { offline: false, wait: 0, calls: [] };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path.startsWith('/rpc/')) {
      let text = '';
      for await (const chunk of req) text += chunk;
      state.calls.push({ url: req.url, name: path.slice(5) });
      if (state.wait) await new Promise((ok) => setTimeout(ok, state.wait));
      if (state.offline) return req.socket.destroy();
      const r = await rpc(path.slice(5).replace(/\W/g, ''), JSON.parse(text));
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(r.body));
    }
    try {
      const file = join(root, normalize(path.endsWith('/') ? path + 'index.html' : path));
      const content = readFileSync(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
      res.end(content);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${server.address().port}`, sql, rpc, state,
    stop() {
      server.closeAllConnections();
      server.close();
      pg('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
