// Test alias for `sdk/db`: the in-memory builder + database from db-mock.js.

import { createDb, __resetDatabase } from './db-mock.js';

const db = createDb();

export default db;
export { __resetDatabase as __resetDatabaseMock };
export {
  table, integer, text, real, boolean, json,
  index, uniqueIndex,
  sql,
  eq, ne, gt, gte, lt, lte, like, notLike,
  isNull, isNotNull, and, or, not, inArray, notInArray, between, notBetween,
  asc, desc, count, sum, avg, min, max,
} from './db-mock.js';
