-- Lectura de albaranes con IA: cuántas veces llama cada tienda al día (para controlar el gasto).
-- La tabla no se puede leer ni cambiar desde la app: solo la función ia_contar_llamada la toca.

create table if not exists public.ia_uso (
  shop_id uuid not null,
  dia date not null default current_date,
  llamadas integer not null default 0,
  primary key (shop_id, dia)
);

alter table public.ia_uso enable row level security;
-- Sin políticas: nadie puede leerla ni escribirla directamente.

-- Suma una llamada de la tienda que tiene la sesión iniciada. Si ya ha llegado al límite del día,
-- da error (la función de la IA lo convierte en «límite de hoy alcanzado»).
create or replace function public.ia_contar_llamada(limite integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  tienda uuid := auth.uid();
  n integer;
begin
  if tienda is null then
    raise exception 'sin sesion';
  end if;
  insert into public.ia_uso as u (shop_id, dia, llamadas)
  values (tienda, current_date, 1)
  on conflict (shop_id, dia) do update set llamadas = u.llamadas + 1
  returning llamadas into n;
  if n > limite then
    raise exception 'limite diario de IA alcanzado';
  end if;
  return n;
end;
$$;

revoke all on function public.ia_contar_llamada(integer) from public, anon;
grant execute on function public.ia_contar_llamada(integer) to authenticated;
