// endpoints/getGroups.js — configured source group and destination channel.

import { db } from 'sdk';
import { asc, desc } from 'sdk/db';
import { groups } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { groupDto } from '../lib/serializers.js';

export default defineEndpoint('getGroups', async () => {
  const rows = await db.select().from(groups)
    .orderBy(asc(groups.groupType), desc(groups.id))
    .all();
  return {
    groups: rows.map(groupDto),
    limits: {
      maxActiveSourceGroups: 1,
      maxActiveDestinationGroups: 1,
    },
  };
});
