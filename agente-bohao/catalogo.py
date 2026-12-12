#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Sincroniza el catalogo de Bohao (productos, PVP, coste, stock) con la web 对货 (tabla `catalog` de Supabase).
Bohao se lee SIEMPRE en solo lectura. Lo unico que escribe este programa es en Supabase (la web).

  python catalogo.py simular [--config bohao_db.txt]
        Lee Bohao y cuenta/ensena productos. No usa internet ni escribe nada.
  python catalogo.py subir --supabase D:\\duihuo_agente\\supabase.txt [--config ...] [--completo]
        Sube a la web solo lo que ha cambiado desde la ultima vez (la primera vez, todo).
        Con --completo vuelve a subirlo todo como una importacion nueva.

supabase.txt (solo en el ordenador de la caja, NO va al repositorio):
  url=https://xxxx.supabase.co
  anon_key=sb_publishable_...
  email=cuenta-de-la-tienda@...
  password=...
"""
import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from agente import conectar, leer_config, CONFIG_POR_DEFECTO  # noqa: E402

ESTADO_POR_DEFECTO = r"D:\duihuo_agente\catalogo_estado.json"
LOTE = 500

SQL_CATALOGO = """
SELECT a.ArticuloID, a.CodigoBarra, a.NombreES, a.NombreCN, a.PrecioDetalle, a.PrecioCoste,
       COALESCE(s.total, 0) AS stock
FROM articulo a
LEFT JOIN (SELECT ArticuloID, SUM(stock) AS total FROM stock GROUP BY ArticuloID) s ON s.ArticuloID = a.ArticuloID
WHERE a.Privado = 0
ORDER BY a.ArticuloID
"""


def clean_barcode(raw):
    s = str(raw or "").strip()
    return re.sub(r"[\s-]", "", s)


def barcode_key(raw):
    """Igual que barcodeKey() de src/lib/ean.ts: sin ceros a la izquierda en codigos numericos de 8+ cifras."""
    c = clean_barcode(raw)
    if c.isdigit():
        return re.sub(r"^0+(?=\d{8})", "", c)
    return c.upper()


def num(v):
    return None if v is None else float(v)


def fila_catalogo(r):
    """Misma forma que CatalogProduct de la web: key, ean, name, pvp, cost, stock, ref."""
    ean = clean_barcode(r["CodigoBarra"]) or clean_barcode(r["ArticuloID"])
    return {
        "key": barcode_key(ean),
        "ean": ean,
        "name": (r["NombreES"] or r["NombreCN"] or "").strip(),
        "pvp": num(r["PrecioDetalle"]),
        "cost": num(r["PrecioCoste"]),
        "stock": num(r["stock"]),
        "ref": r["ArticuloID"],
    }


def leer_catalogo(con):
    con_filas = {}
    with con.cursor() as cur:
        cur.execute(SQL_CATALOGO)
        for r in cur.fetchall():
            f = fila_catalogo(r)
            if not f["key"]:
                continue
            # Dos productos de Bohao con el mismo codigo: gana el que tenga PVP; el otro se ignora y se avisa
            prev = con_filas.get(f["key"])
            if prev and (prev["pvp"] or 0) >= (f["pvp"] or 0):
                f["_duplicado"] = True
                continue
            con_filas[f["key"]] = f
    return con_filas


def huella(f):
    return hashlib.sha1(json.dumps([f["ean"], f["name"], f["pvp"], f["cost"], f["stock"], f["ref"]], sort_keys=True).encode()).hexdigest()


# ---------------------------------------------------------------------------
class Supabase:
    def __init__(self, cfg):
        self.url = cfg["url"].rstrip("/")
        self.anon = cfg["anon_key"]
        self.token = None
        self.cfg = cfg

    def _req(self, metodo, ruta, cuerpo=None, extra=None, auth=True):
        h = {"apikey": self.anon, "Content-Type": "application/json"}
        if auth and self.token:
            h["Authorization"] = "Bearer " + self.token
        if extra:
            h.update(extra)
        data = json.dumps(cuerpo).encode("utf-8") if cuerpo is not None else None
        req = urllib.request.Request(self.url + ruta, data=data, headers=h, method=metodo)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                txt = r.read().decode("utf-8")
                return json.loads(txt) if txt else None
        except urllib.error.HTTPError as e:
            raise RuntimeError("Supabase %s %s -> %s %s" % (metodo, ruta.split("?")[0], e.code, e.read().decode("utf-8", "replace")[:300]))

    def login(self):
        r = self._req("POST", "/auth/v1/token?grant_type=password", {"email": self.cfg["email"], "password": self.cfg["password"]}, auth=False)
        self.token = r["access_token"]
        self.registrar_dispositivo()

    def registrar_dispositivo(self):
        # Límite de dispositivos por cuenta: el agente se registra como «agente» (no cuenta para el
        # límite; uno por cuenta). Sin esto, con la migración de dispositivos aplicada no vería nada.
        # Si la base de datos aún no tiene esa función, se sigue igual.
        try:
            import socket
            equipo = socket.gethostname() or "PC"
            self._req("POST", "/rest/v1/rpc/dispositivo_registrar",
                      {"p_dispositivo": "agente-bohao-" + equipo, "p_nombre": "Agente Bohao (" + equipo + ")", "p_tipo": "agente",
                       "p_clave": self.cfg.get("clave_agente", "")})
        except RuntimeError as e:
            # Solo se ignora que la función no exista (migración sin aplicar). Una clave mala sí es error.
            if "PGRST202" not in str(e):
                raise

    def upsert(self, tabla, filas, conflicto):
        self._req("POST", "/rest/v1/%s?on_conflict=%s" % (tabla, urllib.parse.quote(conflicto)), filas,
                  {"Prefer": "resolution=merge-duplicates,return=minimal"})

    def borrar_claves(self, claves):
        for i in range(0, len(claves), 100):
            lista = ",".join('"%s"' % k.replace('"', '""') for k in claves[i:i + 100])
            self._req("DELETE", "/rest/v1/catalog?key=in.(" + urllib.parse.quote(lista, safe='",()') + ")", None, {"Prefer": "return=minimal"})

    def borrar_otras_importaciones(self, import_id):
        self._req("DELETE", "/rest/v1/catalog?import_id=neq." + urllib.parse.quote(import_id), None, {"Prefer": "return=minimal"})

    def meta_catalogo(self, valor):
        self.upsert("meta", [{"key": "catalog", "value": valor}], "shop_id,key")

    def select(self, tabla, consulta):
        return self._req("GET", "/rest/v1/%s?%s" % (tabla, consulta)) or []

    def patch(self, tabla, filtro, cuerpo):
        self._req("PATCH", "/rest/v1/%s?%s" % (tabla, filtro), cuerpo, {"Prefer": "return=minimal"})

    def leer_meta_catalogo(self):
        r = self._req("GET", "/rest/v1/meta?key=eq.catalog&select=value")
        return r[0]["value"] if r else None


def leer_clave_valor(ruta):
    c = {}
    with open(ruta, encoding="utf-8-sig") as f:
        for linea in f:
            if "=" in linea:
                k, v = linea.rstrip("\r\n").split("=", 1)
                c[k.strip()] = v
    return c


def cargar_estado(ruta):
    try:
        with open(ruta, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def guardar_estado(ruta, estado):
    os.makedirs(os.path.dirname(os.path.abspath(ruta)), exist_ok=True)
    tmp = ruta + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(estado, f)
    os.replace(tmp, ruta)


def leer_proveedores(con):
    """Proveedores de Bohao (solo numero, nombres y CIF: nada de cuentas bancarias ni telefonos)."""
    with con.cursor() as cur:
        cur.execute("SELECT EmpresaID, NombreES, NombreCN, CIF, Bloqueado FROM proveedor ORDER BY EmpresaID")
        return [{"id": int(r["EmpresaID"]), "name": r["NombreES"] or "", "nameCn": r["NombreCN"] or "", "cif": r["CIF"] or "",
                 "blocked": bool(r["Bloqueado"])} for r in cur.fetchall()]


def subir_proveedores(con, sb, log=print):
    """Sube la lista de proveedores de Bohao a la web (meta «bohao_proveedores») para enlazarlos con «Mis proveedores»."""
    lista = leer_proveedores(con)
    sb.upsert("meta", [{"key": "bohao_proveedores", "value": {"list": lista, "updatedAt": datetime.now(timezone.utc).isoformat()}}], "shop_id,key")
    log("Proveedores de Bohao subidos: %d" % len(lista))
    return len(lista)


def subir(con, sb, ruta_estado, completo=False, log=print):
    cat = leer_catalogo(con)
    estado = None if completo else cargar_estado(ruta_estado)
    sb.login()
    remoto = sb.leer_meta_catalogo()
    # Si la web tiene otra importacion distinta (alguien subio un Excel), no se pisa sin avisar
    if estado and remoto and remoto.get("importId") != estado["importId"]:
        log("AVISO: la web tiene otra importacion (%s) distinta de la del agente; se hace una completa nueva." % remoto.get("fileName"))
        estado = None
    ahora = datetime.now(timezone.utc).isoformat()
    if estado is None:
        import_id = str(uuid.uuid4())
        cambiadas = list(cat.values())
        borradas = []
        huellas = {}
        log("Subida COMPLETA: %d productos" % len(cambiadas))
    else:
        import_id = estado["importId"]
        huellas = estado["huellas"]
        cambiadas = [f for k, f in cat.items() if huellas.get(k) != huella(f)]
        borradas = [k for k in huellas if k not in cat]
        log("Subida INCREMENTAL: %d cambiados, %d borrados, %d sin cambios" % (len(cambiadas), len(borradas), len(cat) - len(cambiadas)))
    for i in range(0, len(cambiadas), LOTE):
        sb.upsert("catalog", [dict(f, import_id=import_id) for f in cambiadas[i:i + LOTE]], "shop_id,key")
    if borradas:
        sb.borrar_claves(borradas)
    if estado is None:
        sb.borrar_otras_importaciones(import_id)
    nuevas = {k: huella(f) for k, f in cat.items()}
    sb.meta_catalogo({"fileName": "Bohao (automatico)", "importedAt": int(time.time() * 1000), "count": len(cat), "importId": import_id,
                      "updatedAt": ahora})
    guardar_estado(ruta_estado, {"importId": import_id, "huellas": nuevas, "ultima": ahora})
    return {"importId": import_id, "total": len(cat), "cambiados": len(cambiadas), "borrados": len(borradas)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd")
    s = sub.add_parser("simular")
    s.add_argument("--config", default=CONFIG_POR_DEFECTO)
    u = sub.add_parser("subir")
    u.add_argument("--config", default=CONFIG_POR_DEFECTO)
    u.add_argument("--supabase", required=True)
    u.add_argument("--estado", default=ESTADO_POR_DEFECTO)
    u.add_argument("--completo", action="store_true")
    a = ap.parse_args()
    if a.cmd not in ("simular", "subir"):
        ap.print_help()
        return 2
    con = conectar(leer_config(a.config))
    try:
        if a.cmd == "simular":
            cat = leer_catalogo(con)
            sin_pvp = sum(1 for f in cat.values() if not f["pvp"])
            sin_coste = sum(1 for f in cat.values() if not f["cost"])
            print("SIMULACION catalogo (no se envia nada): %d productos | sin PVP: %d | sin coste: %d" % (len(cat), sin_pvp, sin_coste))
            for f in list(cat.values())[:8]:
                print("  %-16s %-40s PVP %s  coste %s  stock %s" % (f["ean"], f["name"][:40], f["pvp"], f["cost"], f["stock"]))
            kb = len(json.dumps(list(cat.values()))) // 1024
            print("Tamano aproximado de la subida completa: %d KB" % kb)
        else:
            r = subir(con, Supabase(leer_clave_valor(a.supabase)), a.estado, a.completo)
            print("Hecho:", r)
    finally:
        con.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
