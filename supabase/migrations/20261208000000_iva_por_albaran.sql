-- % de IVA de cada albarán (21 por defecto). Se elige al importar un Excel.
alter table public.docs add column if not exists iva_rate numeric not null default 21;
