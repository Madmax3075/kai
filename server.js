// Servidor de Kai: tienda, panel, pagos, Discord y tareas en un solo servicio.
import http from "node:http";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pagos from "./lib/pagos.js";
import equipo, { quien } from "./lib/equipo.js";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(AQUI, "data");
const FOTOS = path.join(DATA, "fotos");
const PUERTO = process.env.PORT || 3000;
const BASE = (process.env.PUBLIC_URL
  || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${PUERTO}`)
).replace(/\/+$/, "") + "/";

await mkdir(FOTOS, { recursive: true });

// Guarda un archivo completo o nada.
async function guardar(archivo, contenido) {
  await writeFile(archivo + ".tmp", contenido);
  await rename(archivo + ".tmp", archivo);
}
async function leerJSON(archivo, respaldo) {
  try { return JSON.parse(await readFile(archivo, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return respaldo; throw e; }
}

const rutaDatos = path.join(DATA, "datos.json");
if (!(await leerJSON(rutaDatos, null))) {
  await guardar(rutaDatos, await readFile(path.join(AQUI, "seed", "datos.json")));
}

// Almacén de tareas en el volumen.
const rutaTareas = path.join(DATA, "tareas.json");
const memoria = new Map(Object.entries(await leerJSON(rutaTareas, {})));
let cola = Promise.resolve();
const volcar = () => (cola = cola.catch(() => {}).then(() => guardar(rutaTareas, JSON.stringify(Object.fromEntries(memoria)))));
const TAREAS = {
  get: async (k) => (memoria.has(k) ? JSON.parse(memoria.get(k)) : null),
  put: async (k, v) => { memoria.set(k, v); await volcar(); },
  delete: async (k) => { memoria.delete(k); await volcar(); },
  list: async ({ prefix, limit = 1000 }) => ({
    keys: [...memoria.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit).map((name) => ({ name })),
  }),
};

const env = { ...process.env, TAREAS, TIENDA_URL: BASE, PANEL_URL: BASE + "panel/", LEER_DATOS: () => leerJSON(rutaDatos) };
const hayMP = () => !!process.env.MP_ACCESS_TOKEN;
const hayPayPal = () => !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_SECRET);

// Revisa lo que manda el panel antes de publicarlo.
async function publicar(d) {
  const texto = (v, n) => String(v ?? "").trim().slice(0, n);
  if (!Array.isArray(d?.productos) || d.productos.length > 500) throw new Error("Datos no válidos");
  const productos = [];
  for (const p of d.productos) {
    let foto = String(p.foto || "");
    if (foto.startsWith("data:image/jpeg;base64,")) {
      const bytes = Buffer.from(foto.slice(23), "base64");
      const nombre = createHash("sha256").update(bytes).digest("hex").slice(0, 20) + ".jpg";
      await guardar(path.join(FOTOS, nombre), bytes);
      foto = `fotos/${nombre}`;
    } else if (!/^fotos\/[a-f0-9]+\.jpg$/.test(foto)) foto = "";
    const limpio = {
      id: Number(p.id), nombre: texto(p.nombre, 100), cat: texto(p.cat, 40), precio: Number(p.precio),
      tallas: (Array.isArray(p.tallas) ? p.tallas : []).map((t) => texto(t, 10)).filter(Boolean).slice(0, 20),
      dibujo: ["playera", "sudadera", "pantalon", "gorra", "bolsa"].includes(p.dibujo) ? p.dibujo : "playera",
      color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : "#232733",
      foto, activo: p.activo !== false,
    };
    if (!Number.isInteger(limpio.id) || !limpio.nombre || !limpio.cat || !(limpio.precio > 0) || !limpio.tallas.length) {
      throw new Error(`Revisa el producto "${limpio.nombre}"`);
    }
    productos.push(limpio);
  }
  const datos = {
    whatsapp: texto(d.whatsapp, 20).replace(/\D/g, ""),
    pagoUrl: "",
    productos,
    slider: (Array.isArray(d.slider) ? d.slider : []).map(Number).filter((id) => productos.some((p) => p.id === id)),
  };
  await guardar(rutaDatos, JSON.stringify(datos, null, 1));
  return datos;
}

async function leerCuerpo(req, maximo) {
  const partes = [];
  let total = 0;
  for await (const parte of req) {
    total += parte.length;
    if (total > maximo) throw Object.assign(new Error("Demasiado grande"), { status: 413 });
    partes.push(parte);
  }
  return Buffer.concat(partes);
}

const json = (d, status = 200) => Response.json(d, { status });
const archivo = async (ruta, tipo, cache = "no-cache") =>
  new Response(await readFile(ruta), { headers: { "Content-Type": tipo, "Cache-Control": cache } });
const HTML = "text/html; charset=utf-8";

async function atender(req) {
  const url = new URL(req.url, BASE);
  const ruta = url.pathname;
  const lectura = req.method === "GET" || req.method === "HEAD";

  if (lectura) {
    if (ruta === "/") return archivo(path.join(AQUI, "public", "index.html"), HTML);
    if (ruta === "/panel") return new Response(null, { status: 302, headers: { Location: "/panel/" } });
    if (ruta === "/panel/") return archivo(path.join(AQUI, "public", "panel", "index.html"), HTML);
    if (ruta === "/datos.json") {
      const d = await leerJSON(rutaDatos);
      // La tienda activa los botones de pago solo si hay credenciales.
      d.pagoUrl = hayMP() || hayPayPal() ? "/api/pagos" : "";
      return json(d);
    }
    const foto = ruta.match(/^\/fotos\/([a-f0-9]+\.jpg)$/);
    if (foto) return archivo(path.join(FOTOS, foto[1]), "image/jpeg", "public, max-age=31536000, immutable");
    if (ruta === "/api/config") return json({ discordClientId: process.env.DISCORD_CLIENT_ID || "" });
  }

  const conCuerpo = async (max) => new Request(url, {
    method: req.method, headers: req.headers, body: lectura || req.method === "OPTIONS" ? undefined : await leerCuerpo(req, max),
  });
  if (ruta === "/api/pagos") return pagos.fetch(await conCuerpo(20_000), env);
  if (ruta === "/api/equipo") return equipo.fetch(await conCuerpo(20_000), env);
  if (ruta === "/api/datos" && req.method === "PUT") {
    const yo = await quien(new Request(url, { headers: req.headers }), env);
    if (yo?.rol !== "admin") return json({ error: "Solo un admin puede publicar. Vuelve a iniciar sesión." }, 403);
    let cuerpo;
    try { cuerpo = JSON.parse(await leerCuerpo(req, 25_000_000)); }
    catch (e) { return json({ error: e.status === 413 ? "Demasiadas fotos a la vez" : "Datos no válidos" }, 400); }
    try { return json({ datos: await publicar(cuerpo) }); }
    catch (e) { return json({ error: e.message }, 400); }
  }
  return new Response("No encontrado", { status: 404 });
}

http.createServer(async (req, res) => {
  let r;
  try { r = await atender(req); }
  catch (e) {
    if (e.code !== "ENOENT") console.error(e.message);
    r = new Response(e.status === 413 ? "Demasiado grande" : "Error", { status: e.status || (e.code === "ENOENT" ? 404 : 500) });
  }
  res.writeHead(r.status, { ...Object.fromEntries(r.headers), "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
  res.end(req.method === "HEAD" ? undefined : Buffer.from(await r.arrayBuffer()));
}).listen(PUERTO, "0.0.0.0", () => {
  console.log(`Kai en ${BASE}`);
  if (process.env.RAILWAY_ENVIRONMENT_ID && !process.env.RAILWAY_VOLUME_MOUNT_PATH) {
    console.warn("AVISO: no hay volumen. Los productos y tareas se borrarán en cada despliegue.");
  }
});
