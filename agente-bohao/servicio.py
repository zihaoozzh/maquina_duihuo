#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Servicio del agente (se deja corriendo en el ordenador de la caja):
  - cada pocos segundos recoge los albaranes que la web ha marcado «Actualizar también en Bohao» y responde
    con la SIMULACION (que haria en Bohao). Estado: pendiente -> simulado.
  - cada minuto sube a la web los cambios de precios/stock del catalogo de Bohao.
Bohao se lee siempre en solo lectura. La escritura en Bohao NO esta activada en esta version.

  python servicio.py [--una-vez] [--config bohao_db.txt] [--supabase supabase.txt]
"""
import argparse
import json
import os
import sys
import time
import traceback
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from agente import CONFIG_POR_DEFECTO, conectar, leer_config, simular, texto  # noqa: E402
from escritura import FLAG_POR_DEFECTO, EscrituraError, conectar_escritura, escribir, escritura_activada, crear_producto, cambiar_proveedor, actualizar_precio  # noqa: E402
from catalogo import ESTADO_POR_DEFECTO, Supabase, leer_clave_valor, subir, subir_proveedores  # noqa: E402

SUPABASE_POR_DEFECTO = r"D:\duihuo_agente\supabase.txt"
LOG_POR_DEFECTO = r"D:\duihuo_agente\servicio_log.txt"
MAX_LOG = 1024 * 1024
VERSION = "2026-12-22 precio exacto"  # sale en el log al arrancar: sirve para saber si la caja tiene los archivos nuevos


def log_a(ruta):
    def log(msg):
        linea = "%s  %s" % (datetime.now().strftime("%Y-%m-%d %H:%M:%S"), msg)
        try:
            if os.path.exists(ruta) and os.path.getsize(ruta) > MAX_LOG:
                os.replace(ruta, ruta + ".1")
            os.makedirs(os.path.dirname(os.path.abspath(ruta)), exist_ok=True)
            with open(ruta, "a", encoding="utf-8") as f:
                f.write(linea + "\n")
        except OSError:
            pass
        try:
            print(linea, flush=True)
        except Exception:  # noqa: BLE001  (sin consola, p. ej. tarea programada)
            pass
    return log


class AunNoComprobado(Exception):
    """Las lineas comprobadas todavia no han llegado a la base de datos compartida: se vuelve a mirar en el proximo ciclo."""


def juntar_repetidas(lineas):
    """Lineas con el mismo codigo (EAN o referencia) -> una sola: cantidades sumadas y precio medio ponderado por cantidad
    (si todas llevan el mismo precio, queda ese). Asi el albaran entra en Bohao sin pedir nada a nadie."""
    grupos, orden = {}, []
    for l in lineas:
        k = (l.get("ean") or l.get("ref") or "").strip()
        if not k:
            orden.append([l])
            continue
        if k not in grupos:
            grupos[k] = []
            orden.append(grupos[k])
        grupos[k].append(l)
    salida = []
    for g in orden:
        base = dict(g[0])
        if len(g) > 1:
            qty = sum(float(x.get("qty") or 0) for x in g)
            con_precio = [x for x in g if x.get("price") is not None and float(x.get("qty") or 0) > 0]
            if con_precio and qty > 0:
                base["price"] = round(sum(float(x["price"]) * float(x.get("qty") or 0) for x in con_precio) / sum(float(x.get("qty") or 0) for x in con_precio), 4)
            base["qty"] = round(qty, 3)
            if base.get("received") is not None:
                base["received"] = round(sum(float(x.get("received") or 0) for x in g), 3)
            for x in g[1:]:
                if base.get("pvp") in (None, "") and x.get("pvp") not in (None, ""):
                    base["pvp"] = x["pvp"]
            base["description"] = base.get("description") or g[1].get("description")
            base["repetidas"] = len(g)
        salida.append(base)
    return salida


def albaran_desde_web(sb, job):
    docs = sb.select("docs", "id=eq.%s&select=supplier,number,date" % job["doc_id"])
    if not docs:
        raise RuntimeError("El albaran ya no existe en la web")
    campos = "id,ean,ref,description,qty,price,discount,received,checked_at"
    try:  # precio_venta existe solo si la base de datos tiene la migracion del PVP por linea
        lineas = sb.select("lines", "doc_id=eq.%s&deleted=eq.false&order=pos&select=%s,precio_venta" % (job["doc_id"], campos))
    except RuntimeError:
        lineas = sb.select("lines", "doc_id=eq.%s&deleted=eq.false&order=pos&select=%s" % (job["doc_id"], campos))
    o = job.get("options") or {}
    if o.get("auto"):  # envio automatico: cuenta lo que de verdad llego (comprobado), no lo que ponia el albaran
        if any(not l.get("checked_at") for l in lineas):
            raise AunNoComprobado()
        for l in lineas:
            l["qty"] = l.get("received") or 0
        lineas = [l for l in lineas if (l["qty"] or 0) > 0]
        if not lineas:
            raise EscrituraError("No llego ninguna unidad: no hay nada que meter en Bohao.")
    pvp = o.get("pvp") or {}
    unit = o.get("unit") or {}
    for l in lineas:  # precio unitario segun los ajustes del albaran (descuento aplicado o no)
        if l["id"] in unit:
            l["price"] = unit[l["id"]]
        l["pvp"] = pvp.get(l["id"], l.get("precio_venta"))
    lineas = juntar_repetidas(lineas)
    return {
        "supplier": docs[0]["supplier"], "number": docs[0]["number"], "date": docs[0]["date"],
        "options": {"supplier_id": o.get("supplier_id"), "update_prices": bool(o.get("update_prices")), "margin_pct": o.get("margin_pct"), "prices_with_iva": bool(o.get("prices_with_iva")), "iva_rate": o.get("iva_rate", 21)},
        "lines": lineas,
    }


def procesar_cola(sb, con, log, cfg_bohao=None, flag=FLAG_POR_DEFECTO):
    for job in sb.select("bohao_queue", "status=in.(pendiente,aprobado)&order=created_at&select=id,doc_id,status,options,result"):
        filtro = "id=eq.%s" % job["id"]
        try:
            if (job.get("options") or {}).get("kind") == "cambiar_proveedor":
                if not escritura_activada(flag):
                    sb.patch("bohao_queue", filtro, {"status": "cancelado", "result": {"text": "Escritura en Bohao no activada."}})
                    continue
                cw = conectar_escritura(cfg_bohao)
                try:
                    r = cambiar_proveedor(cw, job["doc_id"], job["options"]["supplier_id"], job["id"])
                finally:
                    cw.close()
                sb.patch("bohao_queue", filtro, {"status": "hecho", "result": {"text": r["texto"]}})
                log("Cambio de proveedor %s: %s" % (job["id"], r["texto"]))
                continue
            if (job.get("options") or {}).get("kind") == "precio":
                if not escritura_activada(flag):
                    sb.patch("bohao_queue", filtro, {"status": "cancelado", "result": {"text": "No se ha cambiado el precio: la escritura en Bohao no esta activada en el PC de la caja."}})
                    continue
                cw = conectar_escritura(cfg_bohao)
                try:
                    r = actualizar_precio(cw, job["options"], job["id"])
                finally:
                    cw.close()
                sb.patch("bohao_queue", filtro, {"status": "hecho", "result": {"text": r["texto"]}})
                log("Precio %s: %s" % (job["id"], r["texto"]))
                continue
            if (job.get("options") or {}).get("kind") == "producto":
                if not escritura_activada(flag):
                    sb.patch("bohao_queue", filtro, {"status": "cancelado", "result": {"text": "No se ha creado: la escritura en Bohao no esta activada en el PC de la caja."}})
                    continue
                cw = conectar_escritura(cfg_bohao)
                try:
                    r = crear_producto(con, cw, job["options"], job["id"])
                finally:
                    cw.close()
                sb.patch("bohao_queue", filtro, {"status": "hecho", "result": {"text": r["texto"]}})
                log("Producto %s: %s" % (job["id"], r["texto"]))
                continue
            if job["status"] == "aprobado":
                if not escritura_activada(flag):
                    sb.patch("bohao_queue", filtro, {"status": "error", "result": {"error": "La escritura en Bohao no esta activada en el PC de la caja. Hace falta el ok de la tienda; mientras tanto solo se simula."}})
                    log("Trabajo %s aprobado, pero la escritura NO esta activada (falta %s)" % (job["id"], flag))
                    continue
                albaran = albaran_desde_web(sb, job)
                cw = conectar_escritura(cfg_bohao)
                try:
                    r = escribir(con, cw, albaran, job["id"], (job.get("result") or {}).get("resumen"))
                finally:
                    cw.close()
                sb.patch("bohao_queue", filtro, {"status": "hecho", "result": {"text": r["texto"], "documento": r["documento"], "registro": r.get("registro")}})
                log("Trabajo %s ESCRITO en Bohao: albaran %s (%s)" % (job["id"], r["documento"], r["estado"]))
                continue
            if (job.get("options") or {}).get("auto"):
                if not escritura_activada(flag):
                    sb.patch("bohao_queue", filtro, {"status": "error", "result": {"error": "La escritura en Bohao no esta activada en el PC de la caja."}})
                    continue
                if (job.get("options") or {}).get("supplier_id") in (None, ""):
                    sb.patch("bohao_queue", filtro, {"status": "error", "result": {"error": "No se encontro el proveedor en Bohao: elige cual es y se envia solo."}})
                    continue
                try:
                    albaran = albaran_desde_web(sb, job)
                except AunNoComprobado:
                    continue
                informe = simular(con, albaran)
                graves = [a for a in informe["avisos"] if "proveedor" in a.lower()]
                if graves:
                    raise EscrituraError(" ".join(graves)[:500])
                cw = conectar_escritura(cfg_bohao)
                try:
                    r = escribir(con, cw, albaran, "doc_%s" % job["doc_id"], informe["resumen"])
                finally:
                    cw.close()
                sb.patch("bohao_queue", filtro, {"status": "hecho", "result": {"text": r["texto"], "documento": r["documento"], "registro": r.get("registro"), "avisos": informe["avisos"]}})
                log("Albaran %s ESCRITO automaticamente en Bohao: %s (%s)" % (job["doc_id"], r["documento"], r["estado"]))
                continue
            albaran = albaran_desde_web(sb, job)
            informe = simular(con, albaran)
            sb.patch("bohao_queue", filtro, {"status": "simulado", "result": {"text": texto(informe, albaran), "resumen": informe["resumen"], "avisos": informe["avisos"]}})
            log("Trabajo %s simulado: %s" % (job["id"], json.dumps(informe["resumen"])))
        except EscrituraError as e:
            log("Trabajo %s NO escrito: %s" % (job["id"], e))
            try:
                sb.patch("bohao_queue", filtro, {"status": "error", "result": {"error": str(e)[:500]}})
            except Exception:  # noqa: BLE001
                pass
        except Exception as e:  # noqa: BLE001
            log("Trabajo %s fallo: %s" % (job["id"], e))
            try:
                sb.patch("bohao_queue", filtro, {"status": "error", "result": {"error": str(e)[:500]}})
            except Exception:  # noqa: BLE001
                pass


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=CONFIG_POR_DEFECTO)
    ap.add_argument("--supabase", default=SUPABASE_POR_DEFECTO)
    ap.add_argument("--estado", default=ESTADO_POR_DEFECTO)
    ap.add_argument("--log", default=LOG_POR_DEFECTO)
    ap.add_argument("--flag", default=FLAG_POR_DEFECTO, help="archivo cuya existencia activa la escritura real")
    ap.add_argument("--una-vez", action="store_true")
    ap.add_argument("--cada", type=int, default=30, help="segundos entre comprobaciones de la cola")
    ap.add_argument("--catalogo-cada", type=int, default=60, help="segundos entre subidas del catalogo (0 = nunca); solo se suben los cambios")
    a = ap.parse_args()
    log = log_a(a.log)
    log("Agente iniciado, version %s (%s)" % (VERSION, "ESCRITURA ACTIVADA" if escritura_activada(a.flag) else "solo lectura en Bohao"))
    sb = Supabase(leer_clave_valor(a.supabase))
    ultimo_login = ultimo_catalogo = ultimo_prov = 0.0
    while True:
        try:
            if time.time() - ultimo_login > 45 * 60:
                sb.login()
                ultimo_login = time.time()
            cfg = leer_config(a.config)
            con = conectar(cfg)
            try:
                procesar_cola(sb, con, log, cfg, a.flag)
                if a.catalogo_cada and time.time() - ultimo_catalogo >= a.catalogo_cada:
                    r = subir(con, sb, a.estado, False, log)
                    if r["cambiados"] or r["borrados"]:
                        log("Catalogo: %s" % json.dumps(r))
                    if time.time() - ultimo_prov >= 600:
                        try:
                            subir_proveedores(con, sb, log)
                        except Exception as e:  # noqa: BLE001  los proveedores no deben parar el catalogo
                            log("Proveedores: %s" % e)
                        ultimo_prov = time.time()
                    ultimo_catalogo = time.time()
            finally:
                con.close()
        except Exception as e:  # noqa: BLE001
            log("ERROR: %s" % e)
            log(traceback.format_exc().splitlines()[-1])
            ultimo_login = 0.0
        if a.una_vez:
            return 0
        time.sleep(a.cada)


def _arranque():
    try:
        return main()
    except BaseException:  # noqa: BLE001  cualquier fallo de arranque queda escrito
        err = traceback.format_exc()
        for ruta in (LOG_POR_DEFECTO, os.path.join(os.environ.get("TEMP", "."), "duihuo_agente_error.txt")):
            try:
                os.makedirs(os.path.dirname(os.path.abspath(ruta)), exist_ok=True)
                with open(ruta, "a", encoding="utf-8") as f:
                    f.write("%s  FALLO AL ARRANCAR\n%s\n" % (datetime.now().strftime("%Y-%m-%d %H:%M:%S"), err))
            except Exception:  # noqa: BLE001
                pass
        return 1


if __name__ == "__main__":
    sys.exit(_arranque())
