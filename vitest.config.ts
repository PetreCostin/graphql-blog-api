import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    server: {
      deps: {
        // graphql ships separate "development" and production builds. Inlining the
        // GraphQL packages makes the tests and the library load the same build,
        // so `instanceof GraphQLError` works across them.
        inline: [/graphql/, /@envelop/],
      },
    },
  },
});
