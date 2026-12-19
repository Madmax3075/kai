# Kai: tienda y panel

Tienda en `/`, panel en `/panel/`. Un solo servidor Node, sin dependencias.

## 1. Subir a GitHub
1. En https://github.com/new crea un repositorio llamado `kai` (puede ser privado).
2. Toca **uploading an existing file** y arrastra **el contenido** de esta carpeta (server.js, package.json, lib, public, seed...), no la carpeta completa.
3. Toca **Commit changes**. `server.js` y `package.json` deben quedar en la raíz.

## 2. Publicar en Railway
1. En https://railway.com inicia sesión con GitHub.
2. **New Project > Deploy from GitHub repo** y elige `kai`.
3. Crea un volumen: clic derecho en el lienzo (o Ctrl+K) > **Volume**, conéctalo al servicio y pon como *Mount path* `/data`. Sin volumen se pierden productos, fotos y tareas al actualizar.
4. En el servicio: **Settings > Networking > Generate Domain**. Copia la dirección, por ejemplo `https://kai-production.up.railway.app`.
5. Abre la dirección: debe salir la tienda. Si cambiaste algo y no se refleja, usa **Deploy / Redeploy**.

## 3. Conectar Discord
1. En https://discord.com/developers/applications toca **New Application** y ponle Kai.
2. En **OAuth2** copia el **Client ID**.
3. En **OAuth2 > Redirects** agrega exactamente tu dirección con `/panel/` al final, por ejemplo `https://kai-production.up.railway.app/panel/`. Guarda.
4. En Discord activa **Ajustes > Avanzado > Modo desarrollador**. Clic derecho en tu nombre > **Copiar ID de usuario**.
5. En Railway > servicio > **Variables** agrega `DISCORD_CLIENT_ID` y `DISCORD_ADMINS` (tu ID). Aplica los cambios.
6. Entra a `/panel/` y toca **Iniciar sesión con Discord**.

### Roles de tu servidor
1. En la misma aplicación entra a **Bot > Reset Token** y copia el token.
2. En **OAuth2 > URL Generator** marca solo `bot`, abre la URL generada y agrega el bot a tu servidor.
3. Clic derecho en tu servidor > **Copiar ID del servidor**. En Ajustes del servidor > Roles, clic derecho en cada rol > **Copiar ID del rol**.
4. En Railway agrega `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_ROLES_ADMIN` y `DISCORD_ROLES_EQUIPO`.
5. Cierra sesión en el panel y vuelve a entrar.

Varios IDs se separan con comas.

## 4. Pagos
- **Mercado Pago:** en https://www.mercadopago.com.mx/developers crea una aplicación (Checkout Pro) y agrega `MP_ACCESS_TOKEN` (primero el de prueba).
- **PayPal:** en https://developer.paypal.com crea una app y agrega `PAYPAL_CLIENT_ID` y `PAYPAL_SECRET`. Para cobrar de verdad usa las claves Live y `PAYPAL_MODE=live`.

Mientras no haya claves, la tienda solo ofrece pedir por WhatsApp. Antes de entregar un pedido, confirma el pago en tu cuenta. El envío no está incluido en el total.

## 5. Dominio propio (opcional)
En **Settings > Networking > Custom Domain** agrega tu dominio y crea en tu proveedor los registros DNS que muestre Railway. Después agrega la variable `PUBLIC_URL` (por ejemplo `https://tudominio.com`) y el nuevo `/panel/` en los Redirects de Discord.

## Importante
- Nunca subas tokens ni claves a GitHub ni los compartas en un chat. Van solo en **Variables** de Railway.
- Los productos publicados viven en el volumen. `seed/datos.json` solo se usa la primera vez.
