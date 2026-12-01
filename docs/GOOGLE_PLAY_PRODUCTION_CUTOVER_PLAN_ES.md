# Google Play Billing — plan de corte de Production

**Estado:** `PRE_DEPLOYMENT_GO` — preparación aprobada; falta la autorización única del propietario para ejecutar el corte.
**Estado runtime:** `PRODUCTION_GO` aún no alcanzado; requiere despliegue, configuración y validación exitosa.
**Proyecto Supabase:** `xzgyvydmoejtshfxjybi` (`autumn-reader`). **Paquete:** `app.autumnreader.reader`.
**Alcance:** runtime Supabase, cron, Pub/Sub/RTDN y verificaciones. El AAB 5012 se valida contra la evidencia aprobada; este plan no publica la app ni cambia la pista de Play.

## Orden exacto de ejecución

### 0. Gate y registro antes de escribir

1. Confirmar en la ventana de cambio la autorización explícita para ejecutar este plan completo.
2. Confirmar el proyecto por ref `xzgyvydmoejtshfxjybi`, región/organización correcta, sesión Supabase autenticada y ausencia de comandos `db push` o aplicación de migraciones. Production conserva 39 migraciones; no se repiten.
3. Tomar un snapshot de solo lectura de catálogo, cuotas, suscripciones, compras y grants. Guardarlo con fecha y compararlo al final. Usar sólo agregados y hashes locales; no exportar tokens de compra.
4. Verificar la evidencia ya aprobada del AAB 5012 (paquete, versionCode, firma, Billing, ausencia de hooks de Staging y Native TTS). No recompilar, volver a auditar ni publicar el AAB.

### 1. Seis secretos Edge y Vault

Cargar en Supabase Production estos seis nombres, sin imprimir valores:

- `PLAY_BILLING_SERVICE_ACCOUNT_EMAIL` — `autumn-play-billing-production@autumn-reader.iam.gserviceaccount.com`.
- `PLAY_BILLING_SERVICE_ACCOUNT_PRIVATE_KEY` — PEM descifrada en memoria desde DPAPI por el usuario Windows autorizado; codificar saltos como `\n`, que el runtime normaliza. Nunca usar el JSON fuente eliminado.
- `PLAY_BILLING_ENCRYPTION_KEY` — valor de 32 bytes codificado en Base64, desde el archivo DPAPI existente.
- `PLAY_BILLING_PUBSUB_AUDIENCE` — `https://xzgyvydmoejtshfxjybi.supabase.co/functions/v1/google-play-notifications`.
- `PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT` — `autumn-play-push-production@autumn-reader.iam.gserviceaccount.com` (identidad ya configurada en `autumn-play-rtdn-production-push`; comprobar que no haya cambiado).
- `PLAY_BILLING_RECONCILE_SECRET` — valor aleatorio independiente desde el archivo DPAPI existente.

Procedimiento ejecutado: Supabase Management API `POST /v1/projects/xzgyvydmoejtshfxjybi/secrets` con los seis pares `{name,value}` en memoria (token leído de Windows Credential Manager; payload/valores no impresos ni guardados en archivo). Response HTTP 201; después se verificaron sólo los nombres. Para Vault, `vault.create_secret` recibió el bearer desde stdin de `psql` sin incluirlo en argumentos, logs propios o archivo temporal. No se cambió ni exportó `SUPABASE_SECRET_KEYS.default` ni se usó `service_role` como fallback.

Guardar el mismo valor de reconciliación en Supabase Vault como `google-play-reconcile-secret` por el mecanismo seguro de Dashboard/Vault, sin literal de secreto en SQL o migración. Verificar sólo el nombre en `vault.decrypted_secrets`, nunca seleccionar ni mostrar el valor.

### 2. Despliegue de las cuatro Edge Functions

Desplegar sólo estas funciones, explícitamente al ref Production y en este orden, sin `--no-verify-jwt` global ni `db push`:

```powershell
npx supabase@3.4.0 functions deploy google-play-register-account --project-ref xzgyvydmoejtshfxjybi
npx supabase@3.4.0 functions deploy google-play-verify-purchase --project-ref xzgyvydmoejtshfxjybi
npx supabase@3.4.0 functions deploy google-play-notifications --project-ref xzgyvydmoejtshfxjybi
npx supabase@3.4.0 functions deploy google-play-reconcile --project-ref xzgyvydmoejtshfxjybi
```

Las cuatro declaran `verify_jwt=false` deliberadamente; cada handler impone su autenticación propia (sesión Supabase, OIDC Pub/Sub o bearer dedicado). Confirmar los cuatro nombres desplegados y estado Healthy en Dashboard/CLI. No tocar ninguna función Paddle/Lemon Squeezy.

### 3. Autenticación y endpoints

URL base: `https://xzgyvydmoejtshfxjybi.supabase.co/functions/v1/`.

- `google-play-register-account`: `POST` sin sesión → `401`; con sesión de una cuenta operativa de prueba → `200` y `obfuscatedAccountId` no vacío. No registrar PII.
- `google-play-verify-purchase`: sin sesión → `401`; token sintético aleatorio de forma válida pero inexistente, con sesión → rechazo `400/404` de token inválido/no encontrado o `503` sólo si Publisher no está accesible. Confirmar que no se creó suscripción/grant. No reutilizar tokens ajenos ni hacer compra real.
- `google-play-notifications`: sin OIDC o con token/audience incorrectos → `401`. No enviar payload RTDN de compra sintético como si fuera real.
- `google-play-reconcile`: sin bearer → `401`; método distinto de `POST` → `405`. Con bearer correcto, ejecutar una sola pasada controlada después de tomar el snapshot de grants; esperar `200`, `deferred=0` y logs sin tokens/PII. La operación consulta Publisher y puede corregir registros existentes.

### 4. Cron cada 15 minutos

Después de validar una pasada manual, registrar en SQL Editor (no como migración) el job `google-play-reconcile-15m` con schedule `*/15 * * * *`. No modificar ni reemplazar el cron de Paddle. SQL del job:

```sql
select cron.schedule(
  'google-play-reconcile-15m',
  '*/15 * * * *',
  $job$
    select net.http_post(
      url := 'https://xzgyvydmoejtshfxjybi.supabase.co/functions/v1/google-play-reconcile',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || secret.decrypted_secret
      ),
      body := '{}'::jsonb
    )
    from vault.decrypted_secrets as secret
    where secret.name = 'google-play-reconcile-secret'
      and secret.decrypted_secret <> '';
  $job$
);
```

Si el nombre ya existe, detenerse y revisar; no crear duplicado. Verificar `cron.job` sólo por `jobname`, `schedule`, `active`; inspeccionar `cron.job_run_details` por status/HTTP status sin mostrar headers.

### 5. RTDN y OIDC

1. Antes del cambio, confirmar que `autumn-play-rtdn-production-push` usa HTTPS endpoint igual a la URL `google-play-notifications`, audiencia igual a `PLAY_BILLING_PUBSUB_AUDIENCE`, y OIDC `autumn-play-push-production@autumn-reader.iam.gserviceaccount.com`. Usar el topic Production ya creado en el proyecto Cloud `autumn-reader`; confirmar su resource path exacto en Console antes de cambiar Play Console, no crear ni renombrar uno. Confirmar que el service agent Pub/Sub tiene permiso mínimo para firmar ID tokens sobre esa identidad y que la identidad tiene acceso de invocación al endpoint.
2. Cuando los cuatro endpoints, secretos y prueba negativa estén listos, cambiar en Play Console el único topic RTDN de la app al topic Production ya preparado. No crear otro topic ni usar Staging.
3. Enviar `Send test message` desde Play Console. Esperar HTTP 2xx, respuesta `{"received":true,"test":true}`, entrega exitosa en Pub/Sub y logs sin secretos. Este mensaje de prueba no representa una compra.
4. Si OIDC falla, no apuntar Production al topic Staging: corregir el binding/audience o mantener mensajes en retry y reconciliar después.

### 6. Integridad comercial y derechos

Capturar antes y después, en lectura de sólo datos, los resultados de estas consultas y comparar las filas preexistentes:

```sql
select code, available, tier_code, purchase_type, price_usd_cents
from private.commercial_offers order by code;
select code, cloud_bytes, max_devices, advanced_themes, advanced_stats,
       sync_enabled, offline_enabled, notes_and_highlights_enabled
from private.access_tiers where code in ('free','premium') order by code;
select code, monthly_usd_cents, annual_usd_cents, lifetime_usd_cents,
       cloud_bytes, max_devices
from private.plan_catalog where code in ('free','premium') order by code;
select provider, status, count(*) from private.subscriptions group by 1,2 order by 1,2;
select provider, status, count(*) from private.purchases group by 1,2 order by 1,2;
select coalesce(s.provider,p.provider,'manual') provider, g.source_type, g.status, count(*)
from private.access_grants g
left join private.subscriptions s on s.id=g.subscription_id
left join private.purchases p on p.id=g.purchase_id
group by 1,2,3 order by 1,2,3;
```

Criterios invariantes: Free = 500.000.000 bytes y 2 dispositivos; Premium = 10.000.000.000 bytes y dispositivos ilimitados; ofertas existentes y cuotas sin cambios; Lifetime sigue no disponible para nuevas ventas, sus compras/grants históricos permanecen; Paddle subscriptions, purchases, grants y webhooks no cambian; cada grant previo sigue presente y efectivo; no hay nuevos duplicados. Toda diferencia debe explicarse antes de cerrar.

### 7. Validación AAB 5012 y comprobación de runtime

Usar únicamente la validación ya aprobada: `D:\autumn-reader-builds\android\production\0.5.0\AutumnReader-0.5.0-Android-Production-5012-20261130T000952Z.aab`, SHA-256 `AB2F39E8A904E66BABDC5D7D51D66E504B0EF3917A517D74EB620FD6564668A4`, paquete `app.autumnreader.reader`, versionCode 5012. La evidencia aprobada confirma firma/certificado, Billing y permiso, ausencia de hooks Staging y secretos, y Native TTS. En el corte basta comparar la identidad/hash registrado; si cambió, detenerse y solicitar revisión separada. No recompilar, repetir la auditoría, subir ni publicar el AAB en Play Console en este cambio.

### 8. Criterios de aceptación y observación

`PRODUCTION_GO` sólo cuando:

- Cuatro Edge Functions están Healthy y los secretos aparecen por nombre, sin revelar valores.
- Pruebas de rechazo y sesión de usuario dan los códigos esperados; verificación Publisher responde al token inexistente como no encontrado (sin grant).
- Pub/Sub OIDC `Send test message` llega a 2xx y Play Console/Cloud muestran entrega exitosa.
- Cron está activo una sola vez cada 15 min y una ejecución termina sin error/deferred.
- Diff comercial/grants conserva los invariantes anteriores; no hay efectos en Paddle.
- Logs y métricas durante al menos un intervalo de cron no muestran 5xx, OIDC rejects, duplicados ni retries persistentes.

No declarar `PRODUCTION_GO` sólo por desplegar funciones o porque el test OIDC haya sido aceptado.

## Rollback

Activar rollback ante cualquier secreto equivocado/expuesto, fallo OIDC persistente, error 5xx repetido, reconciliación con `deferred>0` sin causa transitoria, diferencia inexplicada en Paddle/Lifetime/cuotas/grants, o cualquier grant duplicado/injustificado.

1. Desactivar sólo `google-play-reconcile-15m` con `select cron.unschedule(jobid) from cron.job where jobname='google-play-reconcile-15m';`. No tocar el cron `paddle-reconcile-live-hourly`.
2. Mantener los registros de facturación/grants y el topic Production. No borrar grants, compras o historial; no cancelar suscripciones; no revertir ni repetir migraciones. Los mensajes RTDN se dejan en retry y se corrige forward/reconcilia después. Nunca redirigir eventos de Production a Staging.
3. Si la integración necesita quedar inactiva, mantener el topic y la suscripción Pub/Sub reteniendo/reintentando mensajes mientras se deshabilita temporalmente el consumo según el procedimiento operativo de Cloud. No eliminar el topic/subscription ni confirmar mensajes fallidos.
4. Las funciones se retiran sólo si hay un incidente de seguridad que lo exige; preferir corregir y redesplegar el handler. En tal caso detener primero el cron, preservar cola RTDN y secretos DPAPI locales, retirar exclusivamente las cuatro funciones Google Play y secretos `PLAY_BILLING_*` recién agregados, y no modificar secretos/funciones Paddle.
5. No cambiar de vuelta el topic a Staging. Si fuera indispensable restaurar el valor previo de Play Console, comprobar que sea un destino Production seguro; si el valor previo es Staging, mantener el topic Production y recuperar eventos vía retry + reconciliación.
6. Repetir snapshot read-only de catálogo, cuotas, Paddle, grants y suscripciones; investigar cualquier diferencia antes de reactivar tráfico. `PRODUCTION_GO` vuelve a no alcanzado hasta que los criterios de aceptación pasen.

La reversión no borra transacciones legítimas ni retira derechos válidos. El rollback del backend no equivale a reembolso/cancelación de compras.
## Resultado del corte y validación final — 2026-12-01 20:03 UTC

- El smoke autenticado de Publisher detectó que un token sintético inexistente produce HTTP 400 en Android Publisher. Se corrigió `google-play-verify-purchase` para clasificar 400/404/410 como token no encontrado, registrando sólo el status numérico en casos inesperados. La función fue redesplegada en Production. El smoke posterior devolvió HTTP 404 `play_purchase_not_found`; el usuario temporal fue eliminado, no se creó compra ni grant.
- El propietario confirmó el cambio RTDN en Play Console. El test enviado desde Play Console llegó a `google-play-notifications` con HTTP 200 el 2026-12-01 20:02:52.313 UTC. El endpoint conserva OIDC en `autumn-play-rtdn-production-push` con service account/audience Production. El test sintético directo anterior se considera evidencia separada.
- La invocación de reconciliación posterior al despliegue respondió HTTP 200 a las 20:00:03.249 UTC. La ejecución cron anterior había sido exitosa; el trabajo Google Play permanece cada 15 minutos. Cron Paddle no fue modificado.
- Baseline/post Production permanecen comparables: 39 migraciones, catálogo y ofertas, cuotas, Paddle subscriptions/purchases/grants y grants no Google sin cambios. Cuotas: Free 500.000.000 bytes/2 dispositivos; Premium 10.000.000.000 bytes/ilimitados.
- **Estado: `PRODUCTION_GO`.** Los secretos, cuatro Edge Functions, Vault, cron, verificación de sesión/OIDC, Publisher y test Play Console están preparados y validados. No se hizo compra real, no hubo cobros y el AAB 5012 no se publicó.
- Validación focalizada del cambio: `npx --yes deno test --allow-env --allow-net=jsr.io:443 supabase/functions/google-play-verify-purchase/handler_test.ts` — 1 passed, 0 failed. Incluye rechazo del token Publisher HTTP 400 como HTTP 404, confirma que no se invoca el RPC de grants, y conserva los casos mensuales/anuales, acknowledgment, pending, cuenta vinculada, duplicados y fallo transitorio. El manifiesto contiene SHA-256 actualizado para el helper y el test.
## Cierre del build Android — estado al 2026-12-01

- El AAB 5012 fue estructuralmente inspeccionado: paquete/Billing/versionCode correctos, Native TTS presente y sin permisos de claves privadas, Supabase secret key, runtimes TTS alternativos ni hook de Staging. Su procedencia lo vincula a Production, pero proviene de `a5f8a581` con 99 cambios locales y no representa el `develop` integrado actual (`af2119f`).
- La compilación definitiva requiere versionCode 5013. Se detectó y corrigió el empaquetador incompleto (faltaban sus scripts de preparación Android e inspección); se añadieron comprobaciones de disponibilidad y un rechazo explícito de hooks de pruebas. El preflight seguro de credenciales/entorno pasó antes de la reparación; volverá a ejecutarse previo a compilar.
- Tests sobre develop: Vitest 173/173; Deno backend 64/64; `deno check` pasó; Playwright auth/Paddle 19 passed, 3 skipped, 0 failed; build TypeScript/Vite pasó con advertencia de chunks grandes.
- Pendiente de este cierre: compilar AAB 5013 firmado con la misma clave de carga, verificar su firma/certificado, Production project ref, permisos Billing, Native TTS, ausencia de hooks/credenciales y registrar ruta/hash. La distribución seguirá manual; no se subirá a Play Console desde este agente.
## AAB definitivo y prueba interna pendiente — 2026-12-01

- El AAB 5012 fue sustituido: su procedencia era del commit `a5f8a5817f6d4bcf5378d84120cdd6098cfe6bac` y árbol modificado de 99 archivos, anterior al `develop` integrado. El código actual sí integra autenticación y Paddle/Play; `feature/paddle-live` permanece como línea separada y no se mezcló en el backend Production validado. No hay referencias funcionales Lemon Squeezy en gestión de suscripciones Android.
- AAB final: `D:\autumn-reader\local-builds\AutumnReader-0.5.0-Android-Production-5013-20261201T210302Z.aab`; 0.5.0 / versionCode 5013; 11.527.726 bytes; SHA-256 `6DA925CD2F50C7C9CF85B936CEBF234470782E7D9CE29F94D6864714A2CD2638`. Procedencia: commit limpio `274bdf84b4507155f20330572ff263bf9f99a6be`, tree SHA-256 `B1B9C922B84E629974EB558E01ECC88426C29DC0D260FFC4A5AD7E249AEC4199`, Supabase Production `xzgyvydmoejtshfxjybi`.
- Inspección del bundle: paquete `app.autumnreader.reader`; permiso Billing y bridge Google Play incluidos; Production URL y publishable key presentes, Staging ausente; no hay clave privada ni `sb_secret_`, hook de Staging, Sherpa/Piper/Kokoro/ONNX. Native Android TTS está presente. `jarsigner` PASS; certificado coincide con AAB 5012 y nueva clave de carga, SHA-256 `C73303293971DEC020CE79366BE5B8407F037A802A1CB01ED6FACDE61E11DE76`.
- Regresiones: Vitest 31 archivos/173 pruebas; backend Deno 64; `deno check` backend; Playwright autenticación/Paddle 19 aprobadas, 3 omitidas por plataforma; `npm run build` pasó con advertencia de chunks grandes. Android Release build final pasó. No hubo pruebas fallidas.
- Los cambios quedaron en Git local `develop`: `2f894f1` y `274bdf8`; no se hizo push. Árbol limpio después del commit del código.
- No se subió ni publicó el AAB. Para la última prueba, el titular debe cargar manualmente el archivo exacto a la pista Internal testing, mantenerlo sin promover a producción, confirmar/añadir la cuenta en License Testing, aceptar el enlace de tester e instalarlo desde Play Store. En Android, iniciar sesión con la misma cuenta Autumn Reader que se usará en Windows y realizar sólo una compra mensual con una tarjeta de prueba de Google Play. Después se verificará el mismo entitlement Premium y grant único en Supabase, Android y Windows. No usar método de pago personal; la compra real queda pendiente hasta esa intervención.