# Agente 对货 ⇄ Bohao

Programa pequeño (Python 3.7+, Windows 7 incluido) que se deja corriendo en el ordenador de la caja. Hace dos cosas:

1. **Catálogo → web (`catalogo.py`)**: sube a Supabase todos los productos de Bohao (código, nombre, PVP, coste, stock)
   y cada 10 minutos solo lo que ha cambiado. La web lo recibe por la tabla `catalog` de siempre (`src/lib/sync.ts`).
2. **Albaranes → Bohao (`servicio.py`, `agente.py`)**: recoge los albaranes que la web marca con «Actualizar también en
   Bohao» (tabla `bohao_queue`, migración `20261210000000_bohao_cola.sql`) y responde con la **simulación**: productos
   nuevos, entradas de stock, cambios de coste/PVP y avisos. **La escritura real en Bohao no está activada.**

Bohao se lee siempre con el usuario `duihuo_agent` y una sesión `READ ONLY`.

## Reglas de precios
- Coste = precio unitario del albarán tal cual (sin restar el descuento de la línea), sin IVA (si el albarán lleva IVA se divide entre 1,21).
- PVP (con IVA): el de la línea si lo escribes en la web; si no, solo para productos **nuevos**: coste × (1 + margen %) × 1,21.
- Un producto que ya existe solo cambia de PVP si la línea trae PVP propio y la opción «actualizar precios» está marcada.

## PVP escrito en la web
Al comprobar la mercancía se puede apuntar un precio de venta por línea: columna `lines.precio_venta` (migración `20261212000000_precio_venta.sql`, con IVA, vacío = sin precio). El agente todavía no la lee; sigue usando `options.pvp` de la cola.

## Archivos de claves (solo en la caja, nunca en el repositorio)
- `D:\duihuo_agente\bohao_db.txt`: host, port, database, user, password de `duihuo_agent`.
- `D:\duihuo_agente\supabase.txt`: ver `supabase.txt.ejemplo` (cuenta de la tienda).

## Uso
```
python agente.py simular --albaran ejemplo_albaran.json --config D:\duihuo_agente\bohao_db.txt   # un albarán de prueba
python catalogo.py simular                                                                        # cuenta productos, no envía nada
python catalogo.py subir --supabase D:\duihuo_agente\supabase.txt [--completo]
python servicio.py                                                                                # el agente completo
```
`instalar_agente.bat` (como administrador) lo deja arrancando solo; `desinstalar_agente.bat` lo quita.
`vendor/pymysql` es PyMySQL (MIT).
