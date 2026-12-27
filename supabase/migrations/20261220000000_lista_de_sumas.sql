-- 对货 con varios móviles a la vez: «lista de sumas».
--
-- Antes cada móvil guardaba el TOTAL de una línea y el último en subirlo borraba lo del otro
-- (dos móviles contando una caja de 24 cada uno → 24 en vez de 48). Ahora cada cantidad aceptada
-- es una fila de `recuentos` («+24 de Mamá a las 10:02») con su propio identificador, y el total
-- es la suma. Si un móvil reintenta la subida tras un corte de internet, la fila ya existe y no
-- se vuelve a sumar (la app sube con «on conflict do nothing»).
--
-- La base de datos mantiene al día lines.received / checked_at / checked_by con esa suma (para el
-- agente de Bohao y para los móviles que aún no se han actualizado) y marca la línea con
-- con_lista = true.
--
-- Reglas (las mismas que src/lib/counts.ts):
--   * tipo «sumar»: suma cantidad (negativa = resta).
--   * tipo «quitar» («Quitar la marca de comprobado»): lo anterior a ese momento deja de contar.
--   * total = suma de las filas «sumar» posteriores al último «quitar»; nunca menos de 0.
--   * comprobado = hay alguna fila «sumar» después del último «quitar»; checked_at / checked_by
--     son los de la última.
--
-- Lo que ya estaba contado al aplicar esta migración pasa a ser la primera fila de cada línea,
-- con id «base:<id de la línea>» (el mismo que usa la app, así no se cuenta dos veces).
--
-- Orden al publicar: se puede aplicar antes o después de publicar la app nueva. Mientras no esté
-- aplicada, la app nueva funciona como antes (sube totales). Los móviles con la app antigua siguen
-- guardando totales: conviene que todos se actualicen (abrir la app con internet) el mismo día.

create table if not exists public.recuentos (
  id text primary key,
  shop_id uuid not null default auth.uid(),
  line_id uuid not null,
  tipo text not null default 'sumar' check (tipo in ('sumar', 'quitar')),
  cantidad numeric not null default 0,
  -- momento (milisegundos) en el móvil que lo contó
  en bigint not null,
  por text,
  updated_at timestamptz not null default clock_timestamp()
);

create index if not exists recuentos_shop_id on public.recuentos (shop_id);
create index if not exists recuentos_updated_at on public.recuentos (updated_at);
create index if not exists recuentos_line_id on public.recuentos (line_id);

alter table public.lines add column if not exists con_lista boolean not null default false;

-- Igual que las demás tablas de la tienda: cada cuenta solo ve y escribe lo suyo
alter table public.recuentos enable row level security;
drop policy if exists tienda on public.recuentos;
create policy tienda on public.recuentos for all to authenticated
  using (shop_id = (select auth.uid())) with check (shop_id = (select auth.uid()));

-- Desde el 30-10-2026 Supabase ya no da permisos solo a las tablas nuevas: sin esto la app recibiría
-- «permission denied» y dejaría de sincronizar. Cada cuenta sigue viendo solo lo suyo (política de arriba).
grant select, insert, update, delete on public.recuentos to authenticated;
grant all on public.recuentos to service_role;

-- Límite de dispositivos (si esa migración ya está aplicada)
do $$
begin
  if exists (select 1 from pg_proc where proname = 'dispositivo_ok' and pronamespace = 'public'::regnamespace) then
    execute 'drop policy if exists dispositivo on public.recuentos';
    execute 'create policy dispositivo on public.recuentos as restrictive for all to authenticated using ((select public.dispositivo_ok())) with check ((select public.dispositivo_ok()))';
  end if;
end $$;

drop trigger if exists set_updated_at on public.recuentos;
create trigger set_updated_at before insert or update on public.recuentos
  for each row execute function public.set_updated_at();

-- Lo ya contado antes de la lista: una fila «base» por línea comprobada
insert into public.recuentos (id, shop_id, line_id, tipo, cantidad, en, por)
select 'base:' || l.id, l.shop_id, l.id, 'sumar', l.received, l.checked_at, l.checked_by
from public.lines l
-- con_lista: si este archivo se ejecuta otra vez, lo contado con la lista ya está en ella y no se suma de nuevo
where l.checked_at is not null and not l.deleted and not l.con_lista
on conflict (id) do nothing;

-- Recalcula lo comprobado de una línea a partir de su lista
create or replace function public.recuentos_aplicar(p_line uuid, p_shop uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_reset bigint;
  v_total numeric;
  v_en bigint;
  v_por text;
begin
  -- De uno en uno por producto: si varios móviles guardan en el mismo instante, el segundo espera a que
  -- termine el primero y ya ve su cantidad. Sin esto el total podía quedarse en 24 en vez de 72.
  perform 1 from lines where id = p_line and shop_id = p_shop for update;
  select max(en) into v_reset from recuentos where line_id = p_line and shop_id = p_shop and tipo = 'quitar';
  select coalesce(sum(cantidad), 0) into v_total
    from recuentos where line_id = p_line and shop_id = p_shop and tipo = 'sumar' and (v_reset is null or en > v_reset);
  select en, por into v_en, v_por
    from recuentos where line_id = p_line and shop_id = p_shop and tipo = 'sumar' and (v_reset is null or en > v_reset)
    order by en desc, id desc limit 1;
  update lines
     set received = greatest(0, round(v_total, 3)),
         checked_at = v_en,
         checked_by = case when v_en is null then null else v_por end,
         con_lista = true
   where id = p_line and shop_id = p_shop;
end $$;

create or replace function public.recuentos_tras_insertar()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  r record;
begin
  -- Cada producto una vez y siempre en el mismo orden: dos móviles que suben muchos a la vez no se bloquean entre sí
  for r in select distinct line_id, shop_id from nuevas order by line_id, shop_id loop
    perform recuentos_aplicar(r.line_id, r.shop_id);
  end loop;
  return null;
end $$;

drop trigger if exists aplicar on public.recuentos;
create trigger aplicar after insert on public.recuentos
  referencing new table as nuevas
  for each statement execute function public.recuentos_tras_insertar();

-- Las líneas que ya tienen su fila «base» quedan marcadas
update public.lines l set con_lista = true
where exists (select 1 from public.recuentos r where r.line_id = l.id and r.shop_id = l.shop_id);

-- Que la app vea la tabla nueva enseguida
notify pgrst, 'reload schema';
