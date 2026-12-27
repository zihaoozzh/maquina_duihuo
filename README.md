# 对货 · Albaranes

Webapp (PWA) para la tienda: se sube un albarán o factura, la app saca **códigos de barras,
cantidades y precios**, y luego se escanea el producto con el móvil para ver sus datos.

## Qué hace

- **Subir albarán**: PDF con texto o Excel/CSV, leídos al instante y sin conexión con reglas que
  detectan las columnas, comprueban que cantidad × precio = importe y descartan filas de IBAN o
  cuenta bancaria. Fotos y PDF escaneados se leen con OCR (tesseract.js, en el propio móvil; la primera
  vez descarga el idioma, así que necesita conexión): todas sus líneas salen marcadas para revisar.
- **Desde Weixin (Android)**: con la app instalada, en Weixin se abre el archivo → «⋯» → «用其他应用打开» → 对货,
  y el albarán se lee solo (Web Share Target: `share_target` en `vite.config.ts` + `public/share-target.js`).
  En iPhone Apple no lo permite a las web-apps: se guarda en Archivos y se elige en 对货 (la pantalla lo explica con dibujos).
- **Importar Excel eligiendo columnas**: tras elegir el Excel se ve una vista previa y se decide UNA vez qué columna es
  cada dato (código, descripción, cantidad, precio, importe, dto.), si los precios llevan IVA y el % de IVA. Las columnas
  se recuerdan por proveedor (por los títulos del Excel o por su nombre) y se comparten entre móviles (tabla `meta`,
  claves `mapping:…`). Ver `src/lib/excelMapping.ts` y `src/components/ColumnMapper.tsx`.
- **Archivo original**: se guarda con el albarán y se sube a Supabase Storage; se abre con «Ver documento original».
- **Editar** un albarán ya guardado (datos y líneas).
- **Revisar antes de guardar**: cada línea se puede corregir; las dudosas salen en amarillo.
- **Escanear**: con la cámara (o escribiendo el código) se ve el PVP y el stock de la caja,
  el último coste y todas las veces que el producto aparece en albaranes.
- **Comprobar mercancía (对货)**: dentro de un albarán, al escanear un producto sale con su precio,
  se escribe cuántas han llegado y queda «✓ 已对» (con 缺/多 si no coincide) y el nombre de quien lo comprobó.
  La cantidad **se suma caja a caja** (24 y luego 24 = 48; un número negativo resta) y se puede
  «Corregir el total». Un número de 5 cifras o más, mayor de 999 o que empieza por 0 es un **código de barras**,
  nunca una cantidad: con la pistola (escáner del ordenador) se abre ese producto aunque la ventana de cantidad esté abierta.
  Si un código no está en el albarán (p. ej. el de la caja grande), el aviso ofrece **«Es este producto»**: se toca
  cuál es y la app lo recuerda en todos los móviles (tabla `meta`, `boxcode:<código>`; ver `src/lib/boxCodes.ts`).
  Solo abre el producto: no cambia su código ni la cantidad. Se corrige con «No es este producto».
  Varios móviles pueden contar el mismo producto a la vez: cada cantidad aceptada se guarda como una fila
  de la **lista de sumas** (tabla `recuentos`) y el total es la suma, así no se pisan (ver `src/lib/counts.ts`).
- **Productos de la caja**: se importa el Excel exportado de **Bohao Market**.
- Español / 中文.

- **Base de datos compartida (Supabase)**: todos los móviles de la tienda ven los mismos
  albaranes, productos y recuentos. La app sigue funcionando sin cobertura: guarda en el móvil y
  sube los cambios cuando vuelve la conexión.

## Puesta en marcha de la base de datos (una sola vez)

1. Crea un proyecto gratuito en [supabase.com](https://supabase.com) (región: Europa).
2. **SQL Editor** → pega y ejecuta, en orden, los archivos de `supabase/migrations/`.
3. **Authentication → Sign In / Providers**: desactiva *Allow new users to sign up*.
   **Authentication → Users → Add user**: crea la cuenta de la tienda (email + contraseña).
4. En la app: **⚙ Ajustes** → entra con el email y la contraseña de la tienda. La dirección y la clave pública de
   Supabase ya vienen integradas en la app (`src/lib/cloud.ts`, o `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`
   al compilar), no hay que escribirlas.
5. Segundo móvil: abre la app y entra con la misma cuenta (si la cuenta tiene más de un dispositivo permitido; se cambia en Ajustes → Administración).

> **Al actualizar la app**: si hay migraciones nuevas en `supabase/migrations/`, aplícalas en el SQL Editor
> **antes** de publicar la versión nueva. Si no, la sincronización falla (la app intenta guardar columnas que
> todavía no existen). Ahora mismo hay estas nuevas, en este orden:
> - `20261211000000_limpieza_de_borrados.sql` (función `purge_deleted`)
> - `20261211000100_quien_comprueba_y_archivos.sql` (columna `checked_by`, columna `file_path` y el bucket privado
>   `albaranes` de Storage para los archivos originales)
> - `20261211000200_lectura_con_ia.sql` (límite diario de la IA)
> - `20261211000300_catalogo_comun_proveedores.sql` (catálogo común de formatos de proveedores entre tiendas: solo
>   columnas e IVA, se usa con funciones del servidor)
> - `20261211000400_admin_catalogo.sql` (cuentas admin, formatos verificados y retirar)
> - `20261211000500_limite_dispositivos.sql` (límite de dispositivos por cuenta). **Esta va al final, cuando la app
>   nueva ya esté publicada y el agente Bohao actualizado**: una app o un agente antiguos no se registran como
>   dispositivo y, con ella aplicada, dejarían de ver los datos. **El agente Bohao necesita una clave por cuenta**
>   (para que ningún móvil pueda hacerse pasar por agente y saltarse el límite). Después de aplicarla, en el SQL
>   Editor: `select public.generar_clave_agente((select id from auth.users where email = 'tienda@email.com'));`
>   y pega la clave que devuelve en `supabase.txt` del agente como `clave_agente=...`. Las cuentas que ya existen se quedan con 5
>   dispositivos; las nuevas empiezan con 1.
> - `20261211000700_tiendas.sql` (nombre y estado de cada tienda; va con la función `admin-tiendas`, ver abajo).
> - `20261211000600_ia_fotos.sql` (extra de pago «IA para fotos»: permiso por cuenta y lecturas al mes). Va con la
>   función `leer-albaran` nueva. Las cuentas que ya existen quedan activadas con 100 lecturas al mes; las nuevas,
>   desactivadas. Leer las columnas de un Excel con IA sigue siendo gratis.
> - `20261222000000_proveedores_comunes.sql` (lista común de proveedores entre tiendas: solo nombres, se usa con
>   funciones del servidor). Sin ella la app funciona igual, pero cada tienda solo ve sus proveedores.
> El IVA y el descuento de cada albarán no necesitan migración: van en la tabla `meta` (clave `docopts:<id>`).

**Administración** (cuentas de los dueños de la app): para marcar una cuenta como admin, en el SQL Editor:
`insert into public.admins (user_id) select id from auth.users where email = 'tu@email.com';`
Después, en ⚙ Ajustes aparece *Administración*: subir de golpe una carpeta con un Excel de ejemplo de cada
proveedor (se publican como «verificados»), retirar formatos malos, y ver las cuentas con sus dispositivos (subir el
límite o quitar un móvil roto o cambiado) y activar el extra «IA para fotos» con sus lecturas al mes (se ve lo que
lleva usado cada cuenta). Las tiendas no pueden quitar dispositivos ellas solas.

**Limpieza de lo borrado**: lo que se borra en la app queda marcado (`deleted = true`) para que los demás móviles
se enteren. Para borrarlo de verdad pasados 90 días: SQL Editor → `select public.purge_deleted();` (o prográmalo con
pg_cron, ver la migración).

**Copia de seguridad**: ⚙ Ajustes → *Descargar copia (Excel)* guarda en un Excel todos los albaranes, líneas y
productos. Cada albarán también se puede exportar desde su pantalla (con lo recibido en 对货).

**Una cuenta = una tienda.** Todas las tiendas comparten el mismo proyecto de Supabase, pero cada cuenta solo ve
sus datos (columna `shop_id` = id de la cuenta, con políticas RLS). Para dar de alta una tienda nueva: **Authentication
→ Users → Add user** (el registro público sigue desactivado). Si en un móvil entra otra cuenta, los datos locales de la
anterior se borran para no mezclarlos.

Seguridad: la clave *anon* es pública por diseño; los datos solo se pueden leer o escribir con la
sesión de la cuenta de su tienda (políticas RLS por `shop_id`).

## Lectura de albaranes con IA (OpenAI): cómo activarla

La app usa una IA solo cuando hace falta: un **proveedor nuevo** en Excel (le manda los títulos y unas
filas para saber qué columna es cada dato) o una **foto / PDF escaneado** (le manda el documento para
sacar las líneas). Lo aprendido se guarda para todos los móviles de la tienda, así que el mismo
proveedor ya no vuelve a necesitar la IA. Si la IA no está activada, no hay internet o falla, la app
hace lo de siempre (detección automática y OCR).

La clave de la IA **nunca** va en la app: la guarda una función de Supabase (`supabase/functions/leer-albaran`).

1. Crea una clave en https://platform.openai.com/api-keys y añade saldo.
2. En Supabase → SQL Editor, ejecuta `supabase/migrations/20261211000200_lectura_con_ia.sql`
   (cuenta las lecturas de cada tienda por día, para no gastar de más).
3. Guarda la clave como secreto: Supabase → Edge Functions → Secrets → `OPENAI_API_KEY`
   (o con la CLI: `npx supabase secrets set OPENAI_API_KEY=sk-... --project-ref trlzbqpxcvrhbkpuaxdg`).
   Opcional: `OPENAI_MODEL` (cambia de modelo sin redesplegar; `gpt-6-luna` si no se pone) e `IA_LIMITE_DIA` (lecturas por tienda y día; 150 si no se pone).
4. Despliega la función (desde el ordenador, con la CLI de Supabase):
   `npx supabase login` y luego `npx supabase functions deploy leer-albaran --project-ref trlzbqpxcvrhbkpuaxdg`.

Coste aproximado (modelo `gpt-6-luna`, el más barato con visión: 0,10 $ / 0,50 $ por millón de tokens de entrada / salida): un
Excel de proveedor nuevo, unas centésimas de céntimo (solo la primera vez); una foto o PDF de 1-2 páginas, alrededor de
0,3 céntimos (unas 10 veces menos que con `gpt-6.1-terra`). Si algún proveedor se lee mal, sube de modelo sin tocar el
código: `OPENAI_MODEL=gpt-6.1-terra`. Se puede apagar en Ajustes → «Leer albaranes con IA».

### Cómo se usa la IA: solo para aprender cada tipo de documento

La IA no es el lector habitual, es el «profesor» de la primera vez:

- **Excel:** se usan las columnas recordadas del proveedor (por los títulos o su nombre), luego el catálogo común y,
  solo si no hay nada, la IA propone las columnas. Se guardan al importar y la próxima vez no hace falta.
- **PDF con texto:** 1) plantilla guardada del proveedor, 2) lector de siempre, 3) IA solo si ninguno lo lee bien
  (no saca líneas o la suma no cuadra con el total). De lo que lee la IA se aprende una **plantilla** (en qué zona de la
  página va cada columna), que se guarda al importar en la tienda y en el catálogo común. Desde entonces ese proveedor
  se lee sin IA. Si la plantilla falla con un documento nuevo, se vuelve a aprender con la IA y se actualiza.
  La plantilla solo lleva zonas de columnas y títulos de la cabecera, nunca precios ni artículos.
- **Fotos y PDF escaneados:** siguen usando la IA (extra de pago) o el OCR de respaldo: las posiciones dependen de
  cada foto, así que no hay plantilla que reutilizar.
- Una lectura de IA solo se cobra (del cupo mensual) si la IA ha leído bien el documento.

## Desarrollo

```bash
npm install
npm run dev      # http://localhost:5173/maquina_duihuo/
npm test         # pruebas del lector de albaranes
npm run lint     # revisor automático de código (oxlint)
npm run build
```

- Lectura de albaranes: `src/lib/parse.ts` (pruebas en `src/lib/parse.test.ts`).
- Sincronización: `src/lib/sync.ts` (pruebas con un Supabase simulado en `src/lib/sync.test.ts`).

Para que un proveedor nuevo se lea bien, lo mejor es añadir una prueba con sus filas.

## Publicación

Las pruebas (`npm test`, `typecheck` y `lint`) se ejecutan en cada pull request (`.github/workflows/ci.yml`).
Cada push a `main` publica la app en GitHub Pages
(`Settings → Pages → Source: GitHub Actions`). Dirección: `https://zihaoozzh.github.io/maquina_duihuo/`.

## Pendiente: actualizar la librería de Excel (`xlsx`)

La versión de npm (`0.18.5`) tiene fallos de seguridad conocidos y sus autores ya no publican en npm.
Para cambiarla por la oficial (mira antes en https://cdn.sheetjs.com si hay una versión más nueva):

```bash
npm install https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
npm test && npm run build
```


## Crear y gestionar tiendas desde la app (admin)

Una tienda = una cuenta de Supabase Auth (email + contraseña). En **Ajustes → Administración → Tiendas** un admin
puede crear tiendas nuevas (nombre, email, contraseña inicial con botón «Generar»), cambiar nombre o contraseña,
y desactivar o reactivar una tienda. Ya no hace falta entrar en el panel de Supabase.

Para desplegarlo:

1. Aplicar la migración `20261211000700_tiendas.sql` (SQL Editor).
2. Desplegar la función: `supabase functions deploy admin-tiendas`. Usa los secretos que Supabase ya pone solo
   (`SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`); **no hay que crear ninguno**. La clave de
   servicio solo existe en el servidor, nunca en la app.
3. Tener al menos una cuenta admin (ver arriba). La función rechaza a cualquiera que no lo sea.

El registro público sigue desactivado: esta función es la única forma de crear cuentas desde la app. Una tienda
desactivada no puede iniciar sesión y sus dispositivos dejan de ver datos al momento. Las tiendas nuevas empiezan con
1 dispositivo y sin «IA para fotos» (se cambia en la misma pantalla de administración). Para que su agente Bohao
funcione hay que generarle la clave del agente (ver `20261211000500`).
