-- 动画脚本（DSL JSON 原文入库，便于复盘与二次生成）
CREATE TABLE IF NOT EXISTS scripts (
  id          TEXT PRIMARY KEY,
  prompt      TEXT NOT NULL,
  dsl_json    TEXT NOT NULL,
  model       TEXT NOT NULL,
  source      TEXT NOT NULL,          -- ai | mock | fallback
  neurons     INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  play_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_scripts_created ON scripts(created_at DESC);
