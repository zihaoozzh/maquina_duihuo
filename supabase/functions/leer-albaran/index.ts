/**
 * Función en Supabase («Edge Function») que lee albaranes con IA (OpenAI, API Responses con salida estructurada).
 *
 * La app del móvil NUNCA tiene la clave de la IA: la llama a esta función, que comprueba que
 * quien llama es una tienda con la sesión iniciada, cuenta las llamadas del día (para controlar
 * el gasto) y es la única que habla con la IA, con la clave guardada como secreto.
 *
 * Dos usos:
 * - «excel»: recibe los títulos y unas pocas filas de un Excel y dice qué columna es cada dato. Gratis.
 * - «documento»: recibe un PDF o una o varias fotos (páginas de un mismo albarán) y devuelve las líneas
 *   de producto. Es el extra «IA para fotos»: solo si la cuenta lo tiene activado y le quedan lecturas
 *   este mes (lo comprueba la base de datos con ia_comprobar_foto y se descuenta con ia_contar_foto al leerlo bien; una lectura = un albarán).
 *
 * Secretos (Supabase → Edge Functions → Secrets):
 * - OPENAI_API_KEY (obligatorio)
 * - OPENAI_MODEL (opcional, para cambiar de modelo sin tocar el código; gpt-6-luna, el más barato con visión, si no se pone)
 * - OPENAI_MODEL_SIN_TEXTO (opcional, modelo para PDF sin capa de texto —letra pequeña leída solo de la imagen—; OPENAI_MODEL si no se pone)
 * - OPENAI_EFFORT_SIN_TEXTO (opcional: none, low, medium o high; "medium" si no se pone, solo para esos PDF)
 * - IA_LIMITE_DIA (opcional, llamadas por tienda y día; 150 si no se pone)
 */
import { createClient } from "npm:@supabase/supabase-js@2";

// gpt-6-luna: el modelo más barato de OpenAI con visión (0,10 $ / 0,50 $ por millón de tokens de entrada / salida)
const DEFAULT_MODEL = "gpt-6-luna";
/** Tope de lo que la IA puede escribir. Una línea de albarán son ~60 tokens (unas 200 líneas = 12.000); el tope corta los bucles. */
const MAX_OUTPUT_TOKENS = { excel: 2000, documento: 14000 };
/** PDF sin texto: el tope cuenta también lo que la IA «piensa», y ahí piensa más; con 14.000 un albarán largo se quedaría a medias */
const MAX_OUTPUT_TOKENS_SIN_TEXTO = 30000;
const OPENAI_URL = "https://api.openai.com/v1/responses";
const OPENAI_TIMEOUT_MS = 150_000;
/** Tamaño máximo de lo que manda el móvil (un PDF o una foto en base64) */
const MAX_BODY = 14 * 1024 * 1024;
const MAX_EXCEL_ROWS = 60;
const MAX_EXCEL_COLS = 30;
/** Fotos (páginas) como máximo por albarán */
const MAX_PAGES = 6;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const nullable = (type: string) => ({ anyOf: [{ type }, { type: "null" }] });

const EXCEL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["header_row", "columns", "prices_include_iva", "iva_rate", "supplier", "number", "date"],
  properties: {
    header_row: { type: "integer", description: "Fila de los títulos de las columnas (0 = primera). -1 si no hay títulos." },
    columns: {
      type: "object",
      additionalProperties: false,
      required: ["ean", "ref", "description", "qty", "price", "discount", "total"],
      properties: {
        ean: { ...nullable("integer"), description: "Columna del código de barras EAN (8-14 cifras)" },
        ref: { ...nullable("integer"), description: "Columna de la referencia o código interno del proveedor" },
        description: { ...nullable("integer"), description: "Columna del nombre del producto (en español si hay varios idiomas)" },
        qty: { ...nullable("integer"), description: "Columna de las UNIDADES totales (no cajas ni unidades por caja)" },
        price: { ...nullable("integer"), description: "Columna del precio de UNA unidad" },
        discount: { ...nullable("integer"), description: "Columna del descuento en %" },
        total: { ...nullable("integer"), description: "Columna del importe de la línea (cantidad × precio)" },
      },
    },
    prices_include_iva: { ...nullable("boolean"), description: "true si el precio unitario ya lleva IVA, false si no, null si no se sabe" },
    iva_rate: { ...nullable("number"), description: "% de IVA del documento (21, 10 o 4) o null" },
    supplier: { type: "string", description: "Nombre del proveedor o cadena vacía" },
    number: { type: "string", description: "Número de albarán o factura o cadena vacía" },
    date: { type: "string", description: "Fecha AAAA-MM-DD o cadena vacía" },
  },
};

const LINE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["ean", "ref", "description", "qty", "price", "discount", "total"],
  properties: {
    ean: { type: "string", description: "Código de barras tal cual, o cadena vacía" },
    ref: { type: "string", description: "Referencia del proveedor, o cadena vacía" },
    description: { type: "string" },
    qty: { ...nullable("number"), description: "Unidades totales" },
    price: { ...nullable("number"), description: "Precio de una unidad" },
    discount: { ...nullable("number"), description: "Descuento en %" },
    total: { ...nullable("number"), description: "Importe de la línea" },
  },
};

const DOC_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["supplier", "number", "date", "prices_include_iva", "iva_rate", "total_without_iva", "total_with_iva", "lines"],
  properties: {
    supplier: { type: "string" },
    number: { type: "string" },
    date: { type: "string", description: "AAAA-MM-DD o cadena vacía" },
    prices_include_iva: nullable("boolean"),
    iva_rate: nullable("number"),
    total_without_iva: { ...nullable("number"), description: "Base imponible del documento" },
    total_with_iva: { ...nullable("number"), description: "Total final a pagar" },
    lines: { type: "array", items: LINE_SCHEMA },
  },
};

const EXCEL_PROMPT = `Eres un experto en albaranes y facturas de proveedores de una tienda en España (a menudo proveedores chinos, con títulos en español, chino o mezclados).
Te paso las primeras filas de una hoja de Excel como JSON: una lista de filas, cada fila una lista de celdas (columna 0 = A).
Di qué columna (número, empezando en 0) contiene cada dato de las líneas de producto y en qué fila están los títulos.
Reglas:
- La cantidad son las unidades totales que llegan. Ignora columnas de cajas, bultos, paquetes o unidades por caja (箱, 每箱, caja, pack, bulto) salvo que no haya otra.
- Si hay nombre en español y en chino, la descripción es la columna en español.
- El precio es el de una unidad. Si el título dice "con IVA" o "含税", el precio ya lleva IVA.
- Si un dato no existe, pon null. No inventes columnas.
Mira también las filas de cabecera y pie para el proveedor, el número, la fecha y si los precios llevan IVA.`;

const DOC_PROMPT = `Eres un experto en albaranes y facturas de proveedores de una tienda en España.
Extrae TODAS las líneas de producto del documento, en orden, sin saltarte ninguna y sin inventar.
Reglas:
- Copia el código de barras (EAN) exactamente como aparece; si no hay, cadena vacía.
- La cantidad son las unidades totales (si pone cajas × unidades por caja, multiplica).
- El precio es el de una unidad, tal como aparece en el documento.
- No incluyas como líneas los totales, portes, descuentos generales, IVA ni recargo.
- Indica la base imponible y el total final del documento si aparecen, y si los precios de las líneas ya llevan IVA.`;

function sanitizeRows(rows: unknown): string[][] | null {
  if (!Array.isArray(rows)) return null;
  return rows.slice(0, MAX_EXCEL_ROWS).map((r) => (Array.isArray(r) ? r.slice(0, MAX_EXCEL_COLS).map((c) => String(c ?? "").slice(0, 80)) : []));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const apiKey = Deno.env.get("OPENAI_API_KEY");
  if (!apiKey) return json({ error: "Falta configurar la clave de la IA" }, 503);

  // 1. Solo una tienda con la sesión iniciada
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sin sesión" }, 401);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: user, error: userError } = await sb.auth.getUser(auth.slice(7));
  if (userError || !user?.user) return json({ error: "Sesión no válida" }, 401);

  // 2. Tamaño
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_BODY) return json({ error: "Archivo demasiado grande" }, 413);
  const text = await req.text();
  if (text.length > MAX_BODY) return json({ error: "Archivo demasiado grande" }, 413);
  let body: { kind?: string; rows?: unknown; media_type?: string; data?: string; pages?: { media_type?: string; data?: string }[]; sin_texto?: boolean };
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "Petición no válida" }, 400);
  }

  // 3. Preparar lo que se manda a la IA
  let content: Record<string, unknown>[];
  let schema: Record<string, unknown>;
  // Nivel de razonamiento: el mínimo que lee bien. Excel (decidir columnas) sin razonar; fotos y PDF con poco, para las cuentas
  let effort: "none" | "low" | "medium" | "high" = "low";
  if (body.kind === "excel") {
    const rows = sanitizeRows(body.rows);
    if (!rows || rows.length === 0) return json({ error: "Sin filas" }, 400);
    content = [{ type: "input_text", text: `${EXCEL_PROMPT}\n\nFilas:\n${JSON.stringify(rows)}` }];
    schema = EXCEL_SCHEMA;
    effort = "none";
  } else if (body.kind === "documento" && (typeof body.data === "string" || Array.isArray(body.pages))) {
    // Varias fotos del mismo albarán (páginas) o un solo archivo
    const pages = Array.isArray(body.pages) ? body.pages : [{ media_type: body.media_type, data: body.data }];
    if (pages.length === 0 || pages.length > MAX_PAGES) return json({ error: "Demasiadas fotos para un albarán" }, 400);
    content = [];
    for (const p of pages) {
      const mt = p.media_type ?? "";
      if (typeof p.data !== "string") return json({ error: "Petición no válida" }, 400);
      if (mt === "application/pdf" && pages.length === 1) {
        content.push({ type: "input_file", filename: "albaran.pdf", file_data: `data:application/pdf;base64,${p.data}` });
      } else if ((IMAGE_TYPES as readonly string[]).includes(mt)) {
        content.push({ type: "input_image", image_url: `data:${mt as ImageType};base64,${p.data}`, detail: "high" });
      } else {
        return json({ error: "Tipo de archivo no admitido" }, 415);
      }
    }
    if (pages.length > 1) content.push({ type: "input_text", text: `Las ${pages.length} imágenes son páginas seguidas del MISMO albarán: junta todas sus líneas en una sola lista.` });
    content.push({ type: "input_text", text: DOC_PROMPT });
    schema = DOC_SCHEMA;
    effort = "low";
    // PDF sin texto (la app manda sus páginas como imágenes y avisa con sin_texto): se lee solo de la imagen, así que
    // se puede usar un modelo mejor y pensar más (configurable con los secretos; sin ellos, el mismo modelo con razonamiento medio)
    if (body.sin_texto === true) {
      const wanted = Deno.env.get("OPENAI_EFFORT_SIN_TEXTO");
      effort = wanted === "none" || wanted === "low" || wanted === "medium" || wanted === "high" ? wanted : "medium";
    }
  } else {
    return json({ error: "Petición no válida" }, 400);
  }

  // 4b. Fotos y PDF: el extra «IA para fotos» (permiso de la cuenta y lecturas del mes).
  // Aquí solo se COMPRUEBA; la lectura se descuenta al final, solo si la IA ha leído el documento.
  if (body.kind === "documento") {
    const { error: photoError } = await sb.rpc("ia_comprobar_foto");
    // Si la base de datos todavía no tiene el extra (migración sin aplicar), se sigue como antes
    const missing = photoError && (photoError.code === "PGRST202" || /could not find the function/i.test(photoError.message));
    if (photoError && !missing) {
      if (photoError.message.includes("ia_fotos_no_activada"))
        return json({ error: "La lectura de fotos con IA no está activada en esta cuenta", code: "ia_fotos_no_activada" }, 403);
      if (photoError.message.includes("ia_fotos_limite_mes"))
        return json({ error: "Se han usado todas las lecturas con IA de este mes", code: "ia_fotos_limite_mes" }, 429);
      return json({ error: "No se pudo contar la lectura" }, 500);
    }
  }

  // 4. Límite de llamadas por tienda y día (se cuenta en la base de datos)
  const limit = Number(Deno.env.get("IA_LIMITE_DIA") ?? "150");
  const { data: count, error: countError } = await sb.rpc("ia_contar_llamada", { limite: limit });
  if (countError) {
    const over = countError.message.includes("limite");
    return json({ error: over ? "Se ha llegado al límite de lecturas con IA de hoy" : "No se pudo contar la llamada" }, over ? 429 : 500);
  }

  // 5. Llamar a la IA (OpenAI, API Responses, salida con JSON schema estricto)
  try {
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(OPENAI_TIMEOUT_MS),
      body: JSON.stringify({
        model: (body.kind === "documento" && body.sin_texto === true ? Deno.env.get("OPENAI_MODEL_SIN_TEXTO") : undefined) || Deno.env.get("OPENAI_MODEL") || DEFAULT_MODEL,
        input: [{ role: "user", content }],
        text: { format: { type: "json_schema", name: body.kind === "excel" ? "columnas_excel" : "albaran", schema, strict: true } },
        reasoning: { effort },
        max_output_tokens: body.kind === "excel" ? MAX_OUTPUT_TOKENS.excel : body.sin_texto === true ? MAX_OUTPUT_TOKENS_SIN_TEXTO : MAX_OUTPUT_TOKENS.documento,
        store: false,
      }),
    });
    if (res.status === 429) return json({ error: "La IA está ocupada, inténtalo en un momento" }, 429);
    if (!res.ok) {
      console.error("OpenAI", res.status, (await res.text()).slice(0, 500));
      return json({ error: `Error de la IA (${res.status})` }, 502);
    }
    const response = (await res.json()) as {
      status?: string;
      incomplete_details?: { reason?: string } | null;
      output?: { type: string; content?: { type: string; text?: string }[] }[];
      usage?: unknown;
    };
    const parts = (response.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
    if (parts.some((c) => c.type === "refusal")) return json({ error: "La IA no ha querido leer este documento" }, 422);
    if (response.status === "incomplete") return json({ error: "Documento demasiado largo para la IA" }, 422);
    const out = parts.find((c) => c.type === "output_text" && typeof c.text === "string");
    if (!out?.text) return json({ error: "La IA no ha respondido" }, 502);
    const result = JSON.parse(out.text);
    // La IA ha leído el documento: ahora sí se descuenta la lectura de pago
    if (body.kind === "documento") {
      const { error: chargeError } = await sb.rpc("ia_contar_foto");
      const missingCharge = chargeError && (chargeError.code === "PGRST202" || /could not find the function/i.test(chargeError.message));
      if (chargeError && !missingCharge) console.error("No se pudo descontar la lectura", chargeError.message);
    }
    return json({ result, usage: response.usage, calls_today: count });
  } catch (e) {
    if (e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError")) return json({ error: "La IA ha tardado demasiado, inténtalo otra vez" }, 504);
    console.error(e);
    return json({ error: "Error leyendo con IA" }, 500);
  }
});
