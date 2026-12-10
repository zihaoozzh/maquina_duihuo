-- Cola de trabajos hacia Bohao: la web deja aquí «actualizar este albarán también en Bohao» y el agente del
-- ordenador de la caja los recoge (primero los simula; la escritura real solo si está activada y aprobada).
-- Cada cuenta (tienda) solo ve sus trabajos.

create table if not exists public.bohao_queue (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default auth.uid(),
  doc_id uuid not null,
  status text not null default 'pendiente'
    check (status in ('pendiente', 'simulado', 'aprobado', 'hecho', 'error', 'cancelado')),
  options jsonb not null default '{}'::jsonb,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp()
);

create index if not exists bohao_queue_shop_status on public.bohao_queue (shop_id, status);
create index if not exists bohao_queue_doc on public.bohao_queue (doc_id, created_at desc);

drop trigger if exists set_updated_at on public.bohao_queue;
create trigger set_updated_at before insert or update on public.bohao_queue
  for each row execute function public.set_updated_at();

alter table public.bohao_queue enable row level security;
drop policy if exists tienda on public.bohao_queue;
create policy tienda on public.bohao_queue for all to authenticated
  using (shop_id = (select auth.uid())) with check (shop_id = (select auth.uid()));
