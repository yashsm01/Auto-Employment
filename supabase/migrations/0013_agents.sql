-- LangGraph agents: the Postgres checkpoint saver's tables (its final schema, as in
-- langgraph-checkpoint-postgres 3.2.1), the step log, and the graph run changes.

-- Saver tables. Mirrors MIGRATIONS in langgraph/checkpoint/postgres/base.py, versions 0-9.
create table if not exists checkpoint_migrations (
    v integer primary key
);

create table if not exists checkpoints (
    thread_id text not null,
    checkpoint_ns text not null default '',
    checkpoint_id text not null,
    parent_checkpoint_id text,
    type text,
    checkpoint jsonb not null,
    metadata jsonb not null default '{}',
    primary key (thread_id, checkpoint_ns, checkpoint_id)
);

create table if not exists checkpoint_blobs (
    thread_id text not null,
    checkpoint_ns text not null default '',
    channel text not null,
    version text not null,
    type text not null,
    blob bytea,
    primary key (thread_id, checkpoint_ns, channel, version)
);

create table if not exists checkpoint_writes (
    thread_id text not null,
    checkpoint_ns text not null default '',
    checkpoint_id text not null,
    task_id text not null,
    idx integer not null,
    channel text not null,
    type text,
    blob bytea not null,
    primary key (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
);

alter table checkpoint_writes add column if not exists task_path text not null default '';

create index if not exists checkpoints_thread_id_idx on checkpoints (thread_id);
create index if not exists checkpoint_blobs_thread_id_idx on checkpoint_blobs (thread_id);
create index if not exists checkpoint_writes_thread_id_idx on checkpoint_writes (thread_id);

insert into checkpoint_migrations (v) select generate_series(0, 9) on conflict do nothing;

-- Step log: one row per node the agent ran, read by the Agents page.
create table if not exists agent_steps (
    id bigserial primary key,
    run_id uuid not null references graph_runs (id) on delete cascade,
    node text not null,
    status text not null check (status in ('running', 'done', 'error')),
    summary text,
    error text,
    started_at timestamptz not null default clock_timestamp(),
    finished_at timestamptz
);

create index if not exists agent_steps_run_idx on agent_steps (run_id, id);

-- Graph runs: the saver's thread, and the two new graphs.
alter table graph_runs add column if not exists thread_id text;
alter table graph_runs drop constraint if exists graph_runs_graph_check;
alter table graph_runs add constraint graph_runs_graph_check
    check (graph in ('lead', 'resume', 'outreach', 'prep', 'follow_up', 'manager'));

-- Supabase publishes the public schema through its API, so RLS stays on for every table.
alter table checkpoint_migrations enable row level security;
alter table checkpoints enable row level security;
alter table checkpoint_blobs enable row level security;
alter table checkpoint_writes enable row level security;
alter table agent_steps enable row level security;
