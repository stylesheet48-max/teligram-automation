// endpoints/getCategories.js — allowed content categories with real counts.

import { db } from 'sdk';
import { sql } from 'sdk/db';
import { content } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { CONTENT_CATEGORIES } from '../lib/constants.js';

export default defineEndpoint('getCategories', async () => {
  const rows = await db.select({ category: content.category, n: sql`count(*)` })
    .from(content)
    .groupBy(content.category)
    .all();
  const counts = new Map();
  for (const row of rows) counts.set(row.category || 'general', Number(row.n) || 0);
  return {
    categories: CONTENT_CATEGORIES.map((name) => ({ name, count: counts.get(name) || 0 })),
    generatedAt: new Date().toISOString(),
  };
});
