# Agente 对货 → Bohao (versión simulación)

Solo **lee** la base de datos de Bohao (usuario `duihuo_agent`, sesión READ ONLY) y dice qué haría con un
albarán: productos nuevos, entradas de stock, cambios de coste/PVP y avisos. **No escribe nada.**

```
python agente.py simular --albaran ejemplo_albaran.json --config D:\duihuo_agente\bohao_db.txt --salida informe.txt
```

- Python 3.7+ (Windows 7: 3.8). `vendor/pymysql` es PyMySQL (MIT), sin instalar nada.
- El PVP de un producto existente solo cambia si la línea trae `pvp`; el margen solo se aplica a productos nuevos
  (salvo `margin_existing`).
- Falta (necesita ver cómo guarda Bohao un albarán real): modo escritura.
