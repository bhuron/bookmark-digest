import { describe, it, expect, afterAll } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { runMigrations } from '../migrations.js';

const testRoot = path.resolve('./data/test-migrations-clean');
const dbPath = path.join(testRoot, 'nested', 'test.db');
const previousDbPath = process.env.DB_PATH;

describe('runMigrations', () => {
  afterAll(() => {
    if (previousDbPath === undefined) {
      delete process.env.DB_PATH;
    } else {
      process.env.DB_PATH = previousDbPath;
    }
    fs.rmSync(testRoot, { recursive: true, force: true });
  });

  it('creates the database directory on a clean checkout', () => {
    fs.rmSync(testRoot, { recursive: true, force: true });
    expect(fs.existsSync(path.dirname(dbPath))).toBe(false);

    process.env.DB_PATH = dbPath;
    runMigrations();

    expect(fs.existsSync(dbPath)).toBe(true);

    const db = new Database(dbPath, { readonly: true });
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM _migrations').get();
    db.close();

    expect(count).toBeGreaterThan(0);
  });
});
