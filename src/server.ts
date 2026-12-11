import { createServer } from 'node:http';
import { createApi } from './api.js';
import { seed } from './seed.js';

const port = Number(process.env.PORT ?? 4000);
const jwtSecret = process.env.JWT_SECRET ?? 'dev-only-secret-change-me-in-production!!';

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.error('JWT_SECRET must be set in production');
  process.exit(1);
}

const { yoga, db } = createApi({ jwtSecret });
if (process.env.SEED !== 'false') await seed(db);

const server = createServer(yoga);
server.listen(port, () => {
  console.log(`GraphQL API ready at http://localhost:${port}${yoga.graphqlEndpoint}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
