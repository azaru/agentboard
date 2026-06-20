alter table project_integrations
  add column if not exists credentials_ciphertext text,
  add column if not exists credentials_iv text,
  add column if not exists credentials_tag text;
