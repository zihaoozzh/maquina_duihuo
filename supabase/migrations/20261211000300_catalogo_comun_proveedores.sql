-- Catálogo común de proveedores: el FORMATO de los Excel/PDF de cada proveedor (qué columna es cada
-- dato, si los precios llevan IVA), compartido entre todas las tiendas. Así, cuando una tienda ya ha
-- importado un proveedor, las demás lo importan bien a la primera y sin IA.
--
-- Qué se comparte: nombre normalizado del proveedor, huella del archivo (títulos de las columnas),
-- columnas, hoja y regla de IVA. NUNCA precios, artículos, albaranes, filas quitadas ni nada de la tienda.
--
-- Protección contra formatos malos: cada tienda confirma (+1) o marca como incorrecto (−1) un formato,
-- una sola vez cada una. Se usa el más confirmado; uno con más «incorrecto» que confirmaciones no se usa.
--
-- Acceso: la app no puede leer ni tocar las tablas directamente (no hay políticas). Solo puede usar
-- las tres funciones de abajo, que solo devuelven el formato y los recuentos (nunca qué tienda es cuál),
-- y que no permiten borrar ni cambiar formatos de otros.

create table if not exists public.formatos_proveedor (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('excel', 'doc')),
  -- supplierKey de la app: «p:comercial yiwu»
  proveedor text not null default '',
  nombre text not null default '',
  -- headerFingerprint de la app: «h:codigo|descripcion|cantidad|…» ('' en PDF/fotos)
  huella text not null default '',
  formato jsonb not null,
  -- md5 del formato para no guardar dos veces el mismo
  firma text not null unique,
  creado_por uuid not null default auth.uid(),
  creado timestamptz not null default now()
);

create index if not exists formatos_proveedor_huella on public.formatos_proveedor (tipo, huella) where huella <> '';
create index if not exists formatos_proveedor_proveedor on public.formatos_proveedor (tipo, proveedor) where proveedor <> '';

create table if not exists public.formatos_proveedor_votos (
  formato_id uuid not null references public.formatos_proveedor (id) on delete cascade,
  shop_id uuid not null default auth.uid(),
  voto smallint not null check (voto in (1, -1)),
  actualizado timestamptz not null default now(),
  primary key (formato_id, shop_id)
);

alter table public.formatos_proveedor enable row level security;
alter table public.formatos_proveedor_votos enable row level security;
-- Sin políticas: desde la app no se pueden leer ni cambiar directamente, solo con las funciones.

-- Publica (o confirma) un formato. Si ya existe uno igual, solo suma la confirmación de esta tienda.
-- Devuelve el id del formato.
create or replace function public.catalogo_publicar(p_tipo text, p_proveedor text, p_nombre text, p_huella text, p_formato jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  tienda uuid := auth.uid();
  f text;
  fid uuid;
begin
  if tienda is null then
    raise exception 'sin sesion';
  end if;
  if p_tipo not in ('excel', 'doc') then
    raise exception 'tipo no valido';
  end if;
  if coalesce(p_proveedor, '') = '' and coalesce(p_huella, '') = '' then
    raise exception 'falta el proveedor o la huella';
  end if;
  -- Solo formato: tamaño acotado y sin filas quitadas (podrían llevar nombres de artículos)
  if length(p_formato::text) > 4000 or p_formato ? 'excluded' then
    raise exception 'formato no valido';
  end if;
  f := md5(p_tipo || '|' || coalesce(p_proveedor, '') || '|' || coalesce(p_huella, '') || '|' || p_formato::text);
  insert into public.formatos_proveedor (tipo, proveedor, nombre, huella, formato, firma, creado_por)
  values (p_tipo, coalesce(p_proveedor, ''), left(coalesce(p_nombre, ''), 120), coalesce(p_huella, ''), p_formato, f, tienda)
  on conflict (firma) do nothing;
  select id into fid from public.formatos_proveedor where firma = f;
  insert into public.formatos_proveedor_votos (formato_id, shop_id, voto)
  values (fid, tienda, 1)
  on conflict (formato_id, shop_id) do update set voto = 1, actualizado = now();
  return fid;
end;
$$;

-- Confirmar (1) o marcar como incorrecto (−1) un formato. Cada tienda tiene un solo voto por formato.
create or replace function public.catalogo_votar(p_id uuid, p_voto smallint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'sin sesion';
  end if;
  if p_voto not in (1, -1) then
    raise exception 'voto no valido';
  end if;
  insert into public.formatos_proveedor_votos (formato_id, shop_id, voto)
  values (p_id, auth.uid(), p_voto)
  on conflict (formato_id, shop_id) do update set voto = excluded.voto, actualizado = now();
end;
$$;

-- Busca formatos por huella del archivo y/o por proveedor. Primero los que coinciden con la huella,
-- luego por confirmaciones. Nunca devuelve quién los creó ni qué tiendas los usan.
create or replace function public.catalogo_buscar(p_tipo text, p_huella text, p_proveedor text)
returns table (id uuid, nombre text, formato jsonb, por_huella boolean, confirmaciones integer, rechazos integer)
language sql
stable
security definer
set search_path = ''
as $$
  select f.id, f.nombre, f.formato,
         (coalesce(p_huella, '') <> '' and f.huella = p_huella) as por_huella,
         coalesce(sum(case when v.voto = 1 then 1 else 0 end), 0)::integer as confirmaciones,
         coalesce(sum(case when v.voto = -1 then 1 else 0 end), 0)::integer as rechazos
  from public.formatos_proveedor f
  left join public.formatos_proveedor_votos v on v.formato_id = f.id
  where auth.uid() is not null
    and f.tipo = p_tipo
    and ((coalesce(p_huella, '') <> '' and f.huella = p_huella) or (coalesce(p_proveedor, '') <> '' and f.proveedor = p_proveedor))
  group by f.id
  having coalesce(sum(case when v.voto = 1 then 1 else 0 end), 0) > coalesce(sum(case when v.voto = -1 then 1 else 0 end), 0)
  order by por_huella desc,
           sum(case when v.voto = 1 then 1 when v.voto = -1 then -1 else 0 end) desc nulls last,
           f.creado desc
  limit 3;
$$;

revoke all on function public.catalogo_publicar(text, text, text, text, jsonb) from public, anon;
revoke all on function public.catalogo_votar(uuid, smallint) from public, anon;
revoke all on function public.catalogo_buscar(text, text, text) from public, anon;
grant execute on function public.catalogo_publicar(text, text, text, text, jsonb) to authenticated;
grant execute on function public.catalogo_votar(uuid, smallint) to authenticated;
grant execute on function public.catalogo_buscar(text, text, text) to authenticated;
