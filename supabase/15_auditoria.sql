-- =====================================================================
-- GasBol · Archivo 15: correcciones de la auditoría (seguridad y datos)
-- Pegar en Supabase → SQL Editor → Run, DESPUÉS del 14.
-- Se puede volver a ejecutar sin problema (también conviene volver a
-- ejecutarlo si en el futuro se pega otro archivo nuevo).
--
-- Qué corrige:
--  A. Funciones del técnico y del conteo que dejaban pasar a alguien SIN
--     sesión (o a cualquiera en órdenes sin técnico asignado).
--  B. Dos cobros al mismo tiempo podían pasar el saldo y dejar mal el
--     "pagado" de la orden. Igual para pagos de compras/gastos fijos y
--     movimientos de caja. Ahora se atienden uno por uno.
--  C. Nadie sin sesión puede ejecutar funciones de la base (salvo pedir
--     el restablecimiento de contraseña). Las funciones internas (stock,
--     saldos, adelantos de sueldo, gastos fijos…) solo las usa la propia
--     base, no se pueden llamar desde fuera.
--  D. Precio negativo en productos de la orden y textos gigantes.
-- =====================================================================

-- ---------- A y B: funciones corregidas ----------
-- orden_taller
CREATE OR REPLACE FUNCTION public.orden_taller(p_orden uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.ordenes; r jsonb;
begin
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or auth.uid() is null or not coalesce(o.tecnico_id = auth.uid() or o.ayudante_id = auth.uid(), false) then
    raise exception 'Esta orden no está asignada a ti';
  end if;
  select jsonb_build_object(
    'id', o.id, 'numero', o.numero, 'estado', o.estado, 'sucursal_id', o.sucursal_id,
    'placa', v.placa, 'tipo_kit', v.tipo_kit, 'cliente', c.nombre, 'servicio', coalesce(o.servicios_texto, sv.nombre),
    'observaciones', o.observaciones, 'obs_tecnico', o.obs_tecnico,
    'soy_ayudante', o.ayudante_id = auth.uid(),
    'cilindros', (select coalesce(jsonb_agg(jsonb_build_object('posicion', ci.posicion, 'tamano', ci.tamano, 'nro_serie', ci.nro_serie) order by ci.posicion), '[]')
                    from public.cilindros ci where ci.id = any(o.cilindros_ids)),
    'repuestos', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'producto', p.nombre, 'codigo', p.codigo,
                    'cantidad', r.cantidad, 'nro_serie', r.nro_serie, 'anulado', r.anulado, 'vendido', r.vendido, 'mio', r.creado_por = auth.uid())
                    order by r.creado), '[]')
                  from public.orden_repuestos r join public.productos p on p.id = r.producto_id where r.orden_id = o.id))
  into r
  from public.vehiculos v
  join public.clientes c on c.id = v.cliente_id
  left join public.servicios sv on sv.id = o.servicio_id
  where v.id = o.vehiculo_id;
  return r;
end $function$;

-- taller_agregar_repuesto
CREATE OR REPLACE FUNCTION public.taller_agregar_repuesto(p_orden uuid, p_producto uuid, p_cantidad numeric, p_serie text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.ordenes;
begin
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or auth.uid() is null or not coalesce(o.tecnico_id = auth.uid() or o.ayudante_id = auth.uid(), false) then raise exception 'Esta orden no está asignada a ti'; end if;
  if o.estado not in ('recibido','en_trabajo') then raise exception 'La orden ya está terminada: pide a la secretaria que cargue el repuesto'; end if;
  insert into public.orden_repuestos (orden_id, producto_id, cantidad, nro_serie, vendido) values (p_orden, p_producto, p_cantidad, p_serie, false);
end $function$;

-- taller_observacion
CREATE OR REPLACE FUNCTION public.taller_observacion(p_orden uuid, p_texto text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.ordenes;
begin
  select * into o from public.ordenes where id = p_orden;
  if o.id is null or auth.uid() is null or not coalesce(o.tecnico_id = auth.uid() or o.ayudante_id = auth.uid(), false) then raise exception 'Esta orden no está asignada a ti'; end if;
  update public.ordenes set obs_tecnico = p_texto where id = p_orden;
end $function$;

-- taller_cambiar_estado
CREATE OR REPLACE FUNCTION public.taller_cambiar_estado(p_orden uuid, p_estado text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.ordenes;
begin
  select * into o from public.ordenes where id = p_orden;
  if auth.uid() is null or o.tecnico_id is distinct from auth.uid() then raise exception 'Solo el técnico asignado cambia el estado'; end if;
  if not ((o.estado = 'recibido' and p_estado = 'en_trabajo') or (o.estado = 'en_trabajo' and p_estado = 'terminado')) then
    raise exception 'Cambio de estado no permitido';
  end if;
  update public.ordenes set estado = p_estado where id = p_orden;
end $function$;

-- taller_anular_repuesto
CREATE OR REPLACE FUNCTION public.taller_anular_repuesto(p_linea uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.orden_repuestos; o public.ordenes;
begin
  select * into r from public.orden_repuestos where id = p_linea;
  select * into o from public.ordenes where id = r.orden_id;
  if auth.uid() is null or r.creado_por is distinct from auth.uid() or r.vendido then raise exception 'Solo puedes quitar los repuestos que tú cargaste'; end if;
  if o.estado not in ('recibido','en_trabajo') then raise exception 'La orden ya está terminada'; end if;
  update public.orden_repuestos set anulado = true, motivo_anulacion = p_motivo where id = p_linea;
end $function$;

-- iniciar_conteo
CREATE OR REPLACE FUNCTION public.iniciar_conteo(p_conteo uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.conteos;
begin
  select * into c from public.conteos where id = p_conteo for update;
  if c.id is null then raise exception 'Conteo no encontrado'; end if;
  if c.id is null or auth.uid() is null or c.asignado_a is distinct from auth.uid() then raise exception 'Este conteo está asignado a otro socio'; end if;
  if c.estado = 'cerrado' then raise exception 'El conteo ya está cerrado'; end if;
  insert into public.conteo_items (conteo_id, producto_id)
  select c.id, p.id from public.productos p
   where p.activo or exists (select 1 from public.stock s where s.producto_id = p.id and s.sucursal_id = c.sucursal_id and s.cantidad <> 0)
  on conflict (conteo_id, producto_id) do nothing;
  update public.conteos set estado = 'en_curso', iniciado_en = coalesce(iniciado_en, now()) where id = c.id;
end $function$;

-- guardar_conteo
CREATE OR REPLACE FUNCTION public.guardar_conteo(p_conteo uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.conteos; it jsonb;
begin
  select * into c from public.conteos where id = p_conteo;
  if c.id is null or auth.uid() is null or c.asignado_a is distinct from auth.uid() then raise exception 'Este conteo está asignado a otro socio'; end if;
  if c.estado <> 'en_curso' then raise exception 'El conteo no está en curso'; end if;
  for it in select * from jsonb_array_elements(p) loop
    if nullif(it->>'contado','') is not null and (it->>'contado')::numeric < 0 then raise exception 'Lo contado no puede ser negativo'; end if;
    update public.conteo_items set contado = nullif(it->>'contado','')::numeric where id = (it->>'item_id')::uuid and conteo_id = c.id;
  end loop;
end $function$;

-- cerrar_conteo
CREATE OR REPLACE FUNCTION public.cerrar_conteo(p_conteo uuid, p_explicacion text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.conteos; i record; dif numeric; falt numeric := 0; sobr numeric := 0; mes text;
begin
  select * into c from public.conteos where id = p_conteo for update;
  if c.id is null or auth.uid() is null or c.asignado_a is distinct from auth.uid() then raise exception 'Este conteo está asignado a otro socio'; end if;
  if c.estado <> 'en_curso' then raise exception 'El conteo no está en curso'; end if;
  if exists (select 1 from public.conteo_items where conteo_id = c.id and contado is null) then
    raise exception 'Faltan productos por contar (pon 0 si no hay)';
  end if;
  mes := to_char(c.mes, 'MM/YYYY');
  for i in select ci.id, ci.producto_id, ci.contado, p.costo, coalesce(s.cantidad, 0) as sistema
             from public.conteo_items ci join public.productos p on p.id = ci.producto_id
             left join public.stock s on s.producto_id = ci.producto_id and s.sucursal_id = c.sucursal_id
            where ci.conteo_id = c.id loop
    dif := i.contado - i.sistema;
    update public.conteo_items set sistema = i.sistema, costo_unitario = i.costo where id = i.id;
    if dif <> 0 then
      perform public.mover_stock(i.producto_id, c.sucursal_id, dif, 'conteo', null, 'Conteo físico ' || mes);
      if dif < 0 then falt := falt + (-dif) * i.costo; else sobr := sobr + dif * i.costo; end if;
    end if;
  end loop;
  if (falt > 0 or sobr > 0) and coalesce(btrim(p_explicacion),'') = '' then
    raise exception 'Hay diferencias: escribe la explicación';
  end if;
  update public.conteos set estado = 'cerrado', cerrado_por = auth.uid(), cerrado_en = now(),
    explicacion = nullif(btrim(p_explicacion),''), faltante_bs = falt, sobrante_bs = sobr where id = c.id;
  return jsonb_build_object('faltante', round(falt, 2), 'sobrante', round(sobr, 2));
end $function$;

-- trg_pagos_validar
CREATE OR REPLACE FUNCTION public.trg_pagos_validar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o public.ordenes;
  saldo numeric;
begin
  select * into o from public.ordenes where id = new.orden_id for update;  -- un cobro a la vez por orden (evita cobrar de más)
  if tg_op = 'INSERT' then
    if o.anulado then raise exception 'La orden está anulada'; end if;
    new.sucursal_id := o.sucursal_id;
    new.fecha := public.hoy_bo();
    new.anulado := false;
    -- Cuenta: QR → la cuenta QR de la sucursal; depósito → la elegida (o la QR de la sucursal)
    if new.forma = 'efectivo' then
      new.cuenta_id := null;
    elsif new.forma = 'qr' or new.cuenta_id is null then
      new.cuenta_id := public.cuenta_qr_sucursal(new.sucursal_id);
      if new.cuenta_id is null then
        raise exception 'La sucursal no tiene cuenta QR configurada (Configuración → Cuentas bancarias)';
      end if;
    elsif not exists (select 1 from public.cuentas where id = new.cuenta_id and activa) then
      raise exception 'La cuenta elegida no está activa';
    end if;
    if public.dia_cerrado(new.sucursal_id, new.fecha) then
      raise exception 'La caja de hoy ya se cerró en esta sucursal: el cobro no se puede registrar hoy';
    end if;
    saldo := public.saldo_cliente(o);
    if new.monto > saldo then
      raise exception 'El cobro (Bs %) es mayor al saldo de la orden (Bs %)', new.monto, saldo;
    end if;
    new.tipo := case when new.monto = saldo and o.pagado = 0 then 'total'
                     when new.monto = saldo then 'saldo'
                     else 'adelanto' end;
  else
    if new.monto <> old.monto or new.forma <> old.forma or new.orden_id <> old.orden_id or new.fecha <> old.fecha
       or (new.cuenta_id is distinct from old.cuenta_id and coalesce(current_setting('gasbol.migracion', true),'0') <> '1') then
      raise exception 'Un cobro no se modifica: un socio lo anula y se registra de nuevo';
    end if;
    if new.anulado <> old.anulado then
      if auth.uid() is not null and not public.es_socio() then raise exception 'Solo un socio puede anular un cobro'; end if;
      if not new.anulado then raise exception 'Un cobro anulado no se reactiva'; end if;
      if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular hay que escribir el motivo'; end if;
      if public.dia_cerrado(old.sucursal_id, old.fecha) then
        raise exception 'Ese día ya tiene cierre de caja firmado: el cobro no se puede anular';
      end if;
      if o.estado = 'entregado' then raise exception 'La orden ya fue entregada: el cobro no se puede anular'; end if;
    end if;
  end if;
  return new;
end $function$;

-- trg_pagos_egresos_validar
CREATE OR REPLACE FUNCTION public.trg_pagos_egresos_validar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.compras; g public.gastos_fijos; saldo numeric;
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'anulado' - 'motivo_anulacion') <> (to_jsonb(old) - 'anulado' - 'motivo_anulacion') or old.anulado then
      raise exception 'Un pago registrado no se modifica; anúlalo y registra otro';
    end if;
    if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular hay que escribir el motivo'; end if;
    return new;
  end if;
  new.usuario := auth.uid(); new.creado := now(); new.anulado := false;
  if new.fecha > public.hoy_bo() then raise exception 'La fecha del pago no puede ser futura'; end if;
  if new.origen = 'cuenta' then
    if new.cuenta_id is null or not exists (select 1 from public.cuentas where id = new.cuenta_id and activa) then
      raise exception 'Elige la cuenta del banco de la que sale el pago';
    end if;
  else
    new.cuenta_id := null;
  end if;
  if new.tipo = 'compra' then
    select * into c from public.compras where id = new.compra_id for update;
    if c.id is null then raise exception 'Compra no encontrada'; end if;
    if c.estado <> 'aprobada' then raise exception 'Solo se pagan compras aprobadas'; end if;
    saldo := c.monto_total - public.pagado_compra(c.id) - public.credito_compra(c.id);
    new.gasto_fijo_id := null; new.mes := null;
  else
    select * into g from public.gastos_fijos where id = new.gasto_fijo_id for update;
    if g.id is null then raise exception 'Gasto fijo no encontrado'; end if;
    if new.mes is null then raise exception 'Indica el mes que se paga'; end if;
    new.mes := date_trunc('month', new.mes)::date;
    if g.vigente_desde > (new.mes + interval '1 month - 1 day')::date or (g.vigente_hasta is not null and g.vigente_hasta < new.mes) then
      raise exception 'Ese gasto fijo no estaba vigente en ese mes';
    end if;
    saldo := public.monto_gasto_mes(g.id, new.mes) - public.pagado_gasto_fijo(g.id, new.mes);
    new.compra_id := null;
  end if;
  if new.monto > saldo then raise exception 'El pago (Bs %) es mayor a lo que falta pagar (Bs %)', new.monto, saldo; end if;
  return new;
end $function$;

-- trg_caja_mov_validar
CREATE OR REPLACE FUNCTION public.trg_caja_mov_validar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  saldo numeric; tope numeric; disp numeric;
  toca_efectivo boolean; toca_qr boolean;
begin
  if tg_op = 'INSERT' then perform 1 from public.sucursales where id = new.sucursal_id for update; end if;  -- un movimiento de caja a la vez por sucursal
  if tg_op = 'INSERT' then
    if new.sucursal_id is null then new.sucursal_id := public.mi_sucursal(); end if;
    new.fecha := public.hoy_bo();
    new.anulado := false;
    -- Gastos y pagos: deben tener grupo y concepto de gasto
    if new.tipo in ('gasto_caja_chica','pago_efectivo','pago_qr') then
      if new.concepto_id is null then raise exception 'Elige el grupo y el concepto del gasto'; end if;
      if not exists (select 1 from public.gasto_conceptos c join public.gasto_grupos g on g.id = c.grupo_id
                     where c.id = new.concepto_id and c.activo and g.activo) then
        raise exception 'El concepto de gasto elegido no está activo';
      end if;
      if coalesce(btrim(new.concepto),'') = '' then
        select nombre into new.concepto from public.gasto_conceptos where id = new.concepto_id;
      end if;
    else
      new.concepto_id := null;
    end if;
    if coalesce(btrim(new.concepto),'') = '' then raise exception 'Escribe el concepto'; end if;
    if new.tipo = 'reposicion_caja_chica' then new.origen := coalesce(new.origen, 'efectivo'); else new.origen := null; end if;
    if new.tipo not in ('deposito_banco') then new.cuenta_id := null; end if;

    toca_efectivo := new.tipo in ('deposito_banco','pago_efectivo') or (new.tipo = 'reposicion_caja_chica' and new.origen = 'efectivo');
    toca_qr := new.tipo = 'pago_qr' or (new.tipo = 'reposicion_caja_chica' and new.origen = 'qr');
    if public.dia_cerrado(new.sucursal_id, new.fecha) then
      raise exception 'La caja de hoy ya se cerró en esta sucursal: este movimiento no se puede registrar hoy';
    end if;
    if new.tipo in ('gasto_caja_chica','pago_efectivo','pago_qr') and coalesce(new.comprobante,'') = '' then
      raise exception 'Este pago necesita la foto del comprobante';
    end if;

    -- No se puede sacar más efectivo del que hay en la caja
    if toca_efectivo then
      disp := public.efectivo_esperado(new.sucursal_id, new.fecha);
      if new.monto > disp then
        raise exception 'No hay suficiente efectivo en caja: hay Bs % y se quiere sacar Bs %', disp, new.monto;
      end if;
    end if;
    -- Pagos y reposiciones desde la cuenta QR de la sucursal
    if toca_qr then
      new.cuenta_id := public.cuenta_qr_sucursal(new.sucursal_id);
      if new.cuenta_id is null then raise exception 'La sucursal no tiene cuenta QR configurada'; end if;
      disp := public.saldo_cuenta(new.cuenta_id, new.fecha);
      if new.monto > disp then
        raise exception 'No hay suficiente saldo en la cuenta QR: hay Bs % y se quiere pagar Bs %', disp, new.monto;
      end if;
    end if;

    saldo := public.saldo_caja_chica(new.sucursal_id);
    select tope_caja_chica into tope from public.sucursales where id = new.sucursal_id;
    if new.tipo = 'gasto_caja_chica' then
      if new.monto > saldo then
        raise exception 'El gasto (Bs %) supera el saldo de caja chica (Bs %)', new.monto, saldo;
      end if;
    elsif new.tipo = 'reposicion_caja_chica' then
      if saldo + new.monto > tope then
        raise exception 'Con esta reposición la caja chica pasaría el tope (Bs %). Máximo a reponer: Bs %', tope, tope - saldo;
      end if;
    elsif new.tipo = 'deposito_banco' then
      if new.cuenta_id is null then new.cuenta_id := public.cuenta_qr_sucursal(new.sucursal_id); end if;
      if new.cuenta_id is null or not exists (select 1 from public.cuentas where id = new.cuenta_id and activa) then
        raise exception 'Elige la cuenta del banco donde se depositó';
      end if;
    end if;
  else
    if new.monto <> old.monto or new.tipo <> old.tipo or new.sucursal_id <> old.sucursal_id
       or (new.origen is distinct from old.origen and coalesce(current_setting('gasbol.migracion', true),'0') <> '1')
       or (new.concepto_id is distinct from old.concepto_id and coalesce(current_setting('gasbol.migracion', true),'0') <> '1')
       or (new.cuenta_id is distinct from old.cuenta_id and coalesce(current_setting('gasbol.migracion', true),'0') <> '1') then
      raise exception 'Un movimiento de caja no se modifica: un socio lo anula y se registra de nuevo';
    end if;
    if new.anulado <> old.anulado then
      if auth.uid() is not null and not public.es_socio() then raise exception 'Solo un socio puede anular'; end if;
      if not new.anulado then raise exception 'Un movimiento anulado no se reactiva'; end if;
      if coalesce(btrim(new.motivo_anulacion),'') = '' then raise exception 'Para anular hay que escribir el motivo'; end if;
      if public.dia_cerrado(old.sucursal_id, old.fecha) then
        raise exception 'Ese día ya tiene cierre firmado: el movimiento no se puede anular';
      end if;
    end if;
  end if;
  return new;
end $function$;

-- ---------- D: datos que no deben entrar ----------
do $$
declare r record;
begin
  for r in select * from (values
      ('orden_repuestos', 'orden_repuestos_precio_no_negativo', 'precio_unitario is null or precio_unitario >= 0'),
      ('clientes',        'clientes_nombre_largo',              'char_length(nombre) <= 150'),
      ('clientes',        'clientes_whatsapp_largo',            'whatsapp is null or char_length(whatsapp) <= 30'),
      ('vehiculos',       'vehiculos_placa_larga',              'char_length(placa) <= 20'),
      ('ordenes',         'ordenes_obs_larga',                  'observaciones is null or char_length(observaciones) <= 4000'),
      ('ordenes',         'ordenes_cliente_nombre_largo',       'cliente_nombre is null or char_length(cliente_nombre) <= 150'),
      ('productos',       'productos_nombre_largo',             'char_length(nombre) <= 200'),
      ('caja_movimientos','caja_concepto_largo',                'concepto is null or char_length(concepto) <= 500')
    ) as t(tabla, nombre, regla)
  loop
    if not exists (select 1 from pg_constraint where conname = r.nombre) then
      -- NOT VALID: no revisa lo que ya existe (para no frenar la instalación), sí todo lo nuevo
      execute format('alter table public.%I add constraint %I check (%s) not valid', r.tabla, r.nombre, r.regla);
      begin
        execute format('alter table public.%I validate constraint %I', r.tabla, r.nombre);
      exception when check_violation then
        raise notice 'Hay datos antiguos en % que no cumplen %; la regla igual se aplica a lo nuevo', r.tabla, r.nombre;
      end;
    end if;
  end loop;
end $$;

-- ---------- C: permisos de ejecución ----------
do $$
declare f record; con_sesion boolean; internas text[] := array[
  'actualizar_recal_vehiculo','adelantos_del_mes','credito_compra','cuenta_qr_sucursal','devuelto_compra','dia_cerrado',
  'dinero_devuelto','efectivo_esperado','entrar_series','es_mantenimiento','fin_suc','gasto_fijo_mensual','monto_gasto_mes',
  'mover_stock','movimientos_cuenta','movimientos_cuenta_extra','movimientos_cuenta_extra6','movimientos_cuenta_extra7',
  'orden_tiene','pagado_compra','pagado_gasto_fijo','precio_programa_vigente','recalcular_costo_orden','recalcular_total_orden',
  'reparto_sucursal','saldo_caja_chica','saldo_cuenta','socio_de','socio_para_contar','sucursal_vehiculo','exigir',
  'respaldo_formato','respaldo_ultimo_cambio'];
begin
  for f in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' loop
    -- 1) Sin sesión (anon) no se ejecuta nada. Se respeta quién con sesión podía usarla.
    con_sesion := has_function_privilege('authenticated', f.oid, 'execute');
    execute format('revoke execute on function %s from public, anon', f.oid::regprocedure);
    if con_sesion and not (f.proname = any(internas)) then
      execute format('grant execute on function %s to authenticated', f.oid::regprocedure);
    end if;
    -- 2) Funciones internas: solo las llama la propia base (desde otras funciones)
    if f.proname = any(internas) then
      execute format('revoke execute on function %s from authenticated', f.oid::regprocedure);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f.oid::regprocedure);
    end if;
  end loop;
end $$;
-- Lo único que se puede hacer sin sesión: pedir que un socio restablezca la contraseña
grant execute on function public.solicitar_restablecer(text, text) to anon;
