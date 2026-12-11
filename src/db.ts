import { randomUUID } from 'node:crypto';

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
}

export interface PostRecord {
  id: string;
  seq: number;
  authorId: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface CommentRecord {
  id: string;
  postId: string;
  authorId: string;
  body: string;
  createdAt: string;
}

/**
 * An in-memory "database" with async, batch-friendly methods. It counts the
 * queries it serves, so the tests can prove DataLoader removes N+1 queries.
 * Swap it for Postgres and the resolvers stay the same.
 */
export class Database {
  queryCount = 0;

  private users = new Map<string, UserRecord>();
  private posts = new Map<string, PostRecord>();
  private comments: CommentRecord[] = [];
  private likes = new Map<string, Set<string>>();
  private seq = 0;

  private async query<T>(fn: () => T): Promise<T> {
    this.queryCount++;
    return fn();
  }

  usersByIds(ids: readonly string[]) {
    return this.query(() => ids.map((id) => this.users.get(id)));
  }

  userByEmail(email: string) {
    return this.query(() => [...this.users.values()].find((u) => u.email === email));
  }

  createUser(data: Omit<UserRecord, 'id'>) {
    return this.query(() => {
      const user = { id: randomUUID(), ...data };
      this.users.set(user.id, user);
      return user;
    });
  }

  postsByIds(ids: readonly string[]) {
    return this.query(() => ids.map((id) => this.posts.get(id)));
  }

  /** Newest first. `beforeSeq` is the keyset cursor. */
  listPosts(opts: { first: number; beforeSeq?: number; authorId?: string }) {
    return this.query(() => {
      const matching = [...this.posts.values()]
        .filter((p) => !opts.authorId || p.authorId === opts.authorId)
        .sort((a, b) => b.seq - a.seq);
      const page = matching.filter((p) => opts.beforeSeq === undefined || p.seq < opts.beforeSeq);
      return {
        posts: page.slice(0, opts.first),
        hasNextPage: page.length > opts.first,
        totalCount: matching.length,
      };
    });
  }

  createPost(data: Pick<PostRecord, 'authorId' | 'title' | 'body'>) {
    return this.query(() => {
      const post = { id: randomUUID(), seq: ++this.seq, createdAt: new Date().toISOString(), ...data };
      this.posts.set(post.id, post);
      return post;
    });
  }

  deletePost(id: string) {
    return this.query(() => {
      this.posts.delete(id);
      this.likes.delete(id);
      this.comments = this.comments.filter((c) => c.postId !== id);
    });
  }

  commentsByPostIds(postIds: readonly string[]) {
    return this.query(() => postIds.map((id) => this.comments.filter((c) => c.postId === id)));
  }

  addComment(data: Pick<CommentRecord, 'postId' | 'authorId' | 'body'>) {
    return this.query(() => {
      const comment = { id: randomUUID(), createdAt: new Date().toISOString(), ...data };
      this.comments.push(comment);
      return comment;
    });
  }

  likesByPostIds(postIds: readonly string[]) {
    return this.query(() => postIds.map((id) => new Set(this.likes.get(id) ?? [])));
  }

  /** Returns true if the post is now liked. */
  toggleLike(postId: string, userId: string) {
    return this.query(() => {
      const set = this.likes.get(postId) ?? new Set<string>();
      this.likes.set(postId, set);
      if (set.delete(userId)) return false;
      set.add(userId);
      return true;
    });
  }
}
