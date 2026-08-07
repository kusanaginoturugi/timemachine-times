import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
test('MVP schema contains the provenance tables', async () => {
  const sql = await readFile(new URL('../migrations/0001_initial.sql', import.meta.url), 'utf8');
  for (const table of ['source_items', 'events', 'generation_jobs', 'articles', 'article_sources']) assert.match(sql, new RegExp(`CREATE TABLE ${table}`));
});
