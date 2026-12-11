import { hashPassword } from './auth.js';
import type { Database } from './db.js';

/** Demo data for local development. Every user's password is "password123". */
export async function seed(db: Database) {
  const passwordHash = await hashPassword('password123');
  const [ana, mihai, ioana] = await Promise.all(
    [
      ['Ana Popescu', 'ana@example.com'],
      ['Mihai Ionescu', 'mihai@example.com'],
      ['Ioana Radu', 'ioana@example.com'],
    ].map(([name, email]) => db.createUser({ name: name!, email: email!, passwordHash })),
  );

  const posts = [
    { author: ana!, title: 'Why DataLoader matters', body: 'Batching turns N+1 queries into 2.' },
    { author: mihai!, title: 'Cursor vs offset pagination', body: 'Keyset pagination stays stable.' },
    { author: ioana!, title: 'Securing GraphQL APIs', body: 'Depth limits, auth and masked errors.' },
    { author: ana!, title: 'Server-Sent Events for subscriptions', body: 'No WebSocket server needed.' },
  ];
  for (const p of posts) {
    const post = await db.createPost({ authorId: p.author.id, title: p.title, body: p.body });
    await db.addComment({ postId: post.id, authorId: mihai!.id, body: 'Great post!' });
  }
}
