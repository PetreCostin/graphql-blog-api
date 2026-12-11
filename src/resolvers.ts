import type { PubSub } from 'graphql-yoga';
import { hashPassword, signToken, verifyPassword } from './auth.js';
import type { CommentRecord, Database, PostRecord, UserRecord } from './db.js';
import { badInput, forbidden, notFound, unauthenticated } from './errors.js';
import type { Loaders } from './loaders.js';

export type Topics = { commentAdded: [postId: string, payload: CommentRecord] };

export interface Context {
  db: Database;
  loaders: Loaders;
  user?: UserRecord;
  pubsub: PubSub<Topics>;
  secret: Uint8Array;
}

type PageArgs = { first?: number; after?: string | null };

const encodeCursor = (post: PostRecord) => Buffer.from(`post:${post.seq}`).toString('base64url');

function decodeCursor(cursor: string): number {
  const match = /^post:(\d+)$/.exec(Buffer.from(cursor, 'base64url').toString());
  if (!match) throw badInput('Invalid cursor');
  return Number(match[1]);
}

async function postConnection(ctx: Context, args: PageArgs & { authorId?: string | null }) {
  const first = args.first ?? 10;
  if (first < 1 || first > 50) throw badInput('first must be between 1 and 50');

  const page = await ctx.db.listPosts({
    first,
    beforeSeq: args.after ? decodeCursor(args.after) : undefined,
    authorId: args.authorId ?? undefined,
  });
  // Prime the loader so `post(id)` lookups later in the query are free.
  page.posts.forEach((p) => ctx.loaders.post.prime(p.id, p));

  const edges = page.posts.map((node) => ({ cursor: encodeCursor(node), node }));
  return {
    edges,
    totalCount: page.totalCount,
    pageInfo: { hasNextPage: page.hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
  };
}

function requireUser(ctx: Context): UserRecord {
  if (!ctx.user) throw unauthenticated();
  return ctx.user;
}

async function requirePost(ctx: Context, id: string): Promise<PostRecord> {
  const post = await ctx.loaders.post.load(id);
  if (!post) throw notFound('Post');
  return post;
}

async function authPayload(ctx: Context, user: UserRecord) {
  return { token: await signToken(user.id, ctx.secret), user };
}

export const resolvers = {
  Query: {
    me: (_: unknown, __: unknown, ctx: Context) => ctx.user ?? null,
    user: (_: unknown, { id }: { id: string }, ctx: Context) => ctx.loaders.user.load(id),
    post: (_: unknown, { id }: { id: string }, ctx: Context) => ctx.loaders.post.load(id),
    posts: (_: unknown, args: PageArgs & { authorId?: string }, ctx: Context) => postConnection(ctx, args),
  },

  Mutation: {
    async signUp(_: unknown, { input }: { input: { name: string; email: string; password: string } }, ctx: Context) {
      const email = input.email.trim().toLowerCase();
      const name = input.name.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badInput('Email is invalid');
      if (name.length < 2) throw badInput('Name must have at least 2 characters');
      if (input.password.length < 8) throw badInput('Password must have at least 8 characters');
      if (await ctx.db.userByEmail(email)) throw badInput('Email is already registered');

      const user = await ctx.db.createUser({ name, email, passwordHash: await hashPassword(input.password) });
      return authPayload(ctx, user);
    },

    async login(_: unknown, { email, password }: { email: string; password: string }, ctx: Context) {
      const user = await ctx.db.userByEmail(email.trim().toLowerCase());
      // Same error for unknown email and wrong password: don't reveal which emails exist.
      if (!user || !(await verifyPassword(password, user.passwordHash))) {
        throw unauthenticated();
      }
      return authPayload(ctx, user);
    },

    async createPost(_: unknown, { input }: { input: { title: string; body: string } }, ctx: Context) {
      const user = requireUser(ctx);
      const title = input.title.trim();
      if (!title || title.length > 200) throw badInput('Title must have 1-200 characters');
      if (!input.body.trim()) throw badInput('Body cannot be empty');
      return ctx.db.createPost({ authorId: user.id, title, body: input.body.trim() });
    },

    async deletePost(_: unknown, { id }: { id: string }, ctx: Context) {
      const user = requireUser(ctx);
      const post = await requirePost(ctx, id);
      if (post.authorId !== user.id) throw forbidden('Only the author can delete this post');
      await ctx.db.deletePost(id);
      return id;
    },

    async addComment(_: unknown, { postId, body }: { postId: string; body: string }, ctx: Context) {
      const user = requireUser(ctx);
      await requirePost(ctx, postId);
      if (!body.trim() || body.length > 2000) throw badInput('Comment must have 1-2000 characters');

      const comment = await ctx.db.addComment({ postId, authorId: user.id, body: body.trim() });
      ctx.pubsub.publish('commentAdded', postId, comment);
      return comment;
    },

    async toggleLike(_: unknown, { postId }: { postId: string }, ctx: Context) {
      const user = requireUser(ctx);
      const post = await requirePost(ctx, postId);
      await ctx.db.toggleLike(postId, user.id);
      ctx.loaders.likesByPost.clear(postId);
      return post;
    },
  },

  Subscription: {
    commentAdded: {
      subscribe: (_: unknown, { postId }: { postId: string }, ctx: Context) =>
        ctx.pubsub.subscribe('commentAdded', postId),
      resolve: (payload: CommentRecord) => payload,
    },
  },

  User: {
    email: (user: UserRecord, _: unknown, ctx: Context) => (ctx.user?.id === user.id ? user.email : null),
    posts: (user: UserRecord, args: PageArgs, ctx: Context) => postConnection(ctx, { ...args, authorId: user.id }),
  },

  Post: {
    author: (post: PostRecord, _: unknown, ctx: Context) => ctx.loaders.user.load(post.authorId),
    comments: (post: PostRecord, _: unknown, ctx: Context) => ctx.loaders.commentsByPost.load(post.id),
    likeCount: async (post: PostRecord, _: unknown, ctx: Context) => (await ctx.loaders.likesByPost.load(post.id)).size,
    likedByMe: async (post: PostRecord, _: unknown, ctx: Context) =>
      ctx.user ? (await ctx.loaders.likesByPost.load(post.id)).has(ctx.user.id) : false,
  },

  Comment: {
    author: (comment: CommentRecord, _: unknown, ctx: Context) => ctx.loaders.user.load(comment.authorId),
    post: (comment: CommentRecord, _: unknown, ctx: Context) => ctx.loaders.post.load(comment.postId),
  },
};
