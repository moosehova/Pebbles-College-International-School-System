-- Add attachment metadata to visitor/staff website live-chat messages.
-- Files continue to use the existing Firebase/local upload provider through storage.js.
ALTER TABLE website_chat_messages
  ADD COLUMN IF NOT EXISTS attachment_url TEXT,
  ADD COLUMN IF NOT EXISTS attachment_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS attachment_type VARCHAR(100),
  ADD COLUMN IF NOT EXISTS attachment_size BIGINT;

CREATE INDEX IF NOT EXISTS idx_website_chat_messages_attachments
  ON website_chat_messages (conversation_id, created_at)
  WHERE attachment_url IS NOT NULL;

-- Allow an attachment-only chat message without a text body.
ALTER TABLE website_chat_messages ALTER COLUMN body DROP NOT NULL;
