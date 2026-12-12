/**
 * Función en Supabase («Edge Function») para que un admin cree y gestione tiendas desde la app,
 * sin entrar en el panel de Supabase. Una tienda = una cuenta de Supabase Auth (email + contraseña).
 *
 * La clave de servicio (que puede crear usuarios) solo vive aquí, en el servidor; la app nunca la tiene.
 * Solo funciona para cuentas admin (tabla «admins», función soy_admin()) con la sesión iniciada.
 * El registro público sigue desactivado: esta función es la única forma de crear cuentas desde la app.
 *
 * Acciones (POST, JSON):
 * - { action: "crear", nombre, email, password }  → crea la cuenta y la tienda
 * - { action: "password", user_id, password }     → cambia la contraseña de una tienda
 * - { action: "activar", user_id, activa }        → desactiva (no puede entrar) o reactiva una tienda
 *
 * Secretos: SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY los pone Supabase solo.
 */
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** «Para siempre» para el bloqueo de una cuenta (~100 años) */
const BAN_FOREVER = "876000h";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  // 1. Solo un admin con la sesión iniciada
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sin sesión" }, 401);
  const url = Deno.env.get("SUPABASE_URL")!;
  const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: user, error: userError } = await caller.auth.getUser(auth.slice(7));
  if (userError || !user?.user) return json({ error: "Sesión no válida" }, 401);
  const { data: isAdmin, error: adminError } = await caller.rpc("soy_admin");
  if (adminError || isAdmin !== true) return json({ error: "Solo para administradores" }, 403);

  let body: { action?: string; nombre?: unknown; email?: unknown; password?: unknown; user_id?: unknown; activa?: unknown };
  try {
    body = JSON.parse(await req.text());
  } catch {
    return json({ error: "Petición no válida" }, 400);
  }

  // 2. Desde aquí se usa la clave de servicio
  const service = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const password = typeof body.password === "string" ? body.password : "";
  const strong = (p: string) => p.length >= 8 && p.length <= 72;

  if (body.action === "crear") {
    const nombre = typeof body.nombre === "string" ? body.nombre.trim().slice(0, 80) : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!nombre) return json({ error: "Falta el nombre de la tienda" }, 400);
    if (!EMAIL.test(email)) return json({ error: "El email no es válido" }, 400);
    if (!strong(password)) return json({ error: "La contraseña debe tener entre 8 y 72 caracteres" }, 400);
    const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) {
      const exists = /already|registered|exists/i.test(error?.message ?? "");
      return json({ error: exists ? "Ya existe una cuenta con ese email" : "No se pudo crear la cuenta" }, exists ? 409 : 500);
    }
    const { error: shopError } = await service.from("tiendas").insert({ id: data.user.id, nombre });
    if (shopError) {
      // Sin la tienda la cuenta quedaría a medias: se deshace
      await service.auth.admin.deleteUser(data.user.id);
      return json({ error: "No se pudo guardar la tienda (¿falta aplicar la migración «tiendas»?)" }, 500);
    }
    return json({ user_id: data.user.id, email, nombre });
  }

  const target = typeof body.user_id === "string" && UUID.test(body.user_id) ? body.user_id : "";
  if (!target) return json({ error: "Petición no válida" }, 400);

  if (body.action === "password") {
    if (!strong(password)) return json({ error: "La contraseña debe tener entre 8 y 72 caracteres" }, 400);
    const { error } = await service.auth.admin.updateUserById(target, { password });
    if (error) return json({ error: "No se pudo cambiar la contraseña" }, 500);
    return json({ ok: true });
  }

  if (body.action === "activar") {
    const activa = body.activa === true;
    if (!activa && target === user.user.id) return json({ error: "No puedes desactivar tu propia cuenta" }, 400);
    const { error } = await service.auth.admin.updateUserById(target, { ban_duration: activa ? "none" : BAN_FOREVER });
    if (error) return json({ error: "No se pudo cambiar el estado de la cuenta" }, 500);
    await service.from("tiendas").upsert({ id: target, activa }, { onConflict: "id" });
    // Al desactivar, sus dispositivos dejan de ver datos al momento (si la migración de dispositivos está aplicada)
    if (!activa) await service.from("dispositivos").delete().eq("user_id", target);
    return json({ ok: true });
  }

  return json({ error: "Petición no válida" }, 400);
});
