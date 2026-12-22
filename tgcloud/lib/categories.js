// Content category helpers: built-in categories plus owner-managed custom
// categories persisted in the `categories` table.

import { db } from 'sdk';
import { asc } from 'sdk/db';
import { categories } from '../schema.js';
import {
  CATEGORY_ALIASES,
  CATEGORY_SLUG_PATTERN,
  CONTENT_CATEGORIES,
  CONTENT_CATEGORY_LABELS,
  DEFAULT_CONTENT_CATEGORY,
  LIMITS,
} from './constants.js';

export function slugifyCategoryName(name) {
  const raw = typeof name === 'string' ? name.trim().toLowerCase() : '';
  const slug = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, LIMITS.MAX_CATEGORY_LENGTH)
    .replace(/-+$/g, '');
  return slug;
}

export function canonicalCategory(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!raw) return DEFAULT_CONTENT_CATEGORY;
  if (CONTENT_CATEGORIES.includes(raw)) return raw;
  if (Object.prototype.hasOwnProperty.call(CATEGORY_ALIASES, raw)) return CATEGORY_ALIASES[raw];
  if (CATEGORY_SLUG_PATTERN.test(raw)) return raw;
  return null;
}

export async function listCustomCategories() {
  try {
    const rows = await db.select().from(categories).orderBy(asc(categories.id)).all();
    return rows || [];
  } catch {
    return [];
  }
}

export async function listAllCategories() {
  const custom = await listCustomCategories();
  const builtIn = CONTENT_CATEGORIES.map((slug) => ({
    slug,
    name: CONTENT_CATEGORY_LABELS[slug] || slug,
    isCustom: false,
  }));
  return [
    ...builtIn,
    ...custom.map((row) => ({ slug: row.slug, name: row.name, isCustom: true, id: row.id })),
  ];
}

export async function getCustomCategorySlugs() {
  const custom = await listCustomCategories();
  return custom.map((row) => row.slug);
}

export async function isKnownCategory(value, customSlugs = null) {
  const slug = canonicalCategory(value);
  if (!slug) return false;
  if (CONTENT_CATEGORIES.includes(slug)) return true;
  const slugs = Array.isArray(customSlugs) ? customSlugs : await getCustomCategorySlugs();
  return slugs.includes(slug);
}

export function resolveCategoryLabel(slug, customRows = []) {
  if (CONTENT_CATEGORY_LABELS[slug]) return CONTENT_CATEGORY_LABELS[slug];
  const match = (customRows || []).find((row) => row.slug === slug);
  return match ? match.name : slug;
}
