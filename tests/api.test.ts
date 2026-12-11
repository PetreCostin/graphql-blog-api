import { describe, expect, it } from 'vitest';
import { createApi } from '../src/api.js';

type Result = { data?: any; errors?: { message: string; extensions?: { code?: string } }[] };

function setup() {
  const { yoga, db } = createApi({ jwtSecret: 'test-secret-that-is-long-enough-123' });

  async function gql(query: string, variables: Record<string, unknown> = {}, token?: string): Promise<Result> {
    const res = await yoga.fetch('http://localhost/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ query, variables }),
    });
    return res.json() as Promise<Result>;
  }

  async function signUp(name: string, email: string) {
    const res = await gql(
      `mutation($input: SignUpInput!) { signUp(input: $input) { token user { id } } }`,
      { input: { name, email, password: 'password123' } },
    );
    return res.data.signUp as { token: string; user: { id: string } };
  }

  async function createPost(token: string, title: string) {
    const res = await gql(
      `mutation($input: CreatePostInput!) { createPost(input: $input) { id } }`,
      { input: { title, body: `Body of ${title}` } },
      token,
    );
    return res.data.createPost.id as string;
  }

  return { yoga, db, gql, signUp, createPost };
}

const code = (r: Result) => r.errors?.[0]?.extensions?.code;

describe('auth', () => {
  it('signs up, logs in and returns the current user', async () => {
    const { gql, signUp } = setup();
    await signUp('Ana Popescu', 'ana@example.com');

    const login = await gql(`mutation { login(email: "ANA@example.com", password: "password123") { token } }`);
    const me = await gql(`{ me { name email } }`, {}, login.data.login.token);
    expect(me.data.me).toEqual({ name: 'Ana Popescu', email: 'ana@example.com' });
  });

  it('rejects wrong passwords and invalid tokens', async () => {
    const { gql, signUp } = setup();
    await signUp('Ana Popescu', 'ana@example.com');

    expect(code(await gql(`mutation { login(email: "ana@example.com", password: "nope") { token } }`))).toBe(
      'UNAUTHENTICATED',
    );
    expect((await gql(`{ me { id } }`, {}, 'forged.token.value')).data.me).toBeNull();
  });

  it('validates sign-up input', async () => {
    const { gql, signUp } = setup();
    await signUp('Ana Popescu', 'ana@example.com');
    const mutation = `mutation($input: SignUpInput!) { signUp(input: $input) { token } }`;

    const duplicate = await gql(mutation, { input: { name: 'Ana', email: 'ana@example.com', password: 'password123' } });
    const weak = await gql(mutation, { input: { name: 'Bob', email: 'bob@example.com', password: 'short' } });
    expect(code(duplicate)).toBe('BAD_USER_INPUT');
    expect(weak.errors?.[0]?.message).toMatch(/at least 8/);
  });

  it('only shows a user their own email', async () => {
    const { gql, signUp } = setup();
    const ana = await signUp('Ana Popescu', 'ana@example.com');
    const bob = await signUp('Bob Smith', 'bob@example.com');

    const res = await gql(`query($id: ID!) { user(id: $id) { name email } }`, { id: ana.user.id }, bob.token);
    expect(res.data.user).toEqual({ name: 'Ana Popescu', email: null });
  });
});

describe('posts', () => {
  it('requires authentication to create a post', async () => {
    const { gql } = setup();
    const res = await gql(`mutation { createPost(input: { title: "x", body: "y" }) { id } }`);
    expect(code(res)).toBe('UNAUTHENTICATED');
  });

  it('paginates newest first with Relay cursors', async () => {
    const { gql, signUp, createPost } = setup();
    const { token } = await signUp('Ana Popescu', 'ana@example.com');
    for (let i = 1; i <= 5; i++) await createPost(token, `Post ${i}`);

    const titles: string[] = [];
    let after: string | null = null;
    let hasNextPage = true;
    while (hasNextPage) {
      const res = await gql(
        `query($after: String) { posts(first: 2, after: $after) {
           totalCount edges { node { title } } pageInfo { hasNextPage endCursor } } }`,
        { after },
      );
      const conn = res.data.posts;
      expect(conn.totalCount).toBe(5);
      titles.push(...conn.edges.map((e: { node: { title: string } }) => e.node.title));
      ({ hasNextPage, endCursor: after } = conn.pageInfo);
    }
    expect(titles).toEqual(['Post 5', 'Post 4', 'Post 3', 'Post 2', 'Post 1']);
  });

  it('batches nested lookups with DataLoader (no N+1 queries)', async () => {
    const { gql, signUp, createPost, db } = setup();
    const users = await Promise.all(
      ['ana', 'bob', 'cris'].map((n) => signUp(`${n} tester`, `${n}@example.com`)),
    );
    for (let i = 0; i < 9; i++) {
      const user = users[i % 3]!;
      const postId = await createPost(user.token, `Post ${i}`);
      await gql(`mutation($id: ID!) { addComment(postId: $id, body: "hi") { id } }`, { id: postId }, users[(i + 1) % 3]!.token);
    }

    const before = db.queryCount;
    const res = await gql(`{ posts(first: 9) { edges { node {
      title likeCount author { name } comments { body author { name } } } } } }`);
    const queries = db.queryCount - before;

    expect(res.errors).toBeUndefined();
    expect(res.data.posts.edges).toHaveLength(9);
    // list + authors + comments + likes (+ comment authors, already cached) = 4 batched queries.
    // Without DataLoader this query would need 1 + 9 + 9 + 9 + 9 = 37.
    expect(queries).toBeLessThanOrEqual(5);
  });

  it('toggles likes per user', async () => {
    const { gql, signUp, createPost } = setup();
    const ana = await signUp('Ana Popescu', 'ana@example.com');
    const id = await createPost(ana.token, 'Hello');
    const like = `mutation($id: ID!) { toggleLike(postId: $id) { likeCount likedByMe } }`;

    expect((await gql(like, { id }, ana.token)).data.toggleLike).toEqual({ likeCount: 1, likedByMe: true });
    expect((await gql(like, { id }, ana.token)).data.toggleLike).toEqual({ likeCount: 0, likedByMe: false });
  });

  it('only lets the author delete a post', async () => {
    const { gql, signUp, createPost } = setup();
    const ana = await signUp('Ana Popescu', 'ana@example.com');
    const bob = await signUp('Bob Smith', 'bob@example.com');
    const id = await createPost(ana.token, 'Mine');
    const del = `mutation($id: ID!) { deletePost(id: $id) }`;

    expect(code(await gql(del, { id }, bob.token))).toBe('FORBIDDEN');
    expect((await gql(del, { id }, ana.token)).data.deletePost).toBe(id);
    expect(code(await gql(`mutation($id: ID!) { toggleLike(postId: $id) { id } }`, { id }, ana.token))).toBe('NOT_FOUND');
  });

  it('rejects an invalid cursor', async () => {
    const { gql } = setup();
    expect(code(await gql(`{ posts(after: "garbage") { totalCount } }`))).toBe('BAD_USER_INPUT');
  });
});

describe('security', () => {
  it('rejects queries that are nested too deeply', async () => {
    const { gql } = setup();
    const deep = `{ posts { edges { node { author { posts { edges { node { author {
      posts { edges { node { title } } } } } } } } } } } }`;
    const res = await gql(deep);
    expect(code(res)).toBe('DEPTH_LIMIT_EXCEEDED');
    expect(res.data).toBeUndefined();
  });

  it('counts depth through fragments', async () => {
    const { gql } = setup();
    const res = await gql(`
      fragment Deep on Post { author { posts { edges { node { author { posts { edges { node { title } } } } } } } } }
      { posts { edges { node { ...Deep } } } }`);
    expect(code(res)).toBe('DEPTH_LIMIT_EXCEEDED');
  });
});

describe('subscriptions', () => {
  it('streams new comments over Server-Sent Events', async () => {
    const { yoga, gql, signUp, createPost } = setup();
    const ana = await signUp('Ana Popescu', 'ana@example.com');
    const postId = await createPost(ana.token, 'Live post');

    const res = await yoga.fetch('http://localhost/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({
        query: `subscription($id: ID!) { commentAdded(postId: $id) { body author { name } } }`,
        variables: { id: postId },
      }),
    });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    // Start reading first: the subscription is registered when the stream is pulled.
    const received = (async () => {
      let text = '';
      while (!text.includes('First!')) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value);
      }
      return text;
    })();
    await new Promise((r) => setTimeout(r, 50));

    await gql(`mutation($id: ID!) { addComment(postId: $id, body: "First!") { id } }`, { id: postId }, ana.token);

    const text = await received;
    await reader.cancel();
    expect(text).toContain('"body":"First!"');
    expect(text).toContain('"name":"Ana Popescu"');
  });
});
