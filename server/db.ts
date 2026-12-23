import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'

export type DB = Database.Database

export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL,
      username_key TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS friendships (
      requester_id INTEGER NOT NULL REFERENCES users(id),
      addressee_id INTEGER NOT NULL REFERENCES users(id),
      accepted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (requester_id, addressee_id),
      CHECK (requester_id <> addressee_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS friendship_pair
      ON friendships (min(requester_id, addressee_id), max(requester_id, addressee_id));
    CREATE TABLE IF NOT EXISTS practices (
      id TEXT PRIMARY KEY,
      board_count INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    -- kind是human、auto_pass或ben
    CREATE TABLE IF NOT EXISTS practice_seats (
      practice_id TEXT NOT NULL REFERENCES practices(id),
      seat TEXT NOT NULL CHECK (seat IN ('N','E','S','W')),
      kind TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      PRIMARY KEY (practice_id, seat),
      CHECK ((kind = 'human') = (user_id IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS seat_user ON practice_seats (user_id);
    CREATE TABLE IF NOT EXISTS boards (
      id INTEGER PRIMARY KEY,
      practice_id TEXT NOT NULL REFERENCES practices(id),
      number INTEGER NOT NULL,
      dealer TEXT NOT NULL,
      vul TEXT NOT NULL,
      north TEXT NOT NULL,
      east TEXT NOT NULL,
      south TEXT NOT NULL,
      west TEXT NOT NULL,
      finished_at INTEGER,
      UNIQUE (practice_id, number)
    );
    -- 四家的叫品都存，call是文字，包含X與XX
    CREATE TABLE IF NOT EXISTS calls (
      board_id INTEGER NOT NULL REFERENCES boards(id),
      idx INTEGER NOT NULL,
      seat TEXT NOT NULL,
      call TEXT NOT NULL,
      PRIMARY KEY (board_id, idx)
    );
    -- 機器人叫品的說明原文，由/explain取得
    CREATE TABLE IF NOT EXISTS call_meanings (
      board_id INTEGER NOT NULL REFERENCES boards(id),
      idx INTEGER NOT NULL,
      raw TEXT NOT NULL,
      PRIMARY KEY (board_id, idx)
    );
    -- 競叫的牌抽樣時放寬了多少，都是0表示沒有放寬
    CREATE TABLE IF NOT EXISTS samplings (
      board_id INTEGER PRIMARY KEY REFERENCES boards(id),
      relaxed_hcp INTEGER NOT NULL,
      relaxed_length INTEGER NOT NULL
    );
    -- 對手pass的牌在建立時就排入，競叫的牌要等叫完並取得所有說明才排入
    -- trick_counts存各王牌與莊家的墩數分布，平均得分由它算出
    CREATE TABLE IF NOT EXISTS analyses (
      board_id INTEGER PRIMARY KEY REFERENCES boards(id),
      status TEXT NOT NULL DEFAULT 'pending',
      trick_counts TEXT
    );
    CREATE INDEX IF NOT EXISTS analysis_status ON analyses (status);
  `)
  return db
}
