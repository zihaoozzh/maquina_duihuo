-- Límite de dispositivos por cuenta (tienda).
--
-- Cada móvil u ordenador guarda un id propio y se registra al iniciar sesión. Si la cuenta ya tiene
-- todos sus dispositivos ocupados, el nuevo NO puede leer ni escribir nada: la comprobación está aquí,
-- en la base de datos (políticas «restrictive»), no solo en la app.
--
-- Cómo se reconoce un dispositivo en cada petición: Supabase pone en el token de cada sesión un
-- «session_id». Al registrarse, el dispositivo guarda aquí su session_id; solo las peticiones de una
-- sesión registrada pasan. Si el dispositivo vuelve a iniciar sesión, se actualiza su session_id.
--
-- El agente se registra con una clave propia de la cuenta (la genera el dueño en el SQL Editor con
-- public.generar_clave_agente) para que ningún móvil pueda hacerse pasar por «agente» y saltarse el límite.
--
-- La tienda NO puede quitar dispositivos ni cambiar el límite: lo hacen los admins (tabla «admins»).
-- El agente Bohao (ordenador de la caja) se registra como «agente»: no cuenta para el límite y solo
-- puede haber uno por cuenta.
--
-- IMPORTANTE (orden al publicar): primero la app y el agente Bohao nuevos, después esta migración.
-- Una app antigua no se registra y, con esto aplicado, se quedaría sin datos.

create table if not exists public.cuentas_limite (
  user_id uuid primary key,
  max_dispositivos integer not null default 1 check (max_dispositivos between 0 and 100),
  -- sha256 de la clave del agente Bohao de esta cuenta ('' = sin clave: el agente no puede registrarse)
  clave_agente_hash text not null default '',
  actualizado timestamptz not null default now()
);
alter table public.cuentas_limite enable row level security;

create table if not exists public.dispositivos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  dispositivo text not null check (length(dispositivo) between 8 and 100),
  nombre text not null default '',
  tipo text not null default 'app' check (tipo in ('app', 'agente')),
  sesion text not null default '',
  -- Última IP pública vista (la ve el servidor, no la manda la app). Solo informativa: nunca bloquea.
  ip text not null default '',
  creado timestamptz not null default now(),
  visto timestamptz not null default now(),
  unique (user_id, dispositivo)
);
-- IPs distintas por dispositivo en los últimos 30 días (para avisar al admin si una cuenta se comparte).
-- Se borran solas a los 30 días, o al quitar el dispositivo.
create table if not exists public.dispositivos_ips (
  dispositivo_id uuid not null references public.dispositivos (id) on delete cascade,
  ip text not null,
  visto timestamptz not null default now(),
  primary key (dispositivo_id, ip)
);
alter table public.dispositivos_ips enable row level security;

create index if not exists dispositivos_sesion on public.dispositivos (user_id, sesion);
alter table public.dispositivos enable row level security;
-- Sin políticas en las dos tablas: solo se usan con las funciones de abajo.

-- Cuentas que ya existían al aplicar esto: límite 5 para no dejar sin móviles a nadie.
-- Las cuentas nuevas empiezan con 1. Los admins lo cambian desde la app.
insert into public.cuentas_limite (user_id, max_dispositivos)
select id, 5 from auth.users
on conflict (user_id) do nothing;

create or replace function public.limite_de(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select max_dispositivos from public.cuentas_limite where user_id = p_user), 1);
$$;
revoke all on function public.limite_de(uuid) from public, anon, authenticated;

-- ¿La petición viene de un dispositivo registrado de esta cuenta? (se usa en las políticas)
create or replace function public.dispositivo_ok()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.dispositivos d
    where d.user_id = auth.uid()
      and d.sesion <> ''
      and d.sesion = coalesce(auth.jwt() ->> 'session_id', '')
  );
$$;

-- IP pública de quien hace la petición, leída de las cabeceras que pone el servidor (Cloudflare/Supabase),
-- nunca de lo que mande la app. '' si no se puede saber.
create or replace function public.ip_cliente()
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  h json;
  v text;
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    return '';
  end;
  if h is null then
    return '';
  end if;
  -- cf-connecting-ip lo pone Cloudflare y no se puede falsear; x-forwarded-for puede llevar una lista
  v := coalesce(nullif(h ->> 'cf-connecting-ip', ''), nullif(h ->> 'x-real-ip', ''), nullif(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1), ''), '');
  begin
    return host(trim(v)::inet);
  exception when others then
    return '';
  end;
end;
$$;
revoke all on function public.ip_cliente() from public, anon, authenticated;

-- Registrar este dispositivo (la app lo llama al iniciar sesión y al abrirse).
-- Devuelve {ok, limite, usados, otros: [{nombre, visto}]}.
create or replace function public.dispositivo_registrar(p_dispositivo text, p_nombre text default '', p_tipo text default 'app', p_clave text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  ses text := coalesce(auth.jwt() ->> 'session_id', '');
  mi_ip text := public.ip_cliente();
  did uuid;
  lim integer;
  usados integer;
  ok boolean := false;
begin
  if uid is null then
    raise exception 'sin sesion';
  end if;
  if p_tipo not in ('app', 'agente') then
    raise exception 'tipo no valido';
  end if;
  -- Solo el agente Bohao real (con la clave de la cuenta) puede registrarse como «agente»
  if p_tipo = 'agente' and not exists (
    select 1 from public.cuentas_limite c
    where c.user_id = uid and c.clave_agente_hash <> ''
      and c.clave_agente_hash = encode(sha256(convert_to(coalesce(p_clave, ''), 'UTF8')), 'hex')
  ) then
    raise exception 'agente_clave_no_valida';
  end if;
  -- Evitar que dos registros a la vez se cuelen los dos
  perform pg_advisory_xact_lock(hashtext(uid::text));
  lim := public.limite_de(uid);

  if exists (select 1 from public.dispositivos where user_id = uid and dispositivo = p_dispositivo) then
    update public.dispositivos
      set sesion = ses, visto = now(), ip = mi_ip, nombre = left(coalesce(nullif(p_nombre, ''), nombre), 60)
      where user_id = uid and dispositivo = p_dispositivo;
    ok := true;
  elsif p_tipo = 'agente' then
    -- Un solo agente por cuenta: el nuevo sustituye al anterior
    delete from public.dispositivos where user_id = uid and tipo = 'agente';
    insert into public.dispositivos (user_id, dispositivo, nombre, tipo, sesion, ip)
      values (uid, p_dispositivo, left(coalesce(p_nombre, ''), 60), 'agente', ses, mi_ip);
    ok := true;
  else
    select count(*) into usados from public.dispositivos where user_id = uid and tipo = 'app';
    if usados < lim then
      insert into public.dispositivos (user_id, dispositivo, nombre, tipo, sesion, ip)
        values (uid, p_dispositivo, left(coalesce(p_nombre, ''), 60), 'app', ses, mi_ip);
      ok := true;
    end if;
  end if;

  -- Historial mínimo de IPs: solo de dispositivos registrados, y se borra a los 30 días
  delete from public.dispositivos_ips i using public.dispositivos d
    where i.dispositivo_id = d.id and d.user_id = uid and i.visto < now() - interval '30 days';
  if ok and mi_ip <> '' then
    select id into did from public.dispositivos where user_id = uid and dispositivo = p_dispositivo;
    insert into public.dispositivos_ips (dispositivo_id, ip) values (did, mi_ip)
    on conflict (dispositivo_id, ip) do update set visto = now();
  end if;

  select count(*) into usados from public.dispositivos where user_id = uid and tipo = 'app';
  return jsonb_build_object(
    'ok', ok,
    'limite', lim,
    'usados', usados,
    'otros', coalesce((
      select jsonb_agg(jsonb_build_object('nombre', d.nombre, 'visto', d.visto) order by d.visto desc)
      from public.dispositivos d
      where d.user_id = uid and d.tipo = 'app' and d.dispositivo <> p_dispositivo
    ), '[]'::jsonb)
  );
end;
$$;

-- Admin: todas las cuentas con su límite y sus dispositivos
create or replace function public.admin_cuentas()
returns table (user_id uuid, email text, limite integer, dispositivos jsonb, ips_24h integer)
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
    select u.id, u.email::text, public.limite_de(u.id),
           coalesce((
             select jsonb_agg(jsonb_build_object('id', d.id, 'nombre', d.nombre, 'tipo', d.tipo, 'creado', d.creado, 'visto', d.visto, 'ip', d.ip) order by d.tipo, d.visto desc)
             from public.dispositivos d where d.user_id = u.id
           ), '[]'::jsonb),
           (select count(distinct i.ip)::integer from public.dispositivos_ips i join public.dispositivos d on d.id = i.dispositivo_id
            where d.user_id = u.id and d.tipo = 'app' and i.visto > now() - interval '24 hours')
    from auth.users u
    order by u.email;
end;
$$;

-- Admin: cambiar el límite de una cuenta
create or replace function public.admin_limite(p_user uuid, p_max integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.soy_admin() then
    raise exception 'solo admin';
  end if;
  insert into public.cuentas_limite (user_id, max_dispositivos) values (p_user, p_max)
  on conflict (user_id) do update set max_dispositivos = excluded.max_dispositivos, actualizado = now();
end;
$$;

-- Admin: quitar un dispositivo (móvil roto o cambiado). Deja libre su sitio al momento.
create or replace function public.admin_quitar_dispositivo(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.soy_admin() then
    raise exception 'solo admin';
  end if;
  delete from public.dispositivos where id = p_id;
end;
$$;

revoke all on function public.dispositivo_ok() from public, anon;
-- Genera (o cambia) la clave del agente Bohao de una cuenta. SOLO desde el SQL Editor (no desde la app).
--   select public.generar_clave_agente((select id from auth.users where email = 'tienda@email.com'));
-- Devuelve la clave: se pega en supabase.txt del agente (clave_agente=...). Solo se guarda su hash.
create or replace function public.generar_clave_agente(p_user uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  k text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into public.cuentas_limite (user_id, clave_agente_hash)
  values (p_user, encode(sha256(convert_to(k, 'UTF8')), 'hex'))
  on conflict (user_id) do update set clave_agente_hash = excluded.clave_agente_hash, actualizado = now();
  return k;
end;
$$;
revoke all on function public.generar_clave_agente(uuid) from public, anon, authenticated;

revoke all on function public.dispositivo_registrar(text, text, text, text) from public, anon;
revoke all on function public.admin_cuentas() from public, anon;
revoke all on function public.admin_limite(uuid, integer) from public, anon;
revoke all on function public.admin_quitar_dispositivo(uuid) from public, anon;
grant execute on function public.dispositivo_ok() to authenticated;
grant execute on function public.dispositivo_registrar(text, text, text, text) to authenticated;
grant execute on function public.admin_cuentas() to authenticated;
grant execute on function public.admin_limite(uuid, integer) to authenticated;
grant execute on function public.admin_quitar_dispositivo(uuid) to authenticated;

-- La comprobación en cada tabla de la tienda. «restrictive» = además de las reglas que ya había
-- (cada tienda solo ve lo suyo), la petición tiene que venir de un dispositivo registrado.
do $$
declare t text;
begin
  foreach t in array array['docs', 'lines', 'catalog', 'meta', 'bohao_queue'] loop
    execute format('drop policy if exists dispositivo on public.%I', t);
    execute format(
      'create policy dispositivo on public.%I as restrictive for all to authenticated using ((select public.dispositivo_ok())) with check ((select public.dispositivo_ok()))',
      t
    );
  end loop;
end $$;

-- Archivos de los albaranes (solo el bucket «albaranes»; los demás no se tocan)
drop policy if exists "albaranes dispositivo" on storage.objects;
create policy "albaranes dispositivo" on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'albaranes' or (select public.dispositivo_ok()))
  with check (bucket_id <> 'albaranes' or (select public.dispositivo_ok()));
