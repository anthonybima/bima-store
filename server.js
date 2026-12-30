import { createApp } from './lib/app.js';
import { loadConfig } from './lib/config.js';
import { hashPassword, readSecret } from './lib/password.js';

if (process.argv[2] === 'hash') {
  const password = await readSecret('Seller password: ');
  if (!password) {
    console.error('Empty password');
    process.exit(1);
  }
  console.log(await hashPassword(password));
} else {
  const app = await createApp(loadConfig(process.env));
  console.log(`listening on ${app.ports.join(', ')}`);
  const stop = () => app.close().then(() => process.exit(0));
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
