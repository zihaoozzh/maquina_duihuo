-- 1) Quién ha comprobado cada línea en 对货 (el nombre que cada persona escribe en su móvil).
alter table public.lines add column if not exists checked_by text;

-- 2) Archivo original del albarán (PDF, Excel o foto), guardado en Supabase Storage.
--    docs.file_path = ruta del archivo dentro del bucket «albaranes» ('' = sin archivo).
alter table public.docs add column if not exists file_path text not null default '';

-- Bucket privado (nadie lo ve sin sesión), máximo 20 MB por archivo
insert into storage.buckets (id, name, public, file_size_limit)
values ('albaranes', 'albaranes', false, 20 * 1024 * 1024)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

-- Cada tienda solo puede leer y escribir en su carpeta: <id de la cuenta>/...
drop policy if exists "albaranes tienda leer" on storage.objects;
create policy "albaranes tienda leer" on storage.objects for select to authenticated
  using (bucket_id = 'albaranes' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "albaranes tienda subir" on storage.objects;
create policy "albaranes tienda subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'albaranes' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "albaranes tienda cambiar" on storage.objects;
create policy "albaranes tienda cambiar" on storage.objects for update to authenticated
  using (bucket_id = 'albaranes' and (storage.foldername(name))[1] = (select auth.uid())::text);
