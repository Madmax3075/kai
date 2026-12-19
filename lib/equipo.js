// Equipo de Kai: valida el inicio con Discord y guarda las tareas.
const ESTADOS = ["pendiente", "en curso", "hecha"];
const ids = (t) => String(t || "").split(",").map((x) => x.trim()).filter(Boolean);

// Pide datos del servidor de Discord con el token del bot.
async function bot(env, ruta) {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_GUILD_ID) return null;
  const r = await fetch(`https://discord.com/api/v10/guilds/${env.DISCORD_GUILD_ID}${ruta}`,
    { headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` } });
  return r.ok ? r.json() : null;
}

export async function quien(req, env) {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const r = await fetch("https://discord.com/api/oauth2/@me", { headers: { Authorization: auth } });
  if (!r.ok) return null;
  const d = await r.json();
  // El token debe venir de NUESTRA aplicación, no de otra.
  if (d.application?.id !== env.DISCORD_CLIENT_ID || !d.user) return null;
  const u = d.user;
  const enServidor = await bot(env, `/members/${u.id}`);
  const suyos = enServidor?.roles || [];
  const tiene = (lista) => ids(lista).some((x) => suyos.includes(x));
  const rol = ids(env.DISCORD_ADMINS).includes(u.id) || tiene(env.DISCORD_ROLES_ADMIN) ? "admin"
    : ids(env.DISCORD_EQUIPO).includes(u.id) || tiene(env.DISCORD_ROLES_EQUIPO) ? "miembro" : "";
  return {
    id: u.id,
    nombre: enServidor?.nick || u.global_name || u.username,
    avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : "",
    rol,
    rolesIds: suyos,
  };
}

async function anotar(env, yo, texto) {
  // La clave va al revés en el tiempo para listar primero lo más nuevo.
  const clave = `c:${1e13 - Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
  await env.TAREAS.put(clave, JSON.stringify({ texto, quien: yo.nombre, fecha: Date.now() }));
}

async function leerTodo(env, prefijo) {
  const { keys } = await env.TAREAS.list({ prefix: prefijo, limit: 1000 });
  const filas = await Promise.all(keys.map((k) => env.TAREAS.get(k.name, "json")));
  return filas.filter(Boolean);
}

export default {
  async fetch(req, env) {
    const cors = {
      "Access-Control-Allow-Origin": new URL(env.PANEL_URL).origin,
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const responder = (datos, status = 200) => Response.json(datos, { status, headers: cors });
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });

    const yo = await quien(req, env);
    if (!yo) return responder({ error: "Inicia sesión con Discord" }, 401);
    if (!yo.rol) return responder({ error: "Sin acceso", id: yo.id }, 403);

    if (req.method === "GET") {
      const todos = (await bot(env, "/roles")) || [];
      yo.roles = todos.filter((x) => yo.rolesIds.includes(x.id)).sort((a, b) => b.position - a.position)
        .map((x) => ({ nombre: x.name, color: x.color ? "#" + x.color.toString(16).padStart(6, "0") : "#99aab5" }));
      const ficha = { id: yo.id, nombre: yo.nombre, avatar: yo.avatar, roles: yo.roles };
      await env.TAREAS.put(`u:${yo.id}`, JSON.stringify(ficha));
      const miembros = (await leerTodo(env, "u:")).filter((m) => m.id !== yo.id);
      return responder({ yo, miembros: [ficha, ...miembros], tareas: await leerTodo(env, "t:"), cambios: await leerTodo(env, "c:") });
    }

    let d;
    try { d = await req.json(); } catch { return responder({ error: "Solicitud no válida" }, 400); }
    const actual = d.id ? await env.TAREAS.get(`t:${d.id}`, "json") : null;

    if (req.method === "DELETE") {
      if (yo.rol !== "admin") return responder({ error: "Solo un admin puede borrar" }, 403);
      await env.TAREAS.delete(`t:${d.id}`);
      if (actual) await anotar(env, yo, `Tarea borrada: ${actual.titulo}`);
      return responder({ ok: true });
    }
    if (req.method !== "POST" || !ESTADOS.includes(d.estado)) return responder({ error: "Solicitud no válida" }, 400);

    let tarea;
    if (yo.rol === "admin") {
      const titulo = String(d.titulo || "").trim().slice(0, 140);
      if (!titulo) return responder({ error: "Falta el título" }, 400);
      tarea = { id: actual?.id || crypto.randomUUID(), titulo, quien: String(d.quien || ""), estado: d.estado, creada: actual?.creada || Date.now() };
    } else {
      // Un miembro solo cambia el estado de sus propias tareas.
      if (!actual || actual.quien !== yo.id) return responder({ error: "Solo puedes avanzar tus tareas" }, 403);
      tarea = { ...actual, estado: d.estado };
    }
    await env.TAREAS.put(`t:${tarea.id}`, JSON.stringify(tarea));
    await anotar(env, yo, actual ? `${tarea.titulo}: ${tarea.estado}` : `Nueva tarea: ${tarea.titulo}`);
    return responder({ tarea });
  },
};
