import { resolveSrv } from 'node:dns/promises';

const hostPattern = /^privacy-ledger-preview\.[a-z0-9]{1,20}\.mongodb\.net$/;
export function atlasDrillArgs(args) {
  if (args.length !== 3) throw Error('Supply the Atlas hostname and two distinct drill usernames.');
  const [host, writer, reader] = args;
  if (!hostPattern.test(host) || ![writer, reader].every(value => /^[a-zA-Z0-9_-]{1,64}$/.test(value)) ||
      writer.toLowerCase() === reader.toLowerCase()) throw Error('Use a dedicated Atlas SRV hostname and separate drill accounts.');
  return { host, writer, reader };
}

export async function assertAtlasDns(host, lookup = resolveSrv) {
  if (!hostPattern.test(host)) throw Error('Invalid Atlas hostname.');
  const rows = await lookup('_mongodb._tcp.' + host);
  if (!rows.length || rows.some(row => !row.name.toLowerCase().replace(/\.$/, '').endsWith('.mongodb.net')))
    throw Error('Expected Atlas-only SRV targets.');
}

async function hidden(label) {
  const { stdin, stderr } = process;
  if (!stdin.isTTY || !stderr.isTTY || !stdin.setRawMode) throw Error('Use an interactive terminal; do not pipe passwords.');
  stderr.write(label);
  stdin.setRawMode(true);
  stdin.resume();
  try {
    return await new Promise((resolve, reject) => {
      const bytes = [];
      function receive(chunk) {
        for (const byte of chunk) {
          if (byte === 3 || byte === 4 || byte === 10 || byte === 13 || bytes.length >= 512) {
            stdin.off('data', receive);
            const value = Buffer.from(bytes).toString('utf8');
            bytes.fill(0);
            if (!value || (byte !== 10 && byte !== 13)) reject(Error('Password entry cancelled or invalid.'));
            else resolve(value);
            return;
          }
          if (byte === 8 || byte === 127) bytes.pop();
          else if (byte >= 32) bytes.push(byte);
        }
      }
      stdin.on('data', receive);
    });
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
    stderr.write('\n');
  }
}

export async function atlasDrillCredentials({host, writer, reader}) {
  await assertAtlasDns(host);
  const writerPassword = await hidden('Temporary Atlas writer password (hidden): ');
  const readerPassword = await hidden('Temporary Atlas reader password (hidden): ');
  // This is a local input sanity check, not authentication or a password-storage operation.
  // Compare the two newly typed values without generating any password-derived data.
  if (writerPassword === readerPassword) throw Error('Use different passwords.');
  const uri = (name, password) => 'mongodb+srv://' + encodeURIComponent(name) + ':' +
    encodeURIComponent(password) + '@' + host + '/?tls=true&authSource=admin';
  return { writerUri: uri(writer, writerPassword), readerUri: uri(reader, readerPassword) };
}

// Never return driver-supplied messages: they may contain endpoint or account details.
export function atlasDrillFailure(error) {
  const message = typeof error?.message === 'string' ? error.message.toLowerCase() : '';
  if (error?.code === 18 || /(?:authentication failed|bad auth|auth failed|invalid credentials)/.test(message))
    return 'authentication failed';
  if (error?.code === 13 || /(?:not authorized|unauthorized|not allowed to|permission denied)/.test(message))
    return 'operation not permitted';
  if (/Mongo(?:ServerSelection|Network|NetworkTimeout)Error/.test(error?.name ?? '') ||
      ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN'].includes(error?.code))
    return 'network or endpoint unavailable';
  return 'database or drill check failed';
}
