import { readFileSync } from 'node:fs';
import { createPubSub, createSchema, createYoga, type Plugin } from 'graphql-yoga';
import { verifyToken } from './auth.js';
import { Database } from './db.js';
import { depthLimit } from './depthLimit.js';
import { createLoaders } from './loaders.js';
import { resolvers, type Context, type Topics } from './resolvers.js';

const typeDefs = readFileSync(new URL('./schema.graphql', import.meta.url), 'utf8');

export interface ApiOptions {
  db?: Database;
  jwtSecret: string;
  maxDepth?: number;
}

export function createApi({ db = new Database(), jwtSecret, maxDepth = 10 }: ApiOptions) {
  const secret = new TextEncoder().encode(jwtSecret);
  const pubsub = createPubSub<Topics>();

  const depthLimitPlugin: Plugin = {
    onValidate({ addValidationRule }) {
      addValidationRule(depthLimit(maxDepth));
    },
  };

  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  const yoga = createYoga<{}, Context>({
    schema: createSchema<Context>({ typeDefs, resolvers }),
    graphiql: true,
    // Unexpected errors are hidden from clients. GraphQLErrors we throw on purpose are shown.
    maskedErrors: true,
    plugins: [depthLimitPlugin],
    context: async ({ request }): Promise<Context> => {
      const loaders = createLoaders(db); // fresh per request: no data leaks between users
      const header = request.headers.get('authorization');
      const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
      const userId = token ? await verifyToken(token, secret) : null;
      const user = userId ? await loaders.user.load(userId) : undefined;
      return { db, loaders, user, pubsub, secret };
    },
  });

  return { yoga, db };
}
