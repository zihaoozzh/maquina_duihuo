-- Administración del catálogo común de proveedores.
--
-- Cuentas admin: las de los dueños de la app. Se añaden a mano en el SQL Editor:
--   insert into public.admins (user_id) select id from auth.users where email = 'tu@email.com';
-- Un admin puede subir formatos «verificados» (mandan sobre los votos de las tiendas) y retirar
-- cualquier formato que esté mal. Las tiendas siguen sin poder leer ni tocar las tablas.

create table if not exists public.admins (
  user_id uuid primary key
);
alter table public.admins enable row level security;
-- Sin políticas: nadie puede leerla ni cambiarla desde la app.

alter table public.formatos_proveedor add column if not exists verificado boolean not null default false;
alter table public.formatos_proveedor add column if not exists retirado boolean not null default false;

-- ¿La cuenta con la sesión iniciada es admin?
create or replace function public.soy_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- Admin: publica un formato verificado (o verifica uno que ya existía igual). Devuelve su id.
create or replace function public.catalogo_publicar_verificado(p_tipo text, p_proveedor text, p_nombre text, p_huella text, p_formato jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  fid uuid;
begin
  if not public.soy_admin() then
    raise exception 'solo admin';
  end if;
  fid := public.catalogo_publicar(p_tipo, p_proveedor, p_nombre, p_huella, p_formato);
  update public.formatos_proveedor set verificado = true, retirado = false, nombre = left(coalesce(p_nombre, nombre), 120) where id = fid;
  return fid;
end;
$$;

-- Admin: retirar (o volver a poner) un formato. No se borra, para poder deshacerlo.
create or replace function public.catalogo_retirar(p_id uuid, p_retirado boolean default true)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.soy_admin() then
    raise exception 'solo admin';
  end if;
  update public.formatos_proveedor set retirado = p_retirado where id = p_id;
end;
$$;

-- Admin: todos los formatos con sus recuentos (para revisarlos). Tampoco dice qué tienda es cuál.
create or replace function public.catalogo_lista_admin()
returns table (id uuid, tipo text, nombre text, huella text, formato jsonb, verificado boolean, retirado boolean, confirmaciones integer, rechazos integer, creado timestamptz)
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
    select f.id, f.tipo, f.nombre, f.huella, f.formato, f.verificado, f.retirado,
           coalesce(sum(case when v.voto = 1 then 1 else 0 end), 0)::integer,
           coalesce(sum(case when v.voto = -1 then 1 else 0 end), 0)::integer,
           f.creado
    from public.formatos_proveedor f
    left join public.formatos_proveedor_votos v on v.formato_id = f.id
    group by f.id
    order by f.verificado desc, f.nombre, f.creado desc;
end;
$$;

-- Búsqueda (sustituye a la anterior): fuera los retirados; los verificados siempre valen y van
-- delante de los que solo tienen votos.
drop function if exists public.catalogo_buscar(text, text, text);
create function public.catalogo_buscar(p_tipo text, p_huella text, p_proveedor text)
returns table (id uuid, nombre text, formato jsonb, por_huella boolean, verificado boolean, confirmaciones integer, rechazos integer)
language sql
stable
security definer
set search_path = ''
as $$
  select f.id, f.nombre, f.formato,
         (coalesce(p_huella, '') <> '' and f.huella = p_huella) as por_huella,
         f.verificado,
         coalesce(sum(case when v.voto = 1 then 1 else 0 end), 0)::integer as confirmaciones,
         coalesce(sum(case when v.voto = -1 then 1 else 0 end), 0)::integer as rechazos
  from public.formatos_proveedor f
  left join public.formatos_proveedor_votos v on v.formato_id = f.id
  where auth.uid() is not null
    and not f.retirado
    and f.tipo = p_tipo
    and ((coalesce(p_huella, '') <> '' and f.huella = p_huella) or (coalesce(p_proveedor, '') <> '' and f.proveedor = p_proveedor))
  group by f.id
  having f.verificado or coalesce(sum(case when v.voto = 1 then 1 else 0 end), 0) > coalesce(sum(case when v.voto = -1 then 1 else 0 end), 0)
  order by por_huella desc,
           f.verificado desc,
           sum(case when v.voto = 1 then 1 when v.voto = -1 then -1 else 0 end) desc nulls last,
           f.creado desc
  limit 3;
$$;

revoke all on function public.soy_admin() from public, anon;
revoke all on function public.catalogo_publicar_verificado(text, text, text, text, jsonb) from public, anon;
revoke all on function public.catalogo_retirar(uuid, boolean) from public, anon;
revoke all on function public.catalogo_lista_admin() from public, anon;
revoke all on function public.catalogo_buscar(text, text, text) from public, anon;
grant execute on function public.soy_admin() to authenticated;
grant execute on function public.catalogo_publicar_verificado(text, text, text, text, jsonb) to authenticated;
grant execute on function public.catalogo_retirar(uuid, boolean) to authenticated;
grant execute on function public.catalogo_lista_admin() to authenticated;
grant execute on function public.catalogo_buscar(text, text, text) to authenticated;
