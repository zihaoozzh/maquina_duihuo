-- «IA para fotos»: leer albaranes en papel (fotos) y PDF escaneados con IA es un extra de pago.
--
-- - Cada cuenta tiene un permiso (activado / no) y un límite de lecturas al mes. Lo cambian los admins.
-- - Una lectura = un albarán (aunque tenga varias fotos).
-- - Leer las columnas de un Excel con IA sigue siendo gratis (se hace una vez por proveedor).
-- - La comprobación la hace la función leer-albaran llamando a ia_contar_foto(): sin permiso o sin
--   lecturas, no se llama a la IA.
--
-- Cuentas que existen al aplicar esto: activado con 100 al mes (son las de prueba). Nuevas: desactivado.

create table if not exists public.cuentas_ia (
  user_id uuid primary key,
  fotos boolean not null default false,
  limite_mes integer not null default 100 check (limite_mes between 0 and 100000),
  actualizado timestamptz not null default now()
);
alter table public.cuentas_ia enable row level security;

create table if not exists public.ia_fotos_mes (
  shop_id uuid not null,
  mes date not null,
  lecturas integer not null default 0,
  primary key (shop_id, mes)
);
alter table public.ia_fotos_mes enable row level security;
-- Sin políticas: solo se usan con las funciones de abajo.

insert into public.cuentas_ia (user_id, fotos, limite_mes)
select id, true, 100 from auth.users
on conflict (user_id) do nothing;

create or replace function public.mes_actual()
returns date
language sql
stable
set search_path = ''
as $$
  select date_trunc('month', now() at time zone 'Europe/Madrid')::date;
$$;

-- Lo que ve la tienda: si tiene el extra, su límite y cuántas lleva este mes
create or replace function public.ia_fotos_estado()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'activado', coalesce(c.fotos, false),
    'limite', coalesce(c.limite_mes, 0),
    'usadas', coalesce((select m.lecturas from public.ia_fotos_mes m where m.shop_id = auth.uid() and m.mes = public.mes_actual()), 0)
  )
  from (select auth.uid() as uid) u
  left join public.cuentas_ia c on c.user_id = u.uid
  where u.uid is not null;
$$;

-- La llama la función leer-albaran ANTES de mandar una foto o un PDF a la IA: da error si la cuenta no
-- tiene el extra o ya ha gastado sus lecturas del mes. No suma nada: la lectura se descuenta después,
-- con ia_contar_foto, solo si la IA ha leído el documento (si falla, la tienda no pierde la lectura).
create or replace function public.ia_comprobar_foto()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  c public.cuentas_ia%rowtype;
  usadas integer;
begin
  if uid is null then
    raise exception 'sin sesion';
  end if;
  select * into c from public.cuentas_ia where user_id = uid;
  if not found or not c.fotos then
    raise exception 'ia_fotos_no_activada';
  end if;
  select coalesce((select m.lecturas from public.ia_fotos_mes m where m.shop_id = uid and m.mes = public.mes_actual()), 0) into usadas;
  if usadas >= c.limite_mes then
    raise exception 'ia_fotos_limite_mes';
  end if;
end;
$$;

-- Descuenta una lectura (la función leer-albaran la llama cuando la IA ya ha leído el documento).
-- Da el mismo error si no hay extra o no quedan lecturas; si no, suma una y devuelve cuántas lleva.
create or replace function public.ia_contar_foto()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  c public.cuentas_ia%rowtype;
  n integer;
begin
  if uid is null then
    raise exception 'sin sesion';
  end if;
  select * into c from public.cuentas_ia where user_id = uid;
  if not found or not c.fotos then
    raise exception 'ia_fotos_no_activada';
  end if;
  insert into public.ia_fotos_mes as m (shop_id, mes, lecturas)
  values (uid, public.mes_actual(), 1)
  on conflict (shop_id, mes) do update set lecturas = m.lecturas + 1
  returning lecturas into n;
  if n > c.limite_mes then
    raise exception 'ia_fotos_limite_mes';
  end if;
  return n;
end;
$$;

-- Admin: el extra de cada cuenta y lo usado este mes
create or replace function public.admin_ia_cuentas()
returns table (user_id uuid, activado boolean, limite integer, usadas integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.soy_admin() then
    raise exception 'solo admin';
  end if;
  return query
    select u.id, coalesce(c.fotos, false), coalesce(c.limite_mes, 100),
           coalesce((select m.lecturas from public.ia_fotos_mes m where m.shop_id = u.id and m.mes = public.mes_actual()), 0)
    from auth.users u
    left join public.cuentas_ia c on c.user_id = u.id;
end;
$$;

-- Admin: activar / desactivar el extra y cambiar el límite al mes
create or replace function public.admin_ia_fotos(p_user uuid, p_activado boolean, p_limite integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.soy_admin() then
    raise exception 'solo admin';
  end if;
  insert into public.cuentas_ia (user_id, fotos, limite_mes) values (p_user, p_activado, greatest(0, least(100000, p_limite)))
  on conflict (user_id) do update set fotos = excluded.fotos, limite_mes = excluded.limite_mes, actualizado = now();
end;
$$;

revoke all on function public.mes_actual() from public, anon;
revoke all on function public.ia_fotos_estado() from public, anon;
revoke all on function public.ia_comprobar_foto() from public, anon;
revoke all on function public.ia_contar_foto() from public, anon;
revoke all on function public.admin_ia_cuentas() from public, anon;
revoke all on function public.admin_ia_fotos(uuid, boolean, integer) from public, anon;
grant execute on function public.mes_actual() to authenticated;
grant execute on function public.ia_fotos_estado() to authenticated;
grant execute on function public.ia_comprobar_foto() to authenticated;
grant execute on function public.ia_contar_foto() to authenticated;
grant execute on function public.admin_ia_cuentas() to authenticated;
grant execute on function public.admin_ia_fotos(uuid, boolean, integer) to authenticated;
