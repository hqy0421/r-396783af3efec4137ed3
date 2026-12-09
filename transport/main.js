import { listenLocal } from './server.js';

const port = Number(process.env.PORT || 4077);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new RangeError('PORT must be an integer from 0 through 65535');
}
const app = await listenLocal(port);
process.stdout.write('StreamFirst listening at ' + app.url + '\n');
function close() {
  app.server.close();
  app.server.closeAllConnections();
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
