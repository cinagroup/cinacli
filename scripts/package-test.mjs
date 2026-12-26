import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = process.cwd();
const work = await mkdtemp(join(tmpdir(), 'cina smoke-'));
const windows = process.platform === 'win32';
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const pnpm = (args, cwd = work) =>
  process.env.npm_execpath?.includes('pnpm')
    ? exec(process.execPath, [process.env.npm_execpath, ...args], { cwd, timeout: 120000 })
    : exec('pnpm', args, { cwd, shell: windows, timeout: 120000 });
const secret = 'synthetic-never-print-817';
const seen = [];
const pending = Promise.withResolvers();

const server = createServer((req, res) => {
  seen.push({ url: req.url, credentials: !!(req.headers.authorization || req.headers.cookie) });
  const path = req.url.split('?')[0];
  const send = (data) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(data));
  };
  const origin = 'http://' + req.headers.host;
  switch (path) {
    case '/.well-known/openid-configuration':
      return send({
        issuer: origin,
        authorization_endpoint: origin + '/a',
        token_endpoint: origin + '/t',
        userinfo_endpoint: origin + '/u',
        jwks_uri: origin + '/j',
      });
    case '/api/session':
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Cloudflare Access is disabled.');
    case '/.well-known/oauth-protected-resource/mcp':
      res.statusCode = 404;
      return res.end();
    case '/catalog/models':
      return send({
        object: 'list',
        data: [],
        generated_at: new Date().toISOString(),
        billing_currency: 'CNY',
      });
    case '/api/products':
      return send({ status: 200, msg: secret, data: { list: [], count: 0 } });
    case '/api/product/detail/1':
      return send({ status: 400, msg: secret, data: null });
    case '/api/product/detail/3':
      pending.resolve();
      return;
    case '/api/product/detail/2':
      return;
    default:
      res.statusCode = 403;
      return res.end(secret);
  }
});
try {
  await pnpm(['pack', '--pack-destination', work], root);
  const tar = (await readdir(work)).find((name) => name.endsWith('.tgz'));
  assert(tar);
  const listing = (await exec('tar', ['-tf', tar], { cwd: work })).stdout.trim().split(/\r?\n/);
  assert(
    listing.every((name) =>
      /^package\/(dist\/|bin\/cina.mjs$|docs\/(commands\.md|profile\.schema\.json|(?:workflows|verification)\.zh-CN\.md|examples\/(sandbox|grant|shipment|edits)\.json)$|package.json$|README.md$)/.test(
        name,
      ),
    ),
  );
  assert(!listing.some((name) => name.includes('/generator/')));
  await writeFile(
    join(work, 'package.json'),
    JSON.stringify({ name: 'smoke-cina', private: true, dependencies: { [pkg.name]: 'file:./' + tar } }),
  );
  await writeFile(join(work, 'pnpm-workspace.yaml'), await readFile('pnpm-workspace.yaml', 'utf8'));
  const store = (await pnpm(['store', 'path'], root)).stdout.trim();
  await pnpm(['install', '--offline', '--ignore-scripts', '--store-dir', join(store, '..')]);
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: work,
    USERPROFILE: work,
    XDG_CONFIG_HOME: work,
    APPDATA: work,
    CI: 'false',
    CINA_TOKEN_USER_KEY: secret,
    CINA_SHOP_OUT_TOKEN: secret,
  };
  const bin = join(work, 'node_modules', '.bin');
  async function call(args, code = 0, name = 'cina', extra = {}) {
    const params = windows ? ['/d', '/s', '/c', name + '.cmd', ...args] : args;
    const result = await exec(windows ? 'cmd.exe' : join(bin, name), params, {
      cwd: work,
      env: { ...env, ...extra, PATH: bin + (windows ? ';' : ':') + env.PATH },
      timeout: 10000,
    }).catch((e) => e);
    assert.equal(result.code ?? 0, code, 'unexpected exit for ' + args[0] + ' ' + (result.code ?? 0));
    assert(!result.stdout.includes(secret) && !result.stderr.includes(secret));
    assert.equal(code ? result.stdout : result.stderr, '');
    return code ? JSON.parse(result.stderr).error.code : result.stdout;
  }
  const json = async (...args) => JSON.parse(await call(args)).data;
  for (const name of ['cina', 'cinacli'])
    assert.equal((await call(['--version'], 0, name)).trim(), pkg.version);
  const times = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    assert.match(await call(['--help']), /auth discover/);
    times.push(performance.now() - start);
  }
  const p95 = Math.ceil(times.sort((a, b) => a - b)[18]);
  console.log('help p95 (20 processes) ' + p95 + 'ms');
  if (process.env.CINA_PERF_GATE === '1') assert(p95 < 500);
  assert.equal((await json('cli', 'search', '查询公开模型'))[0].command, 'cina token catalog list');
  assert.equal((await json('schema', 'token', 'catalog', 'list')).id, 'token.catalog.list');
  assert.equal((await json('tools')).tools.length, 6);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const config = JSON.stringify({
    version: 1,
    environment: 'test',
    endpoints: { auth: url, seek: url, shopStore: url, tokenProxy: url, shopAdmin: url, shopKefu: url },
    features: { shopAdminWrites: true, shopKefuLive: true },
  });
  const file = windows ? '测试.json' : '测试 配置.json';
  await writeFile(join(work, file), config);
  await json('profile', 'add', 'demo', '--file', file, '--yes');
  await json('profile', 'use', 'demo');
  const profiles = join(
    work,
    windows ? 'Cina' : process.platform === 'darwin' ? 'Library/Application Support/Cina' : 'cina',
    'profiles.json',
  );
  assert(!(await readFile(profiles, 'utf8')).includes(secret));
  const files = join(work, 'node_modules', '@cinagroup', 'cli', 'docs', 'examples');
  for (const example of ['sandbox', 'edits', 'shipment', 'grant'])
    JSON.parse(await readFile(join(files, example + '.json'), 'utf8'));
  await json('doctor');
  assert.equal((await json('shop', 'products', 'list', '--dry-run', '--keyword', secret)).dryRun, true);
  assert.equal(await call(['auth', 'discover'], 2, 'cina', { CI: 'true' }), 'CONFIG_INVALID');
  const shopWrite = [
    'shop',
    'admin',
    'products',
    'set-visibility',
    '12',
    '--visible',
    'false',
    '--profile',
    'demo',
  ];
  assert.equal(await call(shopWrite, 4), 'CONFIRMATION_REQUIRED');
  assert.equal(
    await call(
      [
        'shop',
        'kefu',
        'chat',
        'send',
        '--uid',
        '42',
        '--peer-type',
        'member',
        '--input',
        '-',
        '--profile',
        'demo',
      ],
      4,
    ),
    'CONFIRMATION_REQUIRED',
  );
  assert.equal((await json(...shopWrite, '--dry-run')).parameters.visible, false);
  assert.equal(
    (await json('schema', 'shop', 'manager', 'assignments', 'commit')).fileSchema.additionalProperties,
    false,
  );
  const executable = join(work, 'node_modules', '@cinagroup', 'cli', 'bin', 'cina.mjs');
  function runProcess(args, input = '') {
    const child = spawn(process.execPath, [executable, ...args], {
      cwd: work,
      env,
      timeout: 10000,
      stdio: 'pipe',
    });
    let out = '',
      err = '';
    child.stdout.setEncoding('utf8').on('data', (s) => {
      out += s;
    });
    child.stderr.setEncoding('utf8').on('data', (s) => {
      err += s;
    });
    child.stdin.end(input);
    const done = once(child, 'close').then(([code]) => {
      assert(!out.includes(secret) && !err.includes(secret));
      return { code, out, err };
    });
    return { child, done };
  }
  const pipe = await runProcess(
    [
      'token',
      'chat',
      '--model',
      'demo',
      '--input',
      '-',
      '--max-tokens',
      '12',
      '--profile',
      'demo',
      '--dry-run',
    ],
    secret,
  ).done;
  assert.equal(pipe.code, 0);
  assert.equal(pipe.err, '');
  assert.deepEqual(JSON.parse(pipe.out).data.blocked, ['tokenInference']);
  assert.equal(seen.length, 0);
  assert.equal((await json('auth', 'discover')).issuer, url);
  assert.equal((await json('seek', 'status')).access, 'disabled');
  assert.deepEqual(await json('token', 'catalog', 'list', '--route-groups', 'default,free'), []);
  assert.deepEqual(await json('shop', 'products', 'list', '--keyword', '扳手', '--limit', '10'), []);
  assert.equal(await call(['shop', 'products', 'get', '1'], 6), 'BUSINESS_REJECTED');
  assert.equal(await call(['shop', 'products', 'get', '2', '--timeout-ms', '200'], 8), 'TIMEOUT');
  assert.equal(await call(['shop', 'products', 'get', '1', '--yes'], 2), 'INVALID_ARGUMENT');
  assert.equal(seen.length, 7);
  if (!windows) {
    const attempt = runProcess(['shop', 'products', 'get', '3']);
    await Promise.race([pending.promise, attempt.done]);
    attempt.child.kill('SIGINT');
    const interrupted = await attempt.done;
    assert.equal(interrupted.code, 130);
    assert.equal(interrupted.out, '');
    assert.equal(JSON.parse(interrupted.err).error.code, 'INTERRUPTED');
    assert.equal(seen.length, 8);
  }
  assert(!seen.some((x) => x.credentials));
  if (process.env.CINA_SAVE_PACKAGE === '1') {
    const { mkdir } = await import('node:fs/promises');
    await mkdir('artifacts', { recursive: true });
    const archive = await readFile(join(work, tar));
    const sha256 = createHash('sha256').update(archive).digest('hex');
    await writeFile(join('artifacts', tar), archive);
    await writeFile(join('artifacts', tar + '.sha256'), sha256 + '  ' + tar + '\n');
    console.log('Verified archive saved to artifacts/' + tar + ' (' + sha256 + ')');
  }
  console.log(tar + ' passed, ' + listing.length + ' files');
} finally {
  server.close();
  server.closeAllConnections();
  await rm(work, { recursive: true, force: true });
}
