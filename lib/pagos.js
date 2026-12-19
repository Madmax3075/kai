// Pagos de Kai: Mercado Pago y PayPal.
// Los precios se calculan AQUÍ para que nadie los cambie desde el navegador.
const CAMPOS = ["nombre", "tel", "calle", "colonia", "cp", "ciudad", "estado"];
const MP = "https://api.mercadopago.com";
const paypalBase = (env) =>
  env.PAYPAL_MODE === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";

async function paypal(env, ruta, opciones = {}) {
  const t = await fetch(`${paypalBase(env)}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_SECRET}`),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!t.ok) throw new Error("PayPal: credenciales");
  const { access_token } = await t.json();
  return fetch(paypalBase(env) + ruta, {
    ...opciones,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${access_token}` },
  });
}

async function leerPedido(pedido, env) {
  // Lee los precios que publicaste con el panel.
  const { productos } = await env.LEER_DATOS();
  const lineas = pedido.carrito.map((l) => {
    const p = productos.find((x) => x.id === l.id && x.activo !== false);
    if (!p || !Number.isInteger(l.n) || l.n < 1 || l.n > 20) throw new Error();
    return { id: String(l.id), nombre: `${p.nombre.slice(0, 100)} (talla ${String(l.talla).slice(0, 5)})`, n: l.n, precio: p.precio };
  });
  if (!lineas.length || lineas.length > 30) throw new Error();
  const cliente = {};
  for (const c of CAMPOS) {
    cliente[c] = String(pedido.cliente[c] || "").trim().slice(0, 100);
    if (!cliente[c]) throw new Error();
  }
  return { lineas, cliente };
}

const regreso = (env, extra) => {
  const u = new URL(env.TIENDA_URL);
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
  return u.href;
};

async function crear(env, medio, { lineas, cliente }) {
  const ref = `KAI-${crypto.randomUUID()}`;
  if (medio === "mp") {
    const r = await fetch(`${MP}/checkout/preferences`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.MP_ACCESS_TOKEN}` },
      body: JSON.stringify({
        items: lineas.map((l) => ({ id: l.id, title: l.nombre, quantity: l.n, unit_price: l.precio, currency_id: "MXN" })),
        external_reference: ref,
        metadata: { ...cliente, articulos: lineas.map((l) => [l.nombre, l.n, l.precio]) },
        back_urls: {
          success: regreso(env, { medio: "mp" }),
          pending: regreso(env, { medio: "mp" }),
          failure: regreso(env, { medio: "mp" }),
        },
        auto_return: "approved",
      }),
    });
    if (!r.ok) throw new Error(`Mercado Pago respondió ${r.status}: ${(await r.text()).slice(0, 400)}`);
    return { url: (await r.json()).init_point };
  }

  const total = lineas.reduce((s, l) => s + l.precio * l.n, 0).toFixed(2);
  const r = await paypal(env, "/v2/checkout/orders", {
    method: "POST",
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [{
        custom_id: cliente.tel.slice(0, 20),
        invoice_id: ref,
        amount: { currency_code: "MXN", value: total, breakdown: { item_total: { currency_code: "MXN", value: total } } },
        items: lineas.map((l) => ({
          name: l.nombre, quantity: String(l.n),
          unit_amount: { currency_code: "MXN", value: l.precio.toFixed(2) },
        })),
        shipping: {
          name: { full_name: cliente.nombre },
          address: {
            address_line_1: cliente.calle, address_line_2: cliente.colonia,
            admin_area_2: cliente.ciudad, admin_area_1: cliente.estado,
            postal_code: cliente.cp, country_code: "MX",
          },
        },
      }],
      payment_source: { paypal: { experience_context: {
        shipping_preference: "SET_PROVIDED_ADDRESS",
        user_action: "PAY_NOW",
        return_url: regreso(env, { medio: "paypal" }),
        cancel_url: regreso(env, { cancelado: "1" }),
      } } },
    }),
  });
  if (!r.ok) throw new Error(`PayPal respondió ${r.status}: ${(await r.text()).slice(0, 400)}`);
  const url = (await r.json()).links.find((l) => l.rel === "payer-action" || l.rel === "approve")?.href;
  if (!url) throw new Error("PayPal");
  return { url };
}

// Pregunta al proveedor si el pago es real antes de entregar los datos del ticket.
async function confirmar(env, medio, id, ref) {
  if (medio === "mp") {
    if (!/^\d+$/.test(id)) return { pagado: false };
    const r = await fetch(`${MP}/v1/payments/${id}`, { headers: { Authorization: `Bearer ${env.MP_ACCESS_TOKEN}` } });
    if (!r.ok) return { pagado: false };
    const p = await r.json();
    // La referencia es aleatoria: sin ella nadie puede ver los datos de otro cliente.
    if (p.status !== "approved" || !ref.startsWith("KAI-") || p.external_reference !== ref) return { pagado: false };
    const m = p.metadata;
    return { pagado: true, ticket: {
      folio: `MP-${p.id}`, fecha: p.date_approved, medio: "Mercado Pago", total: p.transaction_amount,
      articulos: m.articulos.map(([nombre, n, precio]) => ({ nombre, n, precio })),
      cliente: Object.fromEntries(CAMPOS.map((c) => [c, m[c]])),
    } };
  }

  if (!/^[A-Z0-9]{10,30}$/.test(id)) return { pagado: false };
  // Cobra la orden. Si ya estaba cobrada, la consulta de abajo lo confirma.
  await paypal(env, `/v2/checkout/orders/${id}/capture`, { method: "POST", body: "{}" });
  const r = await paypal(env, `/v2/checkout/orders/${id}`);
  if (!r.ok) return { pagado: false };
  const o = await r.json();
  const u = o.purchase_units?.[0];
  const cobro = u?.payments?.captures?.[0];
  if (o.status !== "COMPLETED" || cobro?.status !== "COMPLETED") return { pagado: false };
  const a = u.shipping.address;
  return { pagado: true, ticket: {
    folio: `PP-${cobro.id}`, fecha: cobro.create_time, medio: "PayPal", total: Number(cobro.amount.value),
    articulos: u.items.map((i) => ({ nombre: i.name, n: Number(i.quantity), precio: Number(i.unit_amount.value) })),
    cliente: {
      nombre: u.shipping.name.full_name, tel: u.custom_id, calle: a.address_line_1, colonia: a.address_line_2,
      cp: a.postal_code, ciudad: a.admin_area_2, estado: a.admin_area_1,
    },
  } };
}

export default {
  async fetch(req, env) {
    const cors = {
      "Access-Control-Allow-Origin": new URL(env.TIENDA_URL).origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
    const responder = (datos, status = 200) => Response.json(datos, { status, headers: cors });
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (req.method !== "POST") return responder({ error: "Método no permitido" }, 405);

    let datos, pedido;
    try {
      datos = await req.json();
      if (!["mp", "paypal"].includes(datos.medio)) throw new Error();
      if (datos.accion === "crear") pedido = await leerPedido(datos, env);
      else if (datos.accion !== "confirmar") throw new Error();
    } catch {
      return responder({ error: "Solicitud no válida" }, 400);
    }
    try {
      return responder(pedido
        ? await crear(env, datos.medio, pedido)
        : await confirmar(env, datos.medio, String(datos.id), String(datos.ref || "")));
    } catch (e) {
      console.error("PAGO FALLÓ:", e.message);  // se ve en Railway > Deployments > Logs
      return responder({ error: "No se pudo completar con el proveedor de pago" }, 502);
    }
  },
};
