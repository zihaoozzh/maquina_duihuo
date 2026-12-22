-- Lista común de proveedores: los NOMBRES de proveedor de todas las tiendas, para que cualquiera pueda
-- elegirlos sin escribirlos. Lo que añade una tienda (a mano, al importar o desde su Bohao) sale en las demás.
--
-- Qué se comparte: solo el nombre. NUNCA qué tienda lo usa, su número en Bohao, precios, artículos ni albaranes.
-- Quitar un proveedor en una tienda solo lo quita de esa tienda: desde la app no se puede borrar de la lista común.
--
-- Acceso: la app no puede leer ni tocar la tabla directamente (no hay políticas), solo usar las dos funciones.
-- Para quitar un nombre malo de la lista común, desde el SQL Editor:
--   update public.proveedores_comunes set retirado = true, actualizado = now() where nombre = '…';
-- (deja de ofrecerse a tiendas nuevas; las que ya lo tienen lo conservan)

create table if not exists public.proveedores_comunes (
  -- supplierKey de la app: «p:comercial yiwu» (sin S.L., mayúsculas ni signos): evita los repetidos
  clave text primary key check (clave like 'p:_%' and length(clave) <= 130),
  nombre text not null check (length(nombre) between 1 and 120),
  retirado boolean not null default false,
  creado_por uuid not null,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
create index if not exists proveedores_comunes_actualizado on public.proveedores_comunes (actualizado);
alter table public.proveedores_comunes enable row level security;

-- Añade los nombres que falten: [{"clave":"p:…","nombre":"…"}]. Nunca cambia los que ya están.
create or replace function public.proveedores_comunes_publicar(p_lista jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.dispositivo_ok() then
    raise exception 'sin sesion';
  end if;
  if jsonb_typeof(p_lista) is distinct from 'array' or jsonb_array_length(p_lista) > 500 then
    raise exception 'lista no valida';
  end if;
  -- Tope por tienda, para que una cuenta no pueda llenar la lista de las demás
  if (select count(*) from public.proveedores_comunes where creado_por = auth.uid()) + jsonb_array_length(p_lista) > 3000 then
    raise exception 'demasiados proveedores';
  end if;
  insert into public.proveedores_comunes (clave, nombre, creado_por)
  select e ->> 'clave', btrim(e ->> 'nombre'), auth.uid()
  from jsonb_array_elements(p_lista) e
  where e ->> 'clave' like 'p:_%' and length(e ->> 'clave') <= 130
    and length(btrim(e ->> 'nombre')) between 1 and 120
  on conflict (clave) do nothing;
end;
$$;

-- Lo nuevo desde la última vez (todo si p_desde es null). Nunca devuelve qué tienda lo añadió.
create or replace function public.proveedores_comunes_lista(p_desde timestamptz default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'hasta', max(c.actualizado),
    'lista', coalesce(jsonb_agg(jsonb_build_object('clave', c.clave, 'nombre', c.nombre, 'retirado', c.retirado) order by c.nombre), '[]'::jsonb)
  )
  from public.proveedores_comunes c
  where auth.uid() is not null
    and public.dispositivo_ok()
    -- Margen: una tienda que estaba guardando a la vez pudo terminar tarde con una hora anterior
    and (p_desde is null or c.actualizado > p_desde - interval '2 minutes');
$$;

revoke all on function public.proveedores_comunes_publicar(jsonb) from public, anon;
revoke all on function public.proveedores_comunes_lista(timestamptz) from public, anon;
grant execute on function public.proveedores_comunes_publicar(jsonb) to authenticated;
grant execute on function public.proveedores_comunes_lista(timestamptz) to authenticated;
