#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Pruebas de los precios que el agente escribe en Bohao. No necesitan base de datos:  python -m unittest test_precios"""
import tempfile
import unittest
from decimal import Decimal as D

from agente import coste_compra, pvp_propuesto, simular  # primero: es quien anade la carpeta vendor (pymysql)
import escritura  # noqa: E402
from escritura import actualizar_precio, crear_producto, escribir

ARTICULO = {"ArticuloID": "841", "NombreES": "MANTEL", "NombreCN": "", "PrecioCoste": D("1.3967"), "PrecioDetalle": D("3.5000"),
            "FechaPrecioCoste": None, "Oferta": 0, "Bloqueado": 0}


class Bohao:
    """Conexion de mentira: contesta lo justo y apunta lo que se intenta escribir."""

    def __init__(self, articulo=None):
        self.articulo, self.escrito, self.filas = articulo, [], []

    def cursor(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, sql, args=()):
        self.filas = []
        if not sql.startswith("SELECT"):
            self.escrito.append((sql, list(args)))
        elif "FROM articulo " in sql:
            self.filas = [self.articulo] if self.articulo else []
        elif "FROM proveedor" in sql:
            self.filas = [{"EmpresaID": 135, "NombreES": "TOP", "NombreCN": "", "Bloqueado": 0}]
        elif "AS s FROM stock" in sql:
            self.filas = [{"s": D(0)}]
        elif "FROM stock" in sql:
            self.filas = [{"stock": D(0)}]
        elif "FROM documentono" in sql:
            self.filas = [{"No": 5}]

    def fetchone(self):
        return self.filas[0] if self.filas else None

    def fetchall(self):
        return self.filas

    def commit(self):
        pass

    rollback = close = commit

    def valores(self, trozo):
        return [a for s, a in self.escrito if trozo in s]


class Precios(unittest.TestCase):
    def setUp(self):
        carpeta = tempfile.TemporaryDirectory()
        self.addCleanup(carpeta.cleanup)
        self.addCleanup(setattr, escritura, "CARPETA_REGISTROS", escritura.CARPETA_REGISTROS)
        escritura.CARPETA_REGISTROS = self.carpeta = carpeta.name

    def test_el_precio_va_tal_cual(self):
        self.assertEqual(coste_compra({"price": "0.50", "discount": 5}), D("0.5000"))
        self.assertEqual(coste_compra({"price": 1.043, "discount": 30}), D("1.0430"))

    def test_cambio_de_precio_con_iva_incluido(self):
        b = Bohao(ARTICULO)
        r = actualizar_precio(b, {"ean": "841", "unit": 1.69, "prices_with_iva": True, "iva_rate": 21}, "t")
        self.assertEqual(r["estado"], "actualizado")
        self.assertEqual(len(b.escrito), 1)
        sql, args = b.escrito[0]
        self.assertEqual(args[0], D("1.6900"))
        self.assertNotIn("PrecioDetalle", sql)
        self.assertNotIn("stock", sql)

    def test_producto_nuevo_con_iva_incluido(self):
        b = Bohao()
        crear_producto(b, b, {"ean": "842", "unit": 1.69, "prices_with_iva": True, "iva_rate": 21, "pvp": 3.5}, "t")
        self.assertEqual(b.valores("INSERT INTO articulo ")[0][2:4], [D("3.5"), D("1.6900")])

    def test_albaran_final_con_iva_incluido(self):
        b = Bohao(ARTICULO)
        albaran = {"supplier": "TOP", "date": "2026-12-21", "lines": [{"ean": "841", "qty": 6, "price": 1.69, "discount": 5}],
                   "options": {"supplier_id": 135, "update_prices": True, "prices_with_iva": True, "iva_rate": 21}}
        self.assertEqual(simular(b, albaran)["lineas"][0]["cambios_precio"][0]["despues"], "1.6900")
        escribir(b, b, albaran, "t", None, self.carpeta)
        self.assertEqual(b.valores("UPDATE articulo")[0][0], D("1.6900"))
        self.assertEqual(b.valores("INSERT INTO albaranproveedorarticulo")[0][3], D("1.6900"))

    def test_el_pvp_con_margen_sigue_saliendo_del_precio_sin_iva(self):
        o = {"margin_pct": 100, "iva_rate": 21}
        self.assertEqual(pvp_propuesto({"price": 1.21}, dict(o, prices_with_iva=True))[0], D("2.42"))
        self.assertEqual(pvp_propuesto({"price": 1}, dict(o, prices_with_iva=False))[0], D("2.42"))


if __name__ == "__main__":
    unittest.main()
