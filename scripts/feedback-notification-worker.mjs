import { setTimeout as sleep } from 'node:timers/promises';
import { MongoClient } from 'mongodb';
import { notificationConfig, processFeedbackNotification, resendFeedback } from '../src/server/feedback-notifications.mjs';

async function run() {
  const config = notificationConfig();
  if (!config) {
    console.log('Feedback email is disabled.');
    return;
  }
  const { MONGODB_URI: uri, MONGODB_DATABASE: database } = process.env;
  if (!uri || !database) throw new Error('Database is not configured.');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  let stopping = false;
  const stop = () => { stopping = true; };
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, stop);
  try {
    const db = client.db(database);
    const sender = { ...config, send: resendFeedback(config.apiKey) };
    const watch = process.argv.includes('--watch');
    let processed = 0;
    while (!stopping && (watch || processed < 100)) {
      if (await processFeedbackNotification(db, sender)) processed++;
      else if (watch) await sleep(2500);
      else break;
    }
    console.log('Feedback notification worker processed ' + processed + ' jobs.');
  } finally {
    await client.close();
  }
}

try { await run(); }
catch {
  // Deployment logging must not include connection strings, email contents, or provider response bodies.
  console.error('Feedback worker stopped; check its database, HTTPS origin and sender configuration.');
  process.exitCode = 1;
}
