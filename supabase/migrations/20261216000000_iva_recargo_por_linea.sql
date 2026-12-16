-- IVA y recargo de equivalencia de cada línea (en %). null = el IVA general del albarán y sin recargo.
alter table public.lines add column if not exists iva numeric;
alter table public.lines add column if not exists recargo numeric;
