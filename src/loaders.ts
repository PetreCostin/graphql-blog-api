import DataLoader from 'dataloader';
import type { Database } from './db.js';

/**
 * One set of loaders per request: every author/comment lookup made while
 * resolving a query is collected and sent to the database as one batch.
 * Without this, listing 50 posts with authors takes 51 queries (the N+1 problem).
 */
export function createLoaders(db: Database) {
  return {
    user: new DataLoader((ids: readonly string[]) => db.usersByIds(ids)),
    post: new DataLoader((ids: readonly string[]) => db.postsByIds(ids)),
    commentsByPost: new DataLoader((ids: readonly string[]) => db.commentsByPostIds(ids)),
    likesByPost: new DataLoader((ids: readonly string[]) => db.likesByPostIds(ids)),
  };
}

export type Loaders = ReturnType<typeof createLoaders>;
