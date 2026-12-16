#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Escritura REAL en Bohao (albaran de proveedor + productos nuevos + stock + precios opcionales).

Solo se usa cuando se cumplen TODAS estas condiciones (las comprueba servicio.py):
  1. la persona ha pulsado «Aprobar y escribir en Bohao» en la web despues de ver la simulacion,
  2. existe el archivo D:\\duihuo_agente\\ESCRITURA_ACTIVADA.txt (lo crea la tienda tras dar su ok por escrito),
  3. la simulacion hecha justo antes de escribir da el mismo resumen que la aprobada.

Todo va en UNA transaccion: o entra todo o no entra nada. Usa solo SELECT/INSERT/UPDATE (el usuario del
agente no puede borrar). No usa los procedimientos de Bohao (no hace falta EXECUTE ni DELETE):
  - n.º de albaran: como new_document_no (AAAAMM + orden), con la fila de «documentono»
  - stock: suma directa en «stock» (lo mismo que hace update_stock con lo pendiente en «stockcambio»)
Cada escritura deja un registro en D:\\duihuo_agente\\escrituras\\<trabajo>.json con los valores de antes.
"""
import json
import os
from datetime import date, datetime
from decimal import Decimal

import pymysql

from agente import (D, buscar_articulo, coste_neto, dec, pvp_propuesto, redondea, simular)

ALMACEN = 1
MARCA = "[duihuo:%s]"
CARPETA_REGISTROS = r"D:\duihuo_agente\escrituras"
FLAG_POR_DEFECTO = r"D:\duihuo_agente\ESCRITURA_ACTIVADA.txt"


class EscrituraError(Exception):
    pass


def escritura_activada(ruta=FLAG_POR_DEFECTO):
    return os.path.exists(ruta)


def conectar_escritura(cfg):
    return pymysql.connect(host=cfg["host"], port=int(cfg["port"]), user=cfg["user"], password=cfg["password"],
                           database=cfg["database"], charset="utf8mb4", autocommit=False,
                           cursorclass=pymysql.cursors.DictCursor)


def _codigo(l):
    return ((l.get("ean") or l.get("ref") or "").strip())


def _iva_y_req(cur, tasa):
    t = dec(tasa, D(21))
    cur.execute("SELECT IVA, REQ FROM ivatipo WHERE IVA=%s LIMIT 1", (t,))
    r = cur.fetchone()
    return (r["IVA"], r["REQ"]) if r else (t, D(0))


def _numero_documento(cur, fecha):
    """Siguiente n.º de albaran de proveedor del mes y deja la fila de documentono al dia (con bloqueo)."""
    mes = "%04d%02d" % (fecha.year, fecha.month)
    cur.execute("SELECT No FROM documentono WHERE DocumentoTipo='albaranproveedor' AND ID=PERIOD_DIFF(%s,'000000') FOR UPDATE", (mes,))
    r = cur.fetchone()
    if r and int(r["No"]) > 0:
        orden = int(r["No"]) + 1
        cur.execute("UPDATE documentono SET No=%s WHERE DocumentoTipo='albaranproveedor' AND ID=PERIOD_DIFF(%s,'000000')", (orden, mes))
    else:
        cur.execute("SELECT MAX(DocumentoNo) AS m FROM albaranproveedor WHERE DATE_FORMAT(Fecha,'%%Y%%m')=%s FOR UPDATE", (mes,))
        m = cur.fetchone()["m"]
        orden = int(str(m)[6:]) + 1 if m and str(m)[:6] == mes else 1
        if r:
            cur.execute("UPDATE documentono SET No=%s WHERE DocumentoTipo='albaranproveedor' AND ID=PERIOD_DIFF(%s,'000000')", (orden, mes))
        else:
            cur.execute("INSERT INTO documentono (DocumentoTipo, ID, No, Especial) VALUES ('albaranproveedor', PERIOD_DIFF(%s,'000000'), %s, 0)", (mes, orden))
    return int(mes) * 1000000 + orden


def _comparable(resumen):
    return {k: resumen.get(k) for k in ("lineas", "productos_nuevos", "productos_existentes", "con_cambio_de_precio", "omitidas", "actualizar_precios")}


def escribir(con_lectura, con_escritura, albaran, job_id, resumen_aprobado=None, carpeta_registros=CARPETA_REGISTROS):
    """Escribe el albaran en Bohao. Devuelve un dict con lo hecho (texto incluido). Lanza EscrituraError si no procede."""
    opciones = albaran.get("options") or {}
    # 1) Simulacion justo ahora: si Bohao ha cambiado desde que la persona aprobo, no se escribe
    informe = simular(con_lectura, albaran)
    if resumen_aprobado is not None and _comparable(informe["resumen"]) != _comparable(resumen_aprobado):
        raise EscrituraError("Bohao ha cambiado desde la simulacion aprobada (por ejemplo, otro sistema ha dado de alta o cambiado productos). Vuelve a enviar el albaran para simular de nuevo.")
    if informe["proveedor"].get("estado") != "ok":
        raise EscrituraError("El proveedor de Bohao no esta elegido o no existe: elige el proveedor y vuelve a enviar.")
    proveedor = int(informe["proveedor"]["id"])
    try:
        fecha = date.fromisoformat(str(albaran.get("date") or "")[:10])
    except ValueError:
        fecha = date.today()
    actualizar = bool(opciones.get("update_prices"))
    marca = MARCA % job_id
    hoy = datetime.now().replace(microsecond=0)
    registro = {"trabajo": job_id, "fecha_escritura": hoy.isoformat(), "proveedor": proveedor, "productos_nuevos": [], "precios_antes": [], "stock": []}

    cur = con_escritura.cursor()
    try:
        # Ya escrito? (por si el agente se cae despues de confirmar y antes de avisar a la web)
        cur.execute("SELECT DocumentoNo FROM albaranproveedor WHERE Observacion LIKE %s LIMIT 1", ("%" + marca + "%",))
        previo = cur.fetchone()
        if previo:
            con_escritura.rollback()
            return {"estado": "ya_escrito", "documento": int(previo["DocumentoNo"]), "texto": "Este envio ya estaba escrito en Bohao (albaran %s)." % previo["DocumentoNo"]}

        cur.execute("SELECT IntegerValor FROM opcion WHERE ID='StockBloqueado'")
        fila = cur.fetchone()
        stock_bloqueado = bool(fila and fila["IntegerValor"])
        iva, req = _iva_y_req(cur, opciones.get("iva_rate", 21))
        documento = _numero_documento(cur, fecha)

        lineas, total, cantidad_total = [], D(0), D(0)
        vistos = set()
        orden = 0
        for l in albaran.get("lines", []):
            code = _codigo(l)
            qty = dec(l.get("qty"))
            if not code or qty is None or qty <= 0:
                continue
            if len(code) > 20:
                raise EscrituraError("El codigo %s es demasiado largo para Bohao (maximo 20)." % code)
            coste = coste_neto(l, bool(opciones.get("prices_with_iva")), opciones.get("iva_rate"))
            art, _como = buscar_articulo(cur, l.get("ean") or "", l.get("ref") or "")
            if not art and l.get("ref"):
                art, _como = buscar_articulo(cur, l.get("ref"))
            # releer con bloqueo para no pisar a otro sistema
            if art:
                cur.execute("SELECT * FROM articulo WHERE ArticuloID=%s FOR UPDATE", (art["ArticuloID"],))
                art = cur.fetchone()
            pvp, _origen = pvp_propuesto(l, opciones, existente=bool(art))
            nombre = (l.get("description") or code).strip()[:255]
            if not art:
                if pvp is None or pvp <= 0:
                    raise EscrituraError("El producto nuevo %s (%s) no tiene PVP: ponlo en el albaran (Precio de venta) o indica un margen." % (code, nombre))
                cur.execute(
                    "INSERT INTO articulo (ArticuloID, CodigoBarra, NombreES, PrecioDetalle, PrecioCoste, FechaPrecioCoste, ClaseID, EmpresaID, FacturaPorcentaje, Observacion) "
                    "VALUES (%s,'',%s,%s,%s,%s,%s,%s,100.00,%s)",
                    (code, nombre, pvp, coste, fecha, int(opciones.get("default_class") or 1), proveedor, "Alta automatica desde Maquina Duihuo"))
                registro["productos_nuevos"].append({"ArticuloID": code, "NombreES": nombre, "PrecioDetalle": str(pvp), "PrecioCoste": str(coste)})
                articulo_id = code
            else:
                articulo_id = art["ArticuloID"]
                if art.get("Bloqueado"):
                    raise EscrituraError("El producto %s esta BLOQUEADO en Bohao; desbloquealo o quitalo del albaran." % articulo_id)
                if actualizar:
                    cambios = {}
                    if coste and coste > 0 and coste != art["PrecioCoste"]:
                        cambios["PrecioCoste"] = coste
                    if pvp is not None and pvp > 0 and pvp != art["PrecioDetalle"]:
                        if art.get("Oferta"):
                            registro.setdefault("avisos", []).append("%s esta en OFERTA: no se cambia su PVP." % articulo_id)
                        else:
                            cambios["PrecioDetalle"] = pvp
                    if cambios:
                        registro["precios_antes"].append({"ArticuloID": articulo_id, "PrecioCoste": str(art["PrecioCoste"]), "PrecioDetalle": str(art["PrecioDetalle"]),
                                                          "FechaPrecioCoste": str(art["FechaPrecioCoste"]), "nuevos": {k: str(v) for k, v in cambios.items()}})
                        sets = ", ".join("%s=%%s" % k for k in cambios)
                        valores = list(cambios.values())
                        if "PrecioCoste" in cambios:
                            sets += ", FechaPrecioCoste=%s"
                            valores.append(fecha)
                        cur.execute("UPDATE articulo SET " + sets + " WHERE ArticuloID=%s", valores + [articulo_id])
                        if "PrecioCoste" in cambios:
                            cur.execute("INSERT INTO articulopreciocoste (ArticuloID, PrecioCoste, Descuento, PrecioFinal, DocumentoNo, EmpresaID, Fecha) VALUES (%s,%s,0,%s,%s,%s,%s)",
                                        (articulo_id, coste, coste, documento, proveedor, hoy))
            if articulo_id in vistos:
                raise EscrituraError("El codigo %s esta repetido en el albaran: junta las lineas antes de enviar." % articulo_id)
            vistos.add(articulo_id)
            orden += 1
            lineas.append((articulo_id, nombre, coste, qty, orden))
            total += coste * qty
            cantidad_total += qty
            if not stock_bloqueado:
                cur.execute("SELECT stock FROM stock WHERE AlmacenID=%s AND ArticuloID=%s AND PropID1='' AND PropID2='' FOR UPDATE", (ALMACEN, articulo_id))
                s = cur.fetchone()
                antes = s["stock"] if s else D(0)
                if s:
                    cur.execute("UPDATE stock SET stock=stock+%s WHERE AlmacenID=%s AND ArticuloID=%s AND PropID1='' AND PropID2=''", (qty, ALMACEN, articulo_id))
                else:
                    cur.execute("INSERT INTO stock (AlmacenID, ArticuloID, PropCount, PropID1, PropID2, stock) VALUES (%s,%s,0,'','',%s)", (ALMACEN, articulo_id, qty))
                registro["stock"].append({"ArticuloID": articulo_id, "antes": str(antes), "despues": str(antes + qty)})
        if not lineas:
            raise EscrituraError("El albaran no tiene ninguna linea con codigo y cantidad.")

        obs = ("Maquina Duihuo: %s %s " % (albaran.get("supplier", ""), albaran.get("number", ""))).strip()[:1900] + " " + marca
        cur.execute(
            "INSERT INTO albaranproveedor (DocumentoNo, EmpresaID, PrecioUsado, Total, CantidadTotal, LineaTotal, Fecha, FechaEntrada, OperadorID, AlmacenID, OrdenadorNombre, Observacion) "
            "VALUES (%s,%s,10,%s,%s,0,%s,%s,1,%s,'DUIHUO',%s)",
            (documento, proveedor, redondea(total, 4), cantidad_total, fecha, hoy, ALMACEN, obs))
        for articulo_id, nombre, coste, qty, n in lineas:
            cur.execute(
                "INSERT INTO albaranproveedorarticulo (DocumentoNo, ArticuloID, PropCount, NombreES, Precio, Cantidad, IVA, REQ, Descuento, PrecioCoste, OrdenNo) "
                "VALUES (%s,%s,0,%s,%s,%s,%s,%s,0,%s,%s)", (documento, articulo_id, nombre, coste, qty, iva, req, coste, n))
        con_escritura.commit()
    except Exception:
        con_escritura.rollback()
        raise
    finally:
        cur.close()

    registro["documento"] = documento
    registro["stock_bloqueado"] = stock_bloqueado
    try:
        os.makedirs(carpeta_registros, exist_ok=True)
        with open(os.path.join(carpeta_registros, "%s.json" % job_id), "w", encoding="utf-8") as f:
            json.dump(registro, f, ensure_ascii=False, indent=2)
    except OSError:
        pass
    texto = ["ESCRITO EN BOHAO: albaran de proveedor n.º %s" % documento,
             "%d lineas | %d productos nuevos | %d con cambio de precio" % (len(lineas), len(registro["productos_nuevos"]), len(registro["precios_antes"]))]
    if stock_bloqueado:
        texto.append("Aviso: Bohao tiene el stock bloqueado; no se ha tocado el stock.")
    texto += registro.get("avisos", [])
    return {"estado": "hecho", "documento": documento, "registro": {k: registro[k] for k in ("productos_nuevos", "precios_antes", "stock")}, "texto": "\n".join(texto)}


def crear_producto(con_lectura, con_escritura, job, job_id):
    """Alta inmediata de UN producto nuevo (al comprobar la linea). No toca stock ni el albaran: eso va al final.
    Si el producto ya existe (p. ej. lo dio de alta otro sistema), no hace nada."""
    code = ((job.get("ean") or job.get("ref") or "").strip())
    if not code:
        raise EscrituraError("La linea no tiene codigo.")
    if len(code) > 20:
        raise EscrituraError("El codigo %s es demasiado largo para Bohao (maximo 20)." % code)
    nombre = (job.get("description") or code).strip()[:255]
    coste = coste_neto({"price": job.get("unit")}, bool(job.get("prices_with_iva")), job.get("iva_rate"))
    pvp = dec(job.get("pvp"))
    origen = "indicado en la web"
    if pvp is None or pvp <= 0:
        pvp, origen = pvp_propuesto({"price": job.get("unit")}, {"margin_pct": job.get("margin_pct"), "prices_with_iva": job.get("prices_with_iva"),
                                                               "iva_rate": job.get("iva_rate")}, existente=False)
    proveedor = int(job["supplier_id"]) if job.get("supplier_id") not in (None, "") else 0
    cur = con_escritura.cursor()
    try:
        art, _ = buscar_articulo(cur, job.get("ean") or "", job.get("ref") or "")
        if not art and job.get("ref"):
            art, _ = buscar_articulo(cur, job.get("ref"))
        if art:
            con_escritura.rollback()
            return {"estado": "ya_existia", "texto": "El producto %s ya existe en Bohao (%s): no se crea." % (code, art["NombreES"] or art["NombreCN"])}
        cur.execute(
            "INSERT INTO articulo (ArticuloID, CodigoBarra, NombreES, PrecioDetalle, PrecioCoste, FechaPrecioCoste, ClaseID, EmpresaID, FacturaPorcentaje, Observacion) "
            "VALUES (%s,'',%s,%s,%s,%s,%s,%s,100.00,%s)",
            (code, nombre, pvp if pvp and pvp > 0 else 0, coste, date.today(), 1, proveedor, "Alta automatica desde Maquina Duihuo"))
        con_escritura.commit()
    except Exception:
        con_escritura.rollback()
        raise
    finally:
        cur.close()
    aviso = "" if pvp and pvp > 0 else " SIN PVP (queda a 0 en la caja)"
    try:
        os.makedirs(CARPETA_REGISTROS, exist_ok=True)
        with open(os.path.join(CARPETA_REGISTROS, "producto_%s.json" % job_id), "w", encoding="utf-8") as f:
            json.dump({"trabajo": job_id, "ArticuloID": code, "NombreES": nombre, "PrecioDetalle": str(pvp), "PrecioCoste": str(coste), "EmpresaID": proveedor}, f, ensure_ascii=False, indent=2)
    except OSError:
        pass
    return {"estado": "creado", "texto": "Producto creado en Bohao: %s (%s) PVP %s (%s)%s" % (code, nombre, pvp, origen, aviso)}


def actualizar_precio(con_escritura, job, job_id):
    """Cambio de precio de UN producto que ya existe en Bohao. Segun lo que traiga el trabajo:
       - unit: coste = el 单价 de lista (sin descuento ni IVA añadido) -> articulo.PrecioCoste / FechaPrecioCoste
       - pvp:  precio de venta con IVA -> articulo.PrecioDetalle
    Nunca toca el stock. Guarda los valores de antes en escrituras\\precio_<id>.json."""
    code = ((job.get("ean") or job.get("ref") or "").strip())
    if not code:
        raise EscrituraError("La linea no tiene codigo.")
    coste = None
    if job.get("unit") not in (None, ""):
        coste = coste_neto({"price": job.get("unit")}, bool(job.get("prices_with_iva")), job.get("iva_rate"))
        if not coste or coste <= 0:
            raise EscrituraError("Precio de compra no valido para %s." % code)
    pvp = dec(job.get("pvp")) if job.get("pvp") not in (None, "") else None
    if pvp is not None:
        pvp = redondea(pvp, 2)
        if pvp <= 0:
            raise EscrituraError("PVP no valido para %s." % code)
    if coste is None and pvp is None:
        raise EscrituraError("El trabajo no trae ningun precio.")
    cur = con_escritura.cursor()
    try:
        art, _ = buscar_articulo(cur, job.get("ean") or "", job.get("ref") or "")
        if not art and job.get("ref"):
            art, _ = buscar_articulo(cur, job.get("ref"))
        if not art:
            con_escritura.rollback()
            return {"estado": "no_existe", "texto": "El producto %s no existe en Bohao: se creara con estos precios al comprobarlo." % code}
        sets, valores, antes, ahora, partes = [], [], {}, {}, []
        if coste is not None and (art["PrecioCoste"] is None or Decimal(str(art["PrecioCoste"])) != coste):
            sets += ["PrecioCoste=%s", "FechaPrecioCoste=%s"]
            valores += [coste, date.today()]
            antes["PrecioCoste"], ahora["PrecioCoste"] = str(art["PrecioCoste"]), str(coste)
            partes.append("coste %s -> %s" % (art["PrecioCoste"], coste))
        if pvp is not None and (art["PrecioDetalle"] is None or Decimal(str(art["PrecioDetalle"])) != pvp):
            sets.append("PrecioDetalle=%s")
            valores.append(pvp)
            antes["PrecioDetalle"], ahora["PrecioDetalle"] = str(art["PrecioDetalle"]), str(pvp)
            partes.append("PVP %s -> %s" % (art["PrecioDetalle"], pvp))
        if not sets:
            con_escritura.rollback()
            return {"estado": "sin_cambio", "texto": "%s: los precios ya estan al dia." % code}
        cur.execute("UPDATE articulo SET " + ", ".join(sets) + " WHERE ArticuloID=%s", valores + [art["ArticuloID"]])
        con_escritura.commit()
    except Exception:
        con_escritura.rollback()
        raise
    finally:
        cur.close()
    try:
        os.makedirs(CARPETA_REGISTROS, exist_ok=True)
        with open(os.path.join(CARPETA_REGISTROS, "precio_%s.json" % job_id), "w", encoding="utf-8") as f:
            json.dump({"trabajo": job_id, "ArticuloID": art["ArticuloID"], "antes": antes, "ahora": ahora}, f, ensure_ascii=False, indent=2)
    except OSError:
        pass
    return {"estado": "actualizado", "texto": "%s: %s" % (art["ArticuloID"], "; ".join(partes))}


def cambiar_proveedor(con_escritura, doc_id, supplier_id, job_id):
    """Cambia el proveedor (EmpresaID) de un albaran que este agente ya escribio en Bohao (se busca por su marca)."""
    marca = MARCA % ("doc_%s" % doc_id)
    cur = con_escritura.cursor()
    try:
        cur.execute("SELECT EmpresaID FROM proveedor WHERE EmpresaID=%s", (int(supplier_id),))
        if not cur.fetchone():
            raise EscrituraError("El proveedor n.%s no existe en Bohao." % supplier_id)
        cur.execute("SELECT DocumentoNo, EmpresaID FROM albaranproveedor WHERE Observacion LIKE %s LIMIT 2", ("%" + marca + "%",))
        filas = cur.fetchall()
        if not filas:
            con_escritura.rollback()
            return {"estado": "sin_albaran", "texto": "Ese albaran aun no esta en Bohao: el proveedor se usara al enviarlo."}
        if len(filas) > 1:
            raise EscrituraError("Hay mas de un albaran con esa marca; no se cambia nada.")
        doc, antes = filas[0]["DocumentoNo"], filas[0]["EmpresaID"]
        if int(antes) == int(supplier_id):
            con_escritura.rollback()
            return {"estado": "igual", "texto": "El albaran %s ya tenia ese proveedor." % doc}
        cur.execute("UPDATE albaranproveedor SET EmpresaID=%s WHERE DocumentoNo=%s", (int(supplier_id), doc))
        con_escritura.commit()
    except Exception:
        con_escritura.rollback()
        raise
    finally:
        cur.close()
    try:
        os.makedirs(CARPETA_REGISTROS, exist_ok=True)
        with open(os.path.join(CARPETA_REGISTROS, "proveedor_%s.json" % job_id), "w", encoding="utf-8") as f:
            json.dump({"trabajo": job_id, "DocumentoNo": int(doc), "EmpresaID_antes": int(antes), "EmpresaID_ahora": int(supplier_id)}, f, indent=2)
    except OSError:
        pass
    return {"estado": "hecho", "texto": "Albaran %s: proveedor cambiado de %s a %s." % (doc, antes, supplier_id)}
