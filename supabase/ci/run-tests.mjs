// The database checks, on every pull request: every migration in order, each one twice (CLAUDE.md: migrations are
// pasted into the SQL Editor by hand, so they must be safe to run twice), then every supabase/scripts/test_*.sql.
// It runs on PGlite, real Postgres compiled to run inside Node, so it needs no database, keys or Docker and takes a
// few seconds. Locally: `cd supabase/ci && npm ci && npm test`.
//
// Supabase's own schemas (auth, storage, cron, net, vault) don't exist here, so STUBS below makes the small parts
// of them the migrations and tests use. If a new migration uses another piece of Supabase, add it there.

import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, "..", "migrations");
const testsDir = path.join(here, "..", "scripts");

// Written before the "safe to run twice" rule and already applied everywhere, so only these skip the second run
const NOT_TWICE_SAFE = new Set([
  "20261026065713_create_deadlines.sql",
  "20261118000000_unique_deadlines.sql",
  "20261118120000_shared_syllabi.sql",
]);

const STUBS = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE supabase_auth_admin;
CREATE ROLE supabase_storage_admin; CREATE ROLE authenticator;
CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions; CREATE SCHEMA cron; CREATE SCHEMA net;
CREATE SCHEMA vault;
CREATE TABLE auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}',
    created_at timestamptz default now());
-- Who's logged in comes from the request's JWT claims, which the tests set with set_config('request.jwt.claims', ...)
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated' $$;
GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
CREATE TABLE storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint,
    allowed_mime_types text[]);
CREATE TABLE storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid,
    owner_id text, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(),
    last_accessed_at timestamptz);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql AS $$ SELECT string_to_array(name, '/') $$;
CREATE TABLE vault.decrypted_secrets (name text, decrypted_secret text);
CREATE TABLE cron.job (jobid serial, jobname text);
CREATE FUNCTION cron.schedule(a text, b text, c text) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
CREATE FUNCTION cron.unschedule(a text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION net.http_post(url text, body jsonb default null, params jsonb default null, headers jsonb default null,
    timeout_milliseconds int default null) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
CREATE FUNCTION net.http_get(url text, params jsonb default null, headers jsonb default null,
    timeout_milliseconds int default null) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
CREATE PUBLICATION supabase_realtime;
-- Broadcast from the database: realtime.send() stores the ping in realtime.messages (Supabase's sends it from there),
-- and realtime.topic() is the channel being joined, which Realtime sets before checking realtime.messages' policies
CREATE SCHEMA realtime;
CREATE TABLE realtime.messages (id bigserial primary key, topic text not null, extension text not null,
    event text, payload jsonb, private boolean default true, inserted_at timestamptz default now());
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA realtime TO authenticated;
-- Like Supabase's: policies decide who may join a channel (SELECT) and send on it from the app (INSERT)
GRANT SELECT, INSERT ON realtime.messages TO authenticated;
GRANT USAGE ON SEQUENCE realtime.messages_id_seq TO authenticated;
CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('realtime.topic', true), '') $$;
-- Like Supabase's, it adds a random "id" to the payload
CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean default true) RETURNS void
    LANGUAGE sql AS $$ INSERT INTO realtime.messages (topic, extension, event, payload, private)
    VALUES (topic, 'broadcast', event, payload || jsonb_build_object('id', gen_random_uuid()), private) $$;
`;

// Extensions are Supabase's to install; PGlite has what the migrations use built in
const read = (file) => fs.readFileSync(file, "utf8").replace(/CREATE EXTENSION[^;]*;/g, "");
const sqlFiles = (dir, keep) => fs.readdirSync(dir).filter(keep).sort();

const failures = [];
const db = new PGlite();
await db.exec(STUBS);

for (const file of sqlFiles(migrationsDir, (f) => f.endsWith(".sql"))) {
  const sql = read(path.join(migrationsDir, file));
  try {
    await db.exec(sql);
  } catch (e) {
    // Everything after a broken migration would fail too, so stop here
    console.error(`✗ ${file} failed: ${e.message}`);
    process.exit(1);
  }
  if (NOT_TWICE_SAFE.has(file)) continue;
  try {
    // Rolled back, so a half-run second copy can't change what the next migration sees
    await db.exec(`BEGIN; ${sql}; ROLLBACK;`);
  } catch (e) {
    failures.push(`${file} isn't safe to run twice (use IF NOT EXISTS, CREATE OR REPLACE, DROP ... IF EXISTS): ${e.message}`);
    await db.exec("ROLLBACK").catch(() => {});
  }
}
console.log("✓ every migration runs, in order");

// Each test is one transaction that rolls back, so they share the database
for (const file of sqlFiles(testsDir, (f) => f.startsWith("test_") && f.endsWith(".sql"))) {
  try {
    const results = await db.exec(read(path.join(testsDir, file)));
    const last = results.filter((r) => r.rows.length > 0).pop()?.rows[0];
    if (last?.result === "ALL TESTS PASSED") console.log(`✓ ${file}`);
    else failures.push(`${file} finished without "ALL TESTS PASSED"`);
  } catch (e) {
    failures.push(`${file}: ${e.message}`);
    await db.exec("ROLLBACK").catch(() => {});
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} problem${failures.length === 1 ? "" : "s"}:`);
  for (const f of failures) console.error(`✗ ${f}`);
  process.exit(1);
}
console.log("\nAll migrations and SQL tests passed.");
