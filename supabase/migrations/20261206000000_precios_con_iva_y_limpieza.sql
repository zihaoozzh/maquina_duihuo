-- 1) «Los precios ya llevan IVA»: antes solo lo sabía el móvil que subió el albarán; ahora se
--    guarda en la base de datos compartida para que todos los móviles calculen bien el IVA.
--    IMPORTANTE: aplicar esta migración ANTES de publicar la versión nueva de la app.
alter table public.docs add column if not exists prices_with_iva boolean not null default false;

-- 2) Limpieza de lo borrado. Al borrar un albarán o una línea no se borra de verdad: se marca
--    deleted = true para que los demás móviles se enteren. Esta función borra para siempre lo
--    marcado hace más de `older_than` (90 días por defecto).
--    Uso (SQL Editor):  select public.purge_deleted();
--    Ojo: un móvil que lleve más de ese tiempo sin conectarse no se enterará de esos borrados.
create or replace function public.purge_deleted(older_than interval default interval '90 days')
returns table (docs_deleted bigint, lines_deleted bigint)
language plpgsql set search_path = '' as $$
declare
  d bigint;
  l bigint;
begin
  delete from public.lines where deleted and updated_at < now() - older_than;
  get diagnostics l = row_count;
  delete from public.docs where deleted and updated_at < now() - older_than;
  get diagnostics d = row_count;
  return query select d, l;
end $$;

-- Solo se puede ejecutar desde el panel de Supabase, no desde la app
revoke execute on function public.purge_deleted(interval) from public, anon, authenticated;

-- Opcional: que se ejecute sola cada domingo a las 4:00 (UTC). Requiere activar la extensión
-- pg_cron en Database → Extensions. Quita los dos guiones de la línea siguiente para usarlo:
-- select cron.schedule('limpiar-borrados', '0 4 * * 0', 'select public.purge_deleted()');
