-- Precio de venta (PVP, con IVA) opcional de cada línea de albarán, escrito al comprobar la mercancía.
-- Sirve para acelerar luego la sincronización con Bohao. Vacío (null) = sin precio.
-- Las políticas RLS de public.lines ya cubren la columna nueva.
alter table public.lines add column if not exists precio_venta numeric;
comment on column public.lines.precio_venta is 'PVP con IVA escrito al comprobar la mercancía (opcional)';
