-- Tiendas: nombre de cada tienda y si está activa. Una cuenta (auth.uid()) = una tienda, como hasta ahora:
-- esta tabla solo añade el nombre. Las tiendas nuevas las crea un admin desde la app (función
-- «admin-tiendas», que usa la clave de servicio); las existentes aparecen en la lista sin nombre.
--
-- La tabla no se lee ni se cambia desde la app directamente: solo con las funciones de abajo.

create table if not exists public.tiendas (
  id uuid primary key,
  nombre text not null default '' check (length(nombre) <= 80),
  activa boolean not null default true,
  creado timestamptz not null default now()
);
alter table public.tiendas enable row level security;
-- Sin políticas.

-- Admin: todas las tiendas (cuentas) con su nombre y si están activas
create or replace function public.admin_tiendas()
returns table (user_id uuid, email text, nombre text, activa boolean, creado timestamptz)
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
    select u.id, u.email::text, coalesce(t.nombre, ''), coalesce(t.activa, true), coalesce(t.creado, u.created_at)
    from auth.users u
    left join public.tiendas t on t.id = u.id
    order by coalesce(t.nombre, ''), u.email;
end;
$$;

-- Admin: poner o cambiar el nombre de una tienda
create or replace function public.admin_tienda_nombre(p_user uuid, p_nombre text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.soy_admin() then
    raise exception 'solo admin';
  end if;
  if not exists (select 1 from auth.users where id = p_user) then
    raise exception 'cuenta no encontrada';
  end if;
  insert into public.tiendas (id, nombre) values (p_user, left(trim(coalesce(p_nombre, '')), 80))
  on conflict (id) do update set nombre = excluded.nombre;
end;
$$;

revoke all on function public.admin_tiendas() from public, anon;
revoke all on function public.admin_tienda_nombre(uuid, text) from public, anon;
grant execute on function public.admin_tiendas() to authenticated;
grant execute on function public.admin_tienda_nombre(uuid, text) to authenticated;
