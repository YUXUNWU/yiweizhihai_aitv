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

-- 导出的 WebM 成片（对象本体在 R2，这里只存索引与元信息）
CREATE TABLE IF NOT EXISTS videos (
  id          TEXT PRIMARY KEY,
  script_id   TEXT NOT NULL REFERENCES scripts(id),
  r2_key      TEXT NOT NULL,
  size        INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_videos_created ON videos(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_script ON videos(script_id);
