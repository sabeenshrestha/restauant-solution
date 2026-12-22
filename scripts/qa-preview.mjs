import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { appEnvironment, includePreviewPath, loopbackOrigin, parsePreviewArgs } from './qa/config.mjs';
import { seedPreview } from './qa/fixtures.mjs';
import { guestServer, staffServer } from './qa/proxy.mjs';

const help = [
  'Run from the repository root with Node 24, npm and a local MongoDB 8 mongod binary.',
  'npm run qa:preview -- [--ref develop] [--mongod /path/to/mongod] [--minutes 30]',
  'For phone QA: set QA_GUEST_PUBLIC_ORIGIN in .env.qa.local and run npm run qa:phone.',
  'Or pass --public-origin https://your-test-origin.example to npm run qa:preview --.',
  'Forward that HTTPS origin only to the loopback guest port (34911), never the staff port.',
  'Optional ports: --staff-port 34910 --guest-port 34911 --app-port 34912',
  '                --guest-app-port 34913 --mongo-port 34914',
  'The disposable app does not receive local environment values or send real email.',
].join('\n');

async function bind(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}
async function close(server) {
  await new Promise(resolve => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

async function preview(config) {
  const { staffPort, guestPort, appPort, guestAppPort, mongoPort, publicOrigin } = config;
  for (const port of [staffPort, appPort, mongoPort, ...(publicOrigin ? [guestPort, guestAppPort] : [])]) {
    const reservation = createServer();
    try { await bind(reservation, port); }
    catch { throw new Error(`Loopback port ${port} is unavailable; choose another port.`); }
    await close(reservation);
  }

  const repository = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const revision = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${config.ref}^{commit}`],
    { cwd: repository, encoding: 'utf8' }).trim();
  const tree = execFileSync('git', ['ls-tree', '-rz', revision], { cwd: repository, encoding: 'utf8' });
  const paths = tree.split('\0').flatMap(line => {
    const split = line.indexOf('\t');
    const path = line.slice(split + 1);
    return split >= 0 && /^100(?:644|755) blob /.test(line) && includePreviewPath(path) ? [path] : [];
  });
  if (!paths.includes('package-lock.json') || !paths.includes('package.json')) throw new Error('Expected a locked Node app in the selected revision.');

  const root = await mkdtemp('/tmp/restaurant-qa-');
  const app = join(root, 'app'), artifacts = join(root, 'artifacts'), data = join(root, 'mongo');
  const home = join(root, 'home');
  const children = [], servers = [];
  let shuttingDown = false;
  let serviceFailure;
  const cleanup = async () => {
    shuttingDown = true;
    await Promise.all(servers.map(close));
    for (const { child } of children) if (child.exitCode === null) child.kill('SIGTERM');
    await Promise.race([Promise.all(children.map(({ finished }) => finished.catch(() => {}))), sleep(4000)]);
    for (const { child } of children) if (child.exitCode === null) child.kill('SIGKILL');
    await Promise.all(children.map(({ finished }) => finished.catch(() => {})));
    await rm(root, { recursive: true, force: true });
  };
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);

  function launch(bin, args, options = {}) {
    stop.signal.throwIfAborted();
    const log = options.log ? createWriteStream(join(root, options.log), { mode: 0o600 }) : null;
    log?.on('error', interrupt);
    const child = spawn(bin, args, { cwd: options.cwd ?? app, env: options.env ?? clean,
      stdio: options.stdout ? ['ignore', 'pipe', log ? 'pipe' : 'inherit']
        : log ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
    if (log) {
      if (!options.stdout) child.stdout.pipe(log, { end: false });
      child.stderr.pipe(log, { end: false });
    }
    const finished = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => { log?.end(); resolve(code); });
    });
    finished.catch(() => {});
    if (options.service) {
      function failed() {
        if (!shuttingDown && !stop.signal.aborted) {
          serviceFailure = `${options.log} stopped unexpectedly.`;
          stop.abort();
        }
      }
      finished.then(failed, failed);
    }
    children.push({ child, finished });
    return { child, finished };
  }
  async function checked(bin, args, options) {
    const task = launch(bin, args, options);
    const code = await task.finished;
    if (code !== 0) throw new Error(options?.message ?? `${bin} failed.`);
  }
  async function ready(port) {
    for (let i = 0; i < 40; i++) {
      stop.signal.throwIfAborted();
      try {
        const response = await fetch(loopbackOrigin(port), { signal: AbortSignal.timeout(2000) });
        if (response.ok || response.status === 404) return;
      } catch { /* App is still starting. */ }
      await sleep(300, undefined, { signal: stop.signal });
    }
    throw new Error('The selected test app did not start.');
  }

  // Installation must not inherit a user's npm credentials or config.
  const clean = { PATH: process.env.PATH, HOME: home, TMPDIR: root, NEXT_TELEMETRY_DISABLED: '1',
    NPM_CONFIG_USERCONFIG: join(home, 'npm-user.conf'), NPM_CONFIG_GLOBALCONFIG: join(home, 'npm-global.conf') };
  try {
    await Promise.all([mkdir(app), mkdir(artifacts), mkdir(data), mkdir(home)]);
    await Promise.all([writeFile(clean.NPM_CONFIG_USERCONFIG, ''), writeFile(clean.NPM_CONFIG_GLOBALCONFIG, '')]);
    // Git returns only allowlisted tracked files; untracked .env files and repository-local changes never enter the preview.
    const archive = execFileSync('git', ['archive', revision, '--', ...paths], { cwd: repository, maxBuffer: 64 * 1024 * 1024 });
    execFileSync('tar', ['-xf', '-', '-C', app], { input: archive });
    console.log(`Building isolated QA preview from ${config.ref} (${revision.slice(0, 7)})…`);
    await checked('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline']);
    const require = createRequire(join(app, 'package.json'));
    const { MongoClient, ObjectId } = require('mongodb');
    const { EncryptJWT } = require('jose');
    const localOrigin = loopbackOrigin(staffPort);
    const replicaSet = `restaurant-qa-${randomBytes(6).toString('hex')}`;
    const uri = `mongodb://127.0.0.1:${mongoPort}/?replicaSet=${replicaSet}&directConnection=true`;
    const socket = join(root, `mongodb-${mongoPort}.sock`);
    const privateUri = `mongodb://${encodeURIComponent(socket)}/?directConnection=true`;
    const database = 'restaurant_qa', issuer = 'https://qa-identity.example.invalid';
    const sessionKey = randomBytes(32);
    const base = { uri, database, issuer, key: sessionKey.toString('base64') };
    const nextBinary = require.resolve('next/dist/bin/next');
    await checked(process.execPath, [nextBinary, 'build', '--webpack'], {
      env: { ...appEnvironment({ ...base, mode: 'production', origin: publicOrigin || localOrigin }), HOME: home, TMPDIR: root },
      message: 'The selected commit could not build for QA.',
    });
    launch(config.mongod, ['--dbpath', data, '--port', String(mongoPort), '--bind_ip', '127.0.0.1',
      '--unixSocketPrefix', root, '--replSet', replicaSet], { log: 'mongod.log', service: true });
    let client;
    let connectionError;
    for (let i = 0; i < 30; i++) {
      stop.signal.throwIfAborted();
      let candidate;
      try {
        if ((await stat(socket)).isSocket()) {
          candidate = new MongoClient(privateUri, { serverSelectionTimeoutMS: 1000 });
          await candidate.connect();
          await candidate.db('admin').command({ hello: 1 });
          client = candidate;
          break;
        }
      } catch (error) {
        connectionError = error;
        await candidate?.close();
      }
      await sleep(300, undefined, { signal: stop.signal });
    }
    if (!client) {
      const log = await readFile(join(root, 'mongod.log'), 'utf8').catch(() => '');
      const messages = log.split('\n').flatMap(line => {
        try {
          const event = JSON.parse(line);
          return ['E', 'F'].includes(event.s) || event.msg === 'Listening on' ? [JSON.stringify(event)] : [];
        } catch { return []; }
      }).slice(-4).join('\n');
      throw new Error('Cannot start isolated MongoDB: ' + (connectionError?.message ?? 'socket unavailable') +
        (messages ? `\n${messages}` : ''));
    }
    let fixture;
    try {
      fixture = await seedPreview({ client, ObjectId, database, mongoPort, replicaSet, issuer, app, artifacts,
        qrOrigin: publicOrigin || localOrigin });
    } finally { await client.close(); }

    function startNext(port, origin, mode, log) {
      // Official dev origins allow HTTP loopback; phone routes run as a separate production process with an HTTPS origin.
      launch(process.execPath, [nextBinary, 'start', '--hostname', '127.0.0.1', '--port', String(port)],
        { log, env: { ...appEnvironment({ ...base, mode, origin }), HOME: home, TMPDIR: root }, service: true });
    }
    startNext(appPort, localOrigin, 'development', 'staff-next.log');
    if (publicOrigin) startNext(guestAppPort, publicOrigin, 'production', 'guest-next.log');
    await Promise.all([ready(appPort), ...(publicOrigin ? [ready(guestAppPort)] : [])]);
    const secret = randomBytes(18).toString('hex');
    const { issueStaffSession } = await import(pathToFileURL(join(app, 'src/server/staff-session.mjs')).href);
    const issueSession = async subject => {
      const sessionClient = new MongoClient(uri);
      try {
        if (issueStaffSession) return await issueStaffSession({ origin: localOrigin, issuer, key: sessionKey },
          { provider: issuer, subject }, config.minutes * 60 + 60, sessionClient.db(database));
        return await new EncryptJWT({ provider: issuer, subject }).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
          .setIssuer(localOrigin).setAudience('restaurant-staff').setIssuedAt()
          .setExpirationTime(Math.floor(Date.now() / 1000) + config.minutes * 60 + 60).encrypt(sessionKey);
      } finally { await sessionClient.close(); }
    };
    const destinations = { super_admin: '/staff/venues/qa-bistro/management',
      manager: '/staff/venues/qa-bistro/management', cook: '/staff/venues/qa-bistro/kitchen',
      runner: '/staff/venues/qa-bistro/runner', outside: '/staff/venues/qa-other/management' };
    const staff = staffServer({ port: appPort, localOrigin, secret, issueSession, destinations, maxAge: config.minutes * 60 });
    servers.push(staff);
    await bind(staff, staffPort);
    if (publicOrigin) {
      const phone = guestServer({ port: guestAppPort, publicOrigin, paths: new Set(Object.values(fixture.links).map(x => x.path)) });
      servers.push(phone);
      await bind(phone, guestPort);
    }
    const accounts = Object.fromEntries(Object.entries(fixture.roles).map(([name, label]) =>
      [label, `${localOrigin}/qa/${secret}/${name}`]));
    const expiresAt = new Date(Date.now() + config.minutes * 60_000).toISOString();
    const state = { revision, expiresAt, accounts, qr: fixture.links, menuSeeded: fixture.menuSeeded,
      ...(publicOrigin && { guestOnlyPort: guestPort }) };
    await writeFile(join(artifacts, 'preview.json'), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    console.log(JSON.stringify({ ...state, artifacts }, null, 2));
    console.log('Preview is ready. Use Ctrl+C to stop it before expiry.');
    await sleep(config.minutes * 60_000, undefined, { signal: stop.signal });
  } catch (error) {
    if (serviceFailure) throw new Error(serviceFailure);
    if (!stop.signal.aborted || (error.name !== 'AbortError' && error.code !== 'ABORT_ERR')) throw error;
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    await cleanup();
  }
}

if (process.argv.includes('--help')) {
  console.log(help);
} else {
  try { await preview(parsePreviewArgs(process.argv.slice(2), process.env)); }
  catch (error) {
    console.error(`QA preview: ${error.message}`);
    process.exitCode = 1;
  }
}
