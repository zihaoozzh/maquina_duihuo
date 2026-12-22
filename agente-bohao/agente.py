#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Agente 对货 -> Bohao.  VERSION SIMULACION: solo LEE la base de datos de Bohao.

Dado un albaran (JSON) dice que haria en Bohao: productos nuevos, precios que cambiarian,
cantidades que entrarian y que avisos hay.  No escribe nada (la escritura se anadira cuando
Zihao la apruebe).  Compatible con Python 3.7+ (Windows 7: Python 3.8).

Uso:
  python agente.py simular --albaran albaran.json [--config D:\\duihuo_agente\\bohao_db.txt]
"""
import argparse
import json
import os
import sys
from decimal import Decimal, ROUND_HALF_UP

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "vendor"))
import pymysql  # noqa: E402

CONFIG_POR_DEFECTO = r"D:\duihuo_agente\bohao_db.txt"
D = Decimal


def leer_config(ruta):
    cfg = {"host": "127.0.0.1", "port": "3306", "database": "bohaosupermarket3", "user": "", "password": ""}
    with open(ruta, encoding="utf-8-sig") as f:
        for linea in f:
            if "=" in linea:
                k, v = linea.rstrip("\r\n").split("=", 1)
                cfg[k.strip()] = v
    return cfg


def conectar(cfg):
    con = pymysql.connect(host=cfg["host"], port=int(cfg["port"]), user=cfg["user"], password=cfg["password"],
                          database=cfg["database"], charset="utf8mb4", autocommit=True,
                          cursorclass=pymysql.cursors.DictCursor)
    with con.cursor() as c:
        c.execute("SET SESSION TRANSACTION READ ONLY")  # seguro extra: esta sesion no puede escribir
    return con


def dec(v, default=None):
    if v is None or v == "":
        return default
    try:
        return D(str(v))
    except Exception:
        return default


def redondea(x, n=4):
    return x.quantize(D(1).scaleb(-n), rounding=ROUND_HALF_UP)


def variantes_codigo(code):
    """Un mismo EAN puede estar guardado con o sin ceros delante."""
    c = (code or "").strip()
    if not c:
        return []
    v = {c, c.lstrip("0")}
    if c.isdigit():
        for n in (8, 12, 13, 14):
            if len(c) < n:
                v.add(c.zfill(n))
    return [x for x in v if x]


def buscar_articulo(cur, code, ref=""):
    """Devuelve (fila_articulo, como_se_encontro) o (None, '').
    En Bohao el ArticuloID suele SER el codigo de barras (o un X000... si no tiene), asi que se busca primero ahi."""
    vs = variantes_codigo(code)
    if vs:
        marcas = ",".join(["%s"] * len(vs))
        cur.execute(f"SELECT * FROM articulo WHERE ArticuloID IN ({marcas}) LIMIT 2", vs)
        filas = cur.fetchall()
        if filas:
            return filas[0], "codigo del producto" + (" (HAY MAS DE UNO)" if len(filas) > 1 else "")
        cur.execute(f"SELECT * FROM articulo WHERE CodigoBarra IN ({marcas}) LIMIT 2", vs)
        filas = cur.fetchall()
        if filas:
            return filas[0], "codigo de barras" + (" (HAY MAS DE UNO)" if len(filas) > 1 else "")
        cur.execute(f"SELECT a.* FROM articulocodigobarra b JOIN articulo a ON a.ArticuloID=b.ArticuloID WHERE b.CodigoBarra IN ({marcas}) LIMIT 1", vs)
        fila = cur.fetchone()
        if fila:
            return fila, "codigo extra"
    return None, ""


def stock_total(cur, articulo_id):
    cur.execute("SELECT COALESCE(SUM(stock),0) AS s FROM stock WHERE ArticuloID=%s", (articulo_id,))
    return cur.fetchone()["s"]


def buscar_proveedor(cur, nombre):
    n = (nombre or "").strip()
    if not n:
        return None
    cur.execute("SELECT EmpresaID, NombreES, NombreCN FROM proveedor WHERE NombreES=%s OR NombreCN=%s LIMIT 3", (n, n))
    filas = cur.fetchall()
    if not filas:
        cur.execute("SELECT EmpresaID, NombreES, NombreCN FROM proveedor WHERE NombreES LIKE %s OR NombreCN LIKE %s LIMIT 3", ("%" + n + "%", "%" + n + "%"))
        filas = cur.fetchall()
    return filas


IVA = D("0.21")


def coste_compra(l):
    """Precio de compra que se guarda en Bohao: el precio unitario del albaran TAL CUAL, el mismo que la app ensena al
    escanear. Nunca se le resta el descuento ni se le suma o quita IVA, lleve o no IVA el albaran."""
    return redondea(dec(l.get("price"), D(0)))


def coste_sin_iva(l, con_iva=False, iva=None):
    """Precio unitario sin IVA. Solo es la base del PVP con margen; a Bohao nunca se manda como precio de compra."""
    precio = dec(l.get("price"), D(0))
    tasa = IVA if iva is None else dec(iva, D(21)) / D(100)
    return redondea(precio / (D(1) + tasa) if con_iva else precio)


def pvp_propuesto(l, opciones, existente=False):
    """PVP (con IVA). El de la linea manda; si no, margen % sobre el coste sin IVA, solo para productos NUEVOS
    (o tambien existentes con margin_existing) para no pisar un PVP puesto a mano en Bohao."""
    explicito = dec(l.get("pvp"))
    if explicito is not None:
        return redondea(explicito, 2), "indicado en la web"
    m = dec(opciones.get("margin_pct"))
    if m and m > 0 and (not existente or opciones.get("margin_existing")):
        coste = coste_sin_iva(l, bool(opciones.get("prices_with_iva")), opciones.get("iva_rate"))
        return redondea(coste * (D(1) + m / D(100)) * (D(1) + (IVA if opciones.get("iva_rate") is None else dec(opciones.get("iva_rate")) / D(100))), 2), "coste + %s%% + IVA" % m
    return None, "sin PVP"


def proximo_documento(cur, fecha):
    """Numero que tendria el albaran de proveedor (AAAAMM + orden de 6 cifras), sin reservarlo."""
    from datetime import date as _d
    try:
        f = _d.fromisoformat(str(fecha)[:10])
    except ValueError:
        f = _d.today()
    mes = "%04d%02d" % (f.year, f.month)
    cur.execute("SELECT No FROM documentono WHERE DocumentoTipo='albaranproveedor' AND ID=PERIOD_DIFF(%s,'000000')", (mes,))
    r = cur.fetchone()
    if r and r["No"] > 0:
        orden = int(r["No"]) + 1
    else:
        cur.execute("SELECT MAX(DocumentoNo) AS m FROM albaranproveedor WHERE DATE_FORMAT(Fecha,'%%Y%%m')=%s", (mes,))
        m = cur.fetchone()["m"]
        orden = int(str(m)[6:]) + 1 if m and str(m)[:6] == mes else 1
    return {"numero": int(mes) * 1000000 + orden, "fecha": f.isoformat()}


def simular(con, albaran):
    opciones = albaran.get("options") or {}
    actualizar_precios = bool(opciones.get("update_prices"))
    informe = {"proveedor": None, "lineas": [], "avisos": [], "resumen": {}}
    with con.cursor() as cur:
        sid = opciones.get("supplier_id")
        if sid not in (None, ""):
            cur.execute("SELECT EmpresaID, NombreES, NombreCN, Bloqueado FROM proveedor WHERE EmpresaID=%s", (int(sid),))
            provs = cur.fetchall()
            if not provs:
                informe["avisos"].append("El proveedor elegido (n.º %s) ya no existe en Bohao." % sid)
            elif provs[0].get("Bloqueado"):
                informe["avisos"].append("El proveedor de Bohao n.º %s esta BLOQUEADO." % sid)
        else:
            provs = buscar_proveedor(cur, albaran.get("supplier"))
        informe["documento"] = proximo_documento(cur, albaran.get("date"))
        if not provs:
            informe["proveedor"] = {"estado": "NO ENCONTRADO", "nombre": albaran.get("supplier")}
            informe["avisos"].append("El proveedor no existe en Bohao: hay que elegir uno o crearlo antes de guardar el albaran.")
        elif len(provs) > 1:
            informe["proveedor"] = {"estado": "VARIOS", "candidatos": [p["NombreES"] for p in provs]}
            informe["avisos"].append("Varios proveedores se parecen: hay que elegir cual.")
        else:
            informe["proveedor"] = {"estado": "ok", "id": provs[0]["EmpresaID"], "nombre": provs[0]["NombreES"]}

        nuevos = existentes = cambios_precio = sin_codigo = 0
        vistos = {}
        for i, l in enumerate(albaran.get("lines", []), 1):
            code = (l.get("ean") or l.get("ref") or "").strip()
            qty = dec(l.get("qty"))
            item = {"n": i, "codigo": code, "nombre": l.get("description", ""), "cantidad": str(qty) if qty is not None else None}
            if not code or qty is None:
                item["accion"] = "SE OMITE (sin codigo o sin cantidad)"
                sin_codigo += 1
                informe["lineas"].append(item)
                continue
            if code in vistos:
                informe["avisos"].append("Linea %d repite el codigo %s de la linea %d: se sumarian las cantidades." % (i, code, vistos[code]))
            vistos.setdefault(code, i)
            art, como = buscar_articulo(cur, l.get("ean") or "", l.get("ref") or "")
            if not art and l.get("ref"):
                art, como = buscar_articulo(cur, l.get("ref"))
            coste = coste_compra(l)
            pvp, origen_pvp = pvp_propuesto(l, opciones, existente=bool(art))
            if art:
                existentes += 1
                item["accion"] = "ENTRADA de stock en producto existente (%s)" % como
                item["articulo"] = {"id": art["ArticuloID"], "nombre": art["NombreES"] or art["NombreCN"],
                                    "stock_actual": str(stock_total(cur, art["ArticuloID"])),
                                    "stock_despues": str(stock_total(cur, art["ArticuloID"]) + qty)}
                cambios = []
                if actualizar_precios:
                    if coste and coste != art["PrecioCoste"]:
                        cambios.append({"campo": "PrecioCoste (compra)", "antes": str(art["PrecioCoste"]), "despues": str(coste)})
                    if pvp is not None and pvp != art["PrecioDetalle"]:
                        cambios.append({"campo": "PrecioDetalle (PVP)", "antes": str(art["PrecioDetalle"]), "despues": str(pvp), "origen": origen_pvp})
                        if art["PrecioDetalle"] and pvp < art["PrecioDetalle"]:
                            informe["avisos"].append("Linea %d (%s): el PVP BAJARIA de %s a %s." % (i, code, art["PrecioDetalle"], pvp))
                        if art["PrecioDetalle"] and abs(pvp - art["PrecioDetalle"]) / art["PrecioDetalle"] > D("0.3"):
                            informe["avisos"].append("Linea %d (%s): el PVP cambiaria mas de un 30%%." % (i, code))
                    if cambios:
                        cambios_precio += 1
                item["cambios_precio"] = cambios if actualizar_precios else "no se tocan (opcion apagada)"
                if art["Bloqueado"]:
                    informe["avisos"].append("Linea %d (%s): el producto esta BLOQUEADO en Bohao." % (i, code))
            else:
                nuevos += 1
                item["accion"] = "PRODUCTO NUEVO + entrada de stock"
                item["nuevo"] = {"ArticuloID": l.get("ean") or l.get("ref") or "", "CodigoBarra": "", "NombreES": l.get("description", ""), "PrecioCoste": str(coste),
                                 "PrecioDetalle": str(pvp) if pvp is not None else None, "origen_pvp": origen_pvp,
                                 "ClaseID": opciones.get("default_class", "(por elegir)")}
                if pvp is None:
                    informe["avisos"].append("Linea %d (%s): producto nuevo SIN PVP; en Bohao quedaria con precio 0." % (i, code))
            informe["lineas"].append(item)
        informe["resumen"] = {"lineas": len(albaran.get("lines", [])), "productos_nuevos": nuevos, "productos_existentes": existentes,
                              "con_cambio_de_precio": cambios_precio, "omitidas": sin_codigo, "actualizar_precios": actualizar_precios}
    return informe


def texto(informe, albaran):
    o = ["SIMULACION (no se ha escrito nada en Bohao)",
         "Albaran: %s %s %s" % (albaran.get("supplier", ""), albaran.get("number", ""), albaran.get("date", "")),
         "Proveedor en Bohao: %s" % json.dumps(informe["proveedor"], ensure_ascii=False),
         "N.o de albaran de proveedor que se crearia: %s" % informe.get("documento", {}).get("numero"), ""]
    r = informe["resumen"]
    o.append("Resumen: %d lineas | %d productos NUEVOS | %d existentes | %d con cambio de precio | %d omitidas | actualizar precios: %s" % (
        r["lineas"], r["productos_nuevos"], r["productos_existentes"], r["con_cambio_de_precio"], r["omitidas"], "SI" if r["actualizar_precios"] else "NO"))
    o.append("")
    for l in informe["lineas"]:
        o.append("%3d  %-15s %-8s %s" % (l["n"], l["codigo"], l["cantidad"], l["accion"]))
        if "articulo" in l:
            a = l["articulo"]
            o.append("       producto: %s (ID %s)  stock %s -> %s" % (a["nombre"], a["id"], a["stock_actual"], a["stock_despues"]))
            if isinstance(l["cambios_precio"], list):
                for c in l["cambios_precio"]:
                    o.append("       %s: %s -> %s" % (c["campo"], c["antes"], c["despues"]))
            else:
                o.append("       precios: %s" % l["cambios_precio"])
        if "nuevo" in l:
            n = l["nuevo"]
            o.append("       nuevo: %s | coste %s | PVP %s (%s)" % (n["NombreES"], n["PrecioCoste"], n["PrecioDetalle"], n["origen_pvp"]))
    if informe["avisos"]:
        o += ["", "AVISOS:"] + ["  - " + a for a in informe["avisos"]]
    return "\n".join(o)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd")
    s = sub.add_parser("simular", help="Dice que haria con un albaran (solo lee)")
    s.add_argument("--albaran", required=True)
    s.add_argument("--config", default=CONFIG_POR_DEFECTO)
    s.add_argument("--salida", help="Archivo de texto donde guardar el informe")
    a = ap.parse_args()
    if a.cmd != "simular":
        ap.print_help()
        return 2
    with open(a.albaran, encoding="utf-8-sig") as f:
        albaran = json.load(f)
    con = conectar(leer_config(a.config))
    try:
        informe = simular(con, albaran)
    finally:
        con.close()
    t = texto(informe, albaran)
    print(t)
    if a.salida:
        with open(a.salida, "w", encoding="utf-8") as f:
            f.write(t + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
