# GraphQL Blog API

![CI](https://github.com/PetreCostin/graphql-blog-api/actions/workflows/ci.yml/badge.svg)

A GraphQL API for a blog (users, posts, comments, likes), built with **GraphQL Yoga + TypeScript**. It covers the problems real GraphQL servers have to solve: **N+1 queries, pagination, auth, query abuse and real-time updates**.

## Highlights

- **DataLoader batching:** listing 9 posts with authors, comments, comment authors and likes takes **4 database round trips instead of 37**. A test proves it by counting queries
- **Relay-style cursor pagination** (`edges`, `pageInfo`, `totalCount`) on `posts` and `User.posts`
- **JWT auth** (`jose`, HS256, 2h expiry) and scrypt password hashing with constant-time comparison
- **Field-level privacy:** `User.email` is only visible to that user
- **Authorization** with typed error codes (`UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `BAD_USER_INPUT`)
- **Query depth limiting:** a custom validation rule rejects deeply nested queries, including ones nested through fragments
- **Error masking:** unexpected exceptions never leak stack traces to clients
- **Subscriptions over Server-Sent Events** (`commentAdded`), with no separate WebSocket server
- Per-request loaders, so cached data never leaks between users

## Tech stack

Node.js 22 · TypeScript (strict) · GraphQL Yoga 6 · graphql-js 17 · DataLoader · jose · Vitest

## Getting started

```bash
npm install
npm run dev
```

Open GraphiQL at http://localhost:4000/graphql. Demo users are seeded (`ana@example.com` / `password123`).

```graphql
mutation {
  login(email: "ana@example.com", password: "password123") { token }
}

# Send the token as: Authorization: Bearer <token>
query Feed($after: String) {
  posts(first: 5, after: $after) {
    totalCount
    edges {
      node {
        title
        likeCount
        likedByMe
        author { name }
        comments { body author { name } }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}

subscription { commentAdded(postId: "<id>") { body author { name } } }
```

## How the N+1 problem is solved

```
Without DataLoader                     With DataLoader (per request)
SELECT posts            (1)            SELECT posts                        (1)
SELECT user WHERE id=1  (N)            SELECT users WHERE id IN (1,2,3)    (1)
SELECT comments ...     (N)            SELECT comments WHERE post IN (...) (1)
SELECT likes ...        (N)            SELECT likes WHERE post IN (...)    (1)
```

Resolvers call `ctx.loaders.user.load(id)`. DataLoader collects every `load` made in the same tick and sends them as one batch, and it removes duplicate IDs.

## Project structure

```
src/
  schema.graphql   SDL schema (schema-first)
  resolvers.ts     queries, mutations, subscriptions, field resolvers
  loaders.ts       DataLoader instances (one set per request)
  db.ts            in-memory data layer with batch methods and a query counter
  auth.ts          scrypt hashing, JWT sign/verify
  depthLimit.ts    custom GraphQL validation rule
  api.ts           Yoga server: context, plugins, error masking
  server.ts        HTTP server + demo seed data
tests/             13 tests: auth, pagination, batching, security, SSE subscription
```

The data layer has the same async batch interface a SQL repository would, so moving to PostgreSQL only means rewriting `db.ts`.

## Testing

```bash
npm test
npm run typecheck
```

## License

MIT
