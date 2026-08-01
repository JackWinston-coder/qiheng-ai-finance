-- db/seed.sql
-- 初始 2 个账号（密码明文：周晓 qiheng@2026 / 沈一鸣 shen@2026）
-- must_change_password=TRUE 强制首次登录改密
-- bcrypt hash 用 cost=10 生成，运行时由 web 的 bcrypt 校验

INSERT INTO users (username, password_hash, display_name, must_change_password) VALUES
  ('zhouxiao', '$2b$10$l1.UoBCPnN6NZqW5wOrykejr1XhMUS4/qyLi0nhKo8HZrmXTWYhSe', '周晓', TRUE),
  ('shenyiming', '$2b$10$L5jkq2H68lYMIuapITcRMO8ohxOGzeVgZWlhpI28nPoNx9D/6iGsO', '沈一鸣', TRUE)
ON CONFLICT (username) DO NOTHING;
