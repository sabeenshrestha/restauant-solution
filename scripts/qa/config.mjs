const portNames = ['--staff-port', '--guest-port', '--app-port', '--guest-app-port', '--mongo-port'];
const defaults = [34910, 34911, 34912, 34913, 34914];
const allowed = new Set(['--ref', '--mongod', '--public-origin', '--minutes', ...portNames]);

export function parsePreviewArgs(args, env = {}) {
  const phoneMode = args[0] === '--phone';
  if (phoneMode) args = args.slice(1);
  const flags = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i], value = args[i + 1];
    if (!allowed.has(name) || flags.has(name) || !value || value.startsWith('--')) {
      throw new Error('Use --help to see valid QA preview options.');
    }
    flags.set(name, value);
  }
  const ports = portNames.map((name, i) => {
    const value = flags.get(name) ?? String(defaults[i]);
    if (!/^\d{4,5}$/.test(value) || Number(value) < 1024 || Number(value) > 65535)
      throw new Error('Choose ports between 1024 and 65535.');
    return Number(value);
  });
  if (new Set(ports).size !== ports.length) throw new Error('Choose a different port for each preview service.');
  const duration = flags.get('--minutes') ?? '30';
  if (!/^\d{1,2}$/.test(duration) || Number(duration) < 1 || Number(duration) > 90)
    throw new Error('The preview can run for 1 to 90 minutes.');
  let publicOrigin = '';
  const rawOrigin = flags.get('--public-origin') ?? (phoneMode ? env.QA_GUEST_PUBLIC_ORIGIN : undefined);
  if (phoneMode && !rawOrigin?.trim())
    throw new Error('Set QA_GUEST_PUBLIC_ORIGIN in .env.qa.local to your guest tunnel HTTPS URL.');
  if ((phoneMode || rawOrigin !== undefined) && env.VERCEL === '1')
    throw new Error('Phone QR QA is only available on your local computer.');
  if (rawOrigin !== undefined) {
    let url;
    try { url = new URL(rawOrigin); }
    catch { throw new Error('Phone QA needs a bare HTTPS origin reachable from the phone.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' ||
        url.search || url.hash || !url.hostname.includes('.') || url.hostname === '127.0.0.1')
      throw new Error('Phone QA needs a bare HTTPS origin reachable from the phone.');
    publicOrigin = url.origin;
  }
  const [staffPort, guestPort, appPort, guestAppPort, mongoPort] = ports;
  return { ref: flags.get('--ref') ?? 'develop', mongod: flags.get('--mongod') ?? 'mongod',
    minutes: Number(duration), staffPort, guestPort, appPort, guestAppPort, mongoPort, publicOrigin };
}

const rootFiles = /^(?:package(?:-lock)?\.json|tsconfig\.json|(?:next|postcss|tailwind)\.config\.[a-z]+)$/i;
const appTree = /^(?:src|public|scripts)\//;
const blockedSegment = /^(?:\.|credentials?(?:\.|$)|secrets?(?:\.|$)|node_modules$|build$|dist$|coverage$)/i;

export function includePreviewPath(path) {
  if (rootFiles.test(path)) return true;
  if (!appTree.test(path)) return false;
  if (path.split('/').some(segment => blockedSegment.test(segment)) ||
      /\.(?:pem|key|pfx|p12|tsbuildinfo)$/i.test(path)) return false;
  return true;
}

export const loopbackOrigin = port => `http://127.0.0.1:${port}`;

export function appEnvironment({ origin, mode, uri, database, issuer, key }) {
  return { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, NODE_ENV: mode, NEXT_TELEMETRY_DISABLED: '1',
    STAFF_APP_URL: origin, STAFF_ISSUER: issuer, STAFF_CLIENT_ID: 'fixture-only',
    STAFF_CLIENT_SECRET: 'fixture-only', STAFF_SESSION_KEY: key, MONGODB_URI: uri, MONGODB_DATABASE: database,
    FEEDBACK_QR_ENABLED: 'true', FEEDBACK_EMAIL_ENABLED: 'false',
    ...(mode === 'development' && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{3,4}$/.test(origin) &&
      database === 'restaurant_qa' && issuer === 'https://qa-identity.example.invalid' && { STAFF_REFUND_SIMULATION: '1' }) };
}
