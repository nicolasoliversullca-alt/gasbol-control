-- =====================================================================
-- GasBol Control · 14 · TRABAJAR SIN INTERNET (sincronización)
-- Pegar una sola vez en Supabase → SQL Editor (después del 13).
-- Se puede volver a ejecutar sin problema.
--
--   Cuando se corta Internet, la app guarda en el equipo lo que se registra
--   (órdenes, cobros, clientes, gastos…). Al volver la conexión, lo envía
--   aquí, operación por operación:
--     · Cada operación tiene un identificador único (UUID): si llega dos
--       veces, se aplica UNA sola vez (sin duplicados).
--     · Se aplica con los permisos y reglas de siempre del usuario que la
--       hizo (RLS, validaciones, saldos, factura obligatoria…). Sincronizar
--       NO es aprobar: si una regla no se cumple, la operación queda
--       "rechazada" con el motivo.
--     · Al cambiar un dato que otra persona cambió mientras tanto, NO se
--       sobrescribe: queda como "conflicto" para que alguien decida.
--     · Todo queda registrado (quién, qué equipo, cuándo se hizo y cuándo
--       llegó). Nada se borra.
-- =====================================================================

create table if not exists public.sync_operaciones (
  id            uuid primary key,                -- UUID que generó el equipo
  usuario       uuid not null default auth.uid() references auth.users(id),
  dispositivo   text,
  tipo          text not null check (tipo in ('rpc','insert','upsert','patch')),
  objeto        text,                            -- función o tabla
  descripcion   text,
  args          jsonb,
  creado_local  timestamptz,                     -- cuándo se hizo en el equipo
  recibido      timestamptz not null default now(),
  estado        text not null check (estado in ('aplicado','rechazado','conflicto')),
  resultado     jsonb,
  error         text,
  resuelto      boolean not null default false,
  resuelto_por  uuid references auth.users(id),
  resuelto_en   timestamptz,
  nota          text
);
create index if not exists idx_sync_usuario on public.sync_operaciones(usuario, recibido desc);
create index if not exists idx_sync_estado on public.sync_operaciones(estado) where estado <> 'aplicado';

alter table public.sync_operaciones enable row level security;
drop policy if exists sync_leer on public.sync_operaciones;
create policy sync_leer on public.sync_operaciones for select to authenticated
  using (usuario = auth.uid() or public.es_socio());
drop policy if exists sync_insertar on public.sync_operaciones;
create policy sync_insertar on public.sync_operaciones for insert to authenticated
  with check (usuario = auth.uid());
-- se marca como revisada solo con la función de abajo

-- Qué NO se puede hacer sin Internet (contraseñas, respaldos, identidad, permisos)
create or replace function public.sync_bloqueado(p_tipo text, p_obj text) returns boolean
language sql immutable as $$
  select case when p_tipo = 'rpc' then
      p_obj like 'respaldo%' or p_obj like 'restaurar%' or p_obj like '%clave%' or p_obj like 'sync_%' or p_obj like 'crear_usuario%' or p_obj like 'crear_cuenta%'
      or p_obj like 'trg_%' or p_obj in ('solicitar_restablecer','descartar_solicitud','registrar_auditoria','guardar_mi_fondo',
                                         'restablecer_fondo','marcar_bienvenida','registrar_respaldo','generar_respaldo')
    else
      p_obj in ('profiles','empresa','colores_corporativos','auditoria','sync_operaciones','solicitudes_clave')
      or p_obj like 'respaldos%'
    end
$$;

-- Convierte un valor JSON al tipo del parámetro de la función
create or replace function public.sync_expr(p_ref text, p_tipo oid) returns text
language plpgsql stable as $$
declare t text := format_type(p_tipo, null);
begin
  if t = 'jsonb' then return p_ref;
  elsif t = 'json' then return p_ref || '::json';
  elsif t like '%[]' then
    return format('(select array_agg(x)::%s from jsonb_array_elements_text(%s) x)', t, p_ref);
  else
    return format('((%s) #>> ''{}'')::%s', p_ref, t);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Aplica una operación hecha sin Internet (una sola vez)
-- p_args según el tipo:
--   rpc    → {fn, args:{...}}
--   insert → {tabla, filas:[{...}]}           (cada fila trae su id)
--   upsert → {tabla, filas:[...], conflicto:'col1,col2'}
--   patch  → {tabla, filtros:{col:valor}, cambios:{...}, antes:{...}}
-- Devuelve {estado, resultado, error}
-- ---------------------------------------------------------------------
create or replace function public.sync_ejecutar(p_op uuid, p_tipo text, p_args jsonb, p_dispositivo text default null,
                                                p_creado timestamptz default null, p_desc text default null)
returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  prev public.sync_operaciones;
  obj text; est text := 'aplicado'; res jsonb; err text; q text;
  f record; upd text; cols text; act jsonb; k text; dif jsonb := '{}'; n int;
begin
  if auth.uid() is null then raise exception 'Inicia sesión para sincronizar'; end if;
  if p_op is null then raise exception 'Falta el identificador de la operación'; end if;

  -- ¿Ya llegó antes? → misma respuesta, no se aplica otra vez
  select * into prev from public.sync_operaciones where id = p_op;
  if prev.id is not null then
    if prev.usuario <> auth.uid() then raise exception 'Operación de otro usuario'; end if;
    return jsonb_build_object('estado', prev.estado, 'resultado', prev.resultado, 'error', prev.error, 'repetida', true);
  end if;

  obj := case when p_tipo = 'rpc' then p_args->>'fn' else p_args->>'tabla' end;
  if p_tipo not in ('rpc','insert','upsert','patch') or coalesce(obj,'') = '' then raise exception 'Operación no válida'; end if;
  if obj !~ '^[a-z_][a-z0-9_]*$' then raise exception 'Nombre no válido'; end if;

  if public.sync_bloqueado(p_tipo, obj) then
    est := 'rechazado'; err := 'Esta acción necesita Internet: hazla de nuevo con conexión.';
  else
    begin
      if p_tipo = 'rpc' then
        select p.oid, p.proname, p.prorettype, p.proretset, p.provolatile, p.proargnames, p.proargmodes,
               array(select unnest(p.proargtypes)) as tipos, p.pronargs
          into f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = obj
         order by p.pronargs desc limit 1;
        if f.oid is null then raise exception 'La función % no existe', obj; end if;
        if not has_function_privilege(f.oid, 'execute') then raise exception 'No tienes permiso para %', obj; end if;
        -- parámetros por nombre (los que no vienen usan su valor por defecto)
        select coalesce(string_agg(format('%I => %s', f.proargnames[i], public.sync_expr(format('$1->%L', f.proargnames[i]), f.tipos[i])), ', '), '')
          into cols
          from generate_subscripts(f.tipos, 1) i
         where (p_args->'args') ? f.proargnames[i];
        if f.prorettype = 'void'::regtype then
          execute format('select public.%I(%s)', obj, cols) using p_args->'args';
          res := null;
        elsif f.proretset then
          execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]'') from public.%I(%s) t', obj, cols) into res using p_args->'args';
        else
          execute format('select to_jsonb(public.%I(%s))', obj, cols) into res using p_args->'args';
        end if;

      elsif p_tipo in ('insert','upsert') then
        if to_regclass('public.' || obj) is null then raise exception 'La tabla % no existe', obj; end if;
        select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position) into cols
          from information_schema.columns c
         where c.table_schema = 'public' and c.table_name = obj
           and exists (select 1 from jsonb_array_elements(p_args->'filas') r where r ? c.column_name);
        if cols is null then raise exception 'Fila vacía'; end if;
        q := format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)', obj, cols, cols, obj);
        if p_tipo = 'upsert' then
          select string_agg(format('%I', btrim(x)), ', ') into k from unnest(string_to_array(coalesce(p_args->>'conflicto','id'), ',')) x;
          select string_agg(format('%s = excluded.%s', btrim(x), btrim(x)), ', ') into upd
            from unnest(string_to_array(cols, ', ')) x
           where btrim(x) <> '"id"' and btrim(x) <> 'id'
             and btrim(x) not in (select format('%I', btrim(y)) from unnest(string_to_array(coalesce(p_args->>'conflicto','id'), ',')) y);
          if upd is null then upd := format('%I = excluded.%I', split_part(k, ',', 1), split_part(k, ',', 1)); end if;
          q := q || format(' on conflict (%s) do update set %s', k, upd);
        end if;
        execute format('with ins as (%s returning *) select coalesce(jsonb_agg(to_jsonb(ins)), ''[]'') from ins', q)
          into res using p_args->'filas';

      else -- patch
        if to_regclass('public.' || obj) is null then raise exception 'La tabla % no existe', obj; end if;
        if jsonb_typeof(p_args->'filtros') <> 'object' or p_args->'filtros' = '{}' then raise exception 'Falta el filtro'; end if;
        select string_agg(format('t.%I = (jsonb_populate_record(null::public.%I, $1)).%I', key, obj, key), ' and ')
          into q from jsonb_object_keys(p_args->'filtros') key;
        -- control de conflicto: ¿alguien cambió estos datos mientras tanto?
        if jsonb_typeof(p_args->'antes') = 'object' and p_args->'antes' <> '{}' then
          execute format('select to_jsonb(t) from public.%I t where %s limit 1', obj, q) into act using p_args->'filtros';
          if act is not null then
            for k in select jsonb_object_keys(p_args->'antes') loop
              if (act->k) is distinct from (p_args->'antes'->k)
                 and not (jsonb_typeof(act->k) = 'number' and jsonb_typeof(p_args->'antes'->k) = 'number'
                          and (act->>k)::numeric = (p_args->'antes'->>k)::numeric) then
                dif := dif || jsonb_build_object(k, jsonb_build_object('antes', p_args->'antes'->k, 'ahora', act->k, 'mio', p_args->'cambios'->k));
              end if;
            end loop;
          end if;
        end if;
        -- si ya tiene exactamente el valor nuevo (se aplicó antes de cortarse la conexión), no hay conflicto
        if dif <> '{}' and act is not null and not exists (
             select 1 from jsonb_object_keys(p_args->'cambios') kk
              where (act->kk) is distinct from (p_args->'cambios'->kk)
                and not (jsonb_typeof(act->kk) = 'number' and jsonb_typeof(p_args->'cambios'->kk) = 'number'
                         and (act->>kk)::numeric = (p_args->'cambios'->>kk)::numeric)) then
          dif := '{}';
        end if;
        if dif <> '{}' then
          est := 'conflicto'; res := jsonb_build_object('diferencias', dif);
          err := 'Otra persona cambió este dato mientras no había Internet. No se sobrescribió: revisa y decide.';
        else
          select string_agg(format('%I', key), ', ') into cols from jsonb_object_keys(p_args->'cambios') key
           where exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = obj and c.column_name = key);
          if cols is null then raise exception 'Sin cambios'; end if;
          execute format('with up as (update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $2)) where %s returning t.*) select coalesce(jsonb_agg(to_jsonb(up)), ''[]'') from up',
                         obj, cols, cols, obj, q)
            into res using p_args->'filtros', p_args->'cambios';
          if jsonb_array_length(res) = 0 then
            raise exception 'No se pudo aplicar: el registro no existe o tu usuario no tiene permiso para cambiarlo';
          end if;
        end if;
      end if;
    exception
      -- problemas pasajeros (bloqueos, servidor ocupado): no se registra, el equipo reintenta
      when serialization_failure or deadlock_detected or lock_not_available or query_canceled or too_many_connections then
        raise;
      when unique_violation then
        if p_tipo = 'insert' and (select count(*) from jsonb_array_elements(p_args->'filas') r where r ? 'id') = jsonb_array_length(p_args->'filas') then
          execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]'') from public.%I t where t.id in (select (r->>''id'')::uuid from jsonb_array_elements($1) r)', obj)
            into res using p_args->'filas';
          if jsonb_array_length(res) = jsonb_array_length(p_args->'filas') then
            est := 'aplicado'; err := null;   -- ya estaba guardado (se cortó la respuesta)
          else
            est := 'rechazado'; err := sqlerrm; res := null;
          end if;
        else
          est := 'rechazado'; err := sqlerrm; res := null;
        end if;
      when insufficient_privilege then
        est := 'rechazado'; err := 'Tu usuario no tiene permiso para esta acción.'; res := null;
      when others then
        est := 'rechazado'; err := case when sqlerrm like '%row-level security%' then 'Tu usuario no tiene permiso para esta acción.' else sqlerrm end; res := null;
    end;
  end if;

  insert into public.sync_operaciones (id, usuario, dispositivo, tipo, objeto, descripcion, args, creado_local, estado, resultado, error)
  values (p_op, auth.uid(), left(p_dispositivo, 80), p_tipo, obj, left(p_desc, 300),
          -- lo que no se permite sin Internet (contraseñas, usuarios, respaldos) no se guarda: podría traer una contraseña
          case when public.sync_bloqueado(p_tipo, obj) then jsonb_build_object('nota', 'datos no guardados') else p_args end,
          p_creado, est, res, err);
  return jsonb_build_object('estado', est, 'resultado', res, 'error', err);
end $$;
grant execute on function public.sync_ejecutar(uuid, text, jsonb, text, timestamptz, text) to authenticated;

-- Marcar como revisada una operación rechazada o en conflicto (no se borra)
create or replace function public.sync_marcar_revisada(p_op uuid, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.sync_operaciones set resuelto = true, resuelto_por = auth.uid(), resuelto_en = now(), nota = left(p_nota, 300)
   where id = p_op and estado <> 'aplicado' and (usuario = auth.uid() or public.es_socio());
  if not found then raise exception 'Operación no encontrada'; end if;
end $$;
grant execute on function public.sync_marcar_revisada(uuid, text) to authenticated;

-- Para los socios: lo que no se pudo aplicar, de todos los equipos
create or replace function public.sync_problemas(p_dias int default 30)
returns table (id uuid, usuario text, dispositivo text, tipo text, objeto text, descripcion text, creado_local timestamptz,
               recibido timestamptz, estado text, error text, resultado jsonb, resuelto boolean, nota text)
language sql stable security definer set search_path = public as $$
  select s.id, coalesce(p.nombre, p.email), s.dispositivo, s.tipo, s.objeto, s.descripcion, s.creado_local, s.recibido,
         s.estado, s.error, s.resultado, s.resuelto, s.nota
    from public.sync_operaciones s left join public.profiles p on p.id = s.usuario
   where s.estado <> 'aplicado' and s.recibido > now() - make_interval(days => p_dias)
     and (s.usuario = auth.uid() or public.es_socio())
   order by s.resuelto, s.recibido desc
$$;
grant execute on function public.sync_problemas(int) to authenticated;

-- Para saber si el servidor responde (el indicador de la app lo usa)
create or replace function public.sync_ping() returns timestamptz language sql stable as $$ select now() $$;
grant execute on function public.sync_ping() to anon, authenticated;

-- Listo. La app sincroniza sola al volver Internet.
