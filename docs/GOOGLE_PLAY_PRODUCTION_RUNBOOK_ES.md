# Runbook de Google Play Billing para Production

Estado de preparación: documentación local solamente. No se ejecutaron cambios de Production, Google Cloud ni Paddle al preparar este runbook. La configuración existente observada está resumida en [GOOGLE_PLAY_PRODUCTION_STATUS_2026-11-30.md](GOOGLE_PLAY_PRODUCTION_STATUS_2026-11-30.md).

## Estado que ya está verificado

- El paquete es `app.autumnreader.reader`; el AAB 5011 contiene Billing y se utilizó en una compra de prueba de Staging.
- En Staging se confirmó la recuperación del cliente tras la interrupción de red mediante un POST `200` a `google-play-verify-purchase`, correlacionado por hora con el mismo token fingerprint actualizado en el servidor. La compra está acknowledged y tiene exactamente una grant efectiva. El hook de diagnóstico no emitió los marcadores previstos; no se atribuye el PASS a esos marcadores.
- Production ya tiene 39 migraciones hasta `202611290001`. No repetirlas ni ejecutar `supabase db push`.
- Las ofertas de catálogo y las cuotas ya constan preparadas en Production. No se debe volver a actualizar el catálogo ni tocar derechos Paddle.
- Estado vigente: `PRE_DEPLOYMENT_GO` (preparación satisfecha; autorización pendiente). `PRODUCTION_GO` requiere desplegar/configurar y validar el runtime. El plan exacto y rollback están en [GOOGLE_PLAY_PRODUCTION_CUTOVER_PLAN_ES.md](GOOGLE_PLAY_PRODUCTION_CUTOVER_PLAN_ES.md).

## Play Console: configurar Autumn Pro

1. **Perfil de pagos/comerciante.** En Play Console abre `Configuración > Cuenta de desarrollador > Configuración de monetización > Perfil de pagos` (los rótulos pueden variar con el idioma o la interfaz multientidad). Confirma que el perfil correcto esté vinculado, que la cuenta de comerciante esté habilitada y que las verificaciones de identidad, domicilio, impuestos y método de pago estén completas. El titular de la cuenta administra el método de pago. No envíes datos bancarios por chat.
2. **Habilitar las funciones de Billing.** Google indica que se debe publicar una versión de la app que incluya Google Play Billing Library antes de habilitar las funciones de facturación de Play Console. El AAB 5011 subido a prueba interna ya contiene esa integración y la compra real de prueba en Staging confirmó que Play Billing funciona para el paquete. Si `Monetiza con Play > Comenzar` vuelve al Dashboard, revisa ahí las tareas pendientes de configuración, la publicación/estado del track, el acceso de usuario y el perfil de pagos. La documentación no identifica una causa única para ese bucle de redirección; por tanto, no se puede concluir que sea el permiso `BILLING`, un borrador o el período de 14 días sin ver el mensaje concreto de Console.
3. **Crear una sola suscripción.** Ve a `Monetiza con Play > Productos > Suscripciones > Crear suscripción`. Usa Product ID `autumn_pro` y un nombre visible como `Autumn Pro`. `autumn_pro` cumple las reglas documentadas de ID (minúscula inicial, `_` permitido, menos de 40 caracteres). No crees productos separados para mensual y anual.
4. **Crear el plan mensual.** En la ficha de `autumn_pro`, pulsa `Agregar plan base`; ID `monthly` (válido: minúsculas, empieza por letra), tipo **renovación automática**, período **1 mes** (`P1M`). Configura el precio de referencia de USD 3,99 y guarda.
5. **Crear el plan anual.** Agrega otro plan base dentro del mismo producto: ID `annual`, tipo **renovación automática**, período **1 año** (`P1Y`), precio de referencia USD 34,99. Los derechos de ambos planes deben ser iguales. No configures un nivel Premium adicional ni un plan prepago.
6. **Precios y regiones.** Elige las regiones de disponibilidad y define el precio base USD para cada plan. Play genera precios localizados para las monedas/regiones disponibles y gestiona los impuestos que correspondan según sus opciones de configuración. Verifica el precio final por región en la tabla de precios de Console. La app debe presentar el `ProductDetails`/`PricingPhase` localizado que entrega Play; nunca debe mostrar el USD de referencia como si fuera necesariamente el precio cobrado.
7. **Activar los planes.** Guarda cada plan y pulsa **Activar** en `monthly` y `annual`; después verifica que la suscripción y ambos planes indiquen estado activo. Los IDs de planes base no pueden cambiarse ni reutilizarse una vez activados. No actives ofertas de prueba salvo que se decida y documente una promoción aparte.
8. **Verificar ahorro localizado.** Compara, en la misma moneda y usando `priceAmountMicros`, `12 × precio mensual` con el precio anual. Muestra el porcentaje como `100 × (1 − anual/(12 × mensual))`, redondeado para presentación. Con los precios USD de referencia es aproximadamente **26,9 %** (USD 47,88 frente a USD 34,99); el porcentaje mostrado en la app se calcula con los precios de Play localizados, no con esos valores USD fijos.
9. **Verificadores de licencias.** Ve a `Configuración > Prueba de licencia` (también puede figurar bajo `Configuración de monetización`). Agrega la cuenta Google que está activa en Play Store en el teléfono y guarda. Mantén esa cuenta habilitada como tester del track interno. La cuenta del desarrollador también figura como tester de licencia según la documentación de Google.
10. **Compras de prueba.** Usa el enlace de participación del track interno y deja que la Play Store instale la versión desde Play; verifica paquete y versión. Para las compras, elige una forma de pago de prueba que muestre Play Store para license testers (por ejemplo, tarjeta de prueba que siempre aprueba). No uses una tarjeta real. Google exige que el producto de suscripción esté publicado para probarlo; no hace falta esperar a que se complete una pista cerrada de 14 días para probar la facturación en una pista interna.
11. **Administrar la suscripción.** En el teléfono abre Play Store > perfil > `Pagos y suscripciones > Suscripciones`; allí se administran cancelación, cambio de plan y forma de pago. En Autumn Reader, el botón **Administrar suscripción** debe abrir el centro de suscripciones de Google Play. Cancelar la renovación mantiene los derechos hasta el fin del período informado por Google; no se debe revocar el grant al recibir sólo una cancelación.

### Sobre el redireccionamiento de «Monetiza con Play»

La guía vigente de Google indica como prerequisito publicar una versión que contenga Play Billing Library para habilitar las funciones comerciales de Console; también aclara que el test interno se puede iniciar antes de completar todo el setup. La regla de **12 testers durante 14 días** se refiere a cuentas personales creadas después del 13 de noviembre de 2023 que solicitan acceso a Production, no a compras de prueba en la pista interna. En este caso, el AAB 5011 con el que se completó la compra Staging y la compra mensual verifican que Billing Library, paquete y producto ya funcionan. Si el botón sigue redirigiendo, la causa concreta debe determinarse revisando las tareas pendientes del Dashboard, el perfil de pagos y los permisos de Console; Google no documenta ese síntoma como diagnóstico inequívoco.

## Google Cloud y Supabase Production

1. **Proyecto Cloud.** Selecciona el proyecto Production ya inventariado en el reporte de estado. No crees otro proyecto, no uses el proyecto Staging y no actives credenciales Production para hacer una prueba local. Confirma el proyecto por su ID, no sólo por su nombre visible.
2. **APIs.** Confirma `Google Play Android Developer API` (`androidpublisher.googleapis.com`) y `Cloud Pub/Sub API` habilitadas en ese proyecto. No es necesario vincular una cuenta de servicio a una clave descargada si hay un mecanismo más seguro de credenciales disponible, pero el runtime actual de Supabase espera el email y la clave privada PEM en sus secretos.
3. **Cuenta de servicio Publisher.** Reutiliza la cuenta ya preparada si corresponde al proyecto correcto; de lo contrario, crearla requiere autorización operativa. En Play Console, invítala en `Usuarios y permisos` y otorga sólo los permisos documentados para Billing: **Ver datos financieros, pedidos y respuestas de encuestas de cancelación** y **Administrar pedidos y suscripciones**. No le otorgues Owner, Admin ni Editor de Google Cloud. La respuesta `403 userInsufficientPermission` al endpoint Publisher significa que este gate sigue cerrado.
4. **Tema Pub/Sub.** Se observó el topic Production existente. Verifica que el principal `google-play-developer-notifications@system.gserviceaccount.com` tenga `Pub/Sub Publisher` en ese topic. No crees un topic paralelo ni modifiques permisos hasta haber revisado el IAM actual.
5. **Suscripción push autenticada.** La suscripción Production inventariada usa una cuenta de servicio de usuario y OIDC. Verifica endpoint exacto, audiencia exacta, email del emisor y entrega HTTPS. El service agent `service-{PROJECT_NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com` debe tener permiso para emitir ID tokens sobre la cuenta asociada; Google documenta `roles/iam.serviceAccountTokenCreator` como opción (el rol OpenID Token Creator más restringido sirve cuando sólo se necesitan ID tokens). La persona que edita la push subscription también necesita `iam.serviceAccounts.actAs` en esa cuenta. No asignes roles amplios a nivel de proyecto si se puede limitar a la cuenta/tema.
6. **RTDN de la app.** En `Monetiza > Configuración de monetización > Notificaciones de desarrollador en tiempo real`, la app acepta un topic por configuración. La última lectura indicó que Play Console sigue enviando a Staging. No cambies el topic hasta que el endpoint Production esté desplegado, tenga secretos configurados, haya pasado su prueba OIDC y exista una ventana coordinada: el cambio deja de enviar las notificaciones de este paquete a Staging.
7. **Secretos de Supabase.** El runtime Google Play requiere estos nombres, sólo en los secretos de Production y nunca en APK, frontend, repositorio o chat:
   - `PLAY_BILLING_SERVICE_ACCOUNT_EMAIL`
   - `PLAY_BILLING_SERVICE_ACCOUNT_PRIVATE_KEY`
   - `PLAY_BILLING_ENCRYPTION_KEY` (32 bytes aleatorios codificados en Base64)
   - `PLAY_BILLING_PUBSUB_AUDIENCE` (la audiencia exacta esperada por la Edge Function)
   - `PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT` (email OIDC esperado)
   - `PLAY_BILLING_RECONCILE_SECRET` (secreto aleatorio independiente para el cron)

   Las funciones usan `SUPABASE_SECRET_KEYS.default` mediante el helper de clave nueva del runtime; no agregues ni recuperes `service_role` para hacerlas funcionar. Carga valores directamente desde el almacén seguro acordado. No pegues el PEM ni otros secretos en una conversación.
8. **Edge Functions y cron.** El paquete local preparado consta de `google-play-register-account`, `google-play-verify-purchase`, `google-play-notifications` y `google-play-reconcile`. Configuración `verify_jwt=false` es intencional: cada handler verifica sesión de usuario, OIDC o secreto del cron. Despliega las cuatro juntas y luego crea el cron de reconciliación cada 15 minutos usando su secreto desde Vault. Son escrituras Production y requieren autorización explícita; no ejecutar `db push` ni aplicar ninguna de las 39 migraciones existentes.
9. **Pruebas de comunicación tras autorización.** Validar de forma separada: (a) verificación Publisher con una compra de prueba de licencia; (b) RTDN con `Send test message` de Play Console, comprobando OIDC, recepción y consulta a Publisher; (c) deduplicación y reintento Pub/Sub; (d) una ejecución del cron y sus logs; (e) rechazo de requests sin sesión/secreto correcto. No enviar compras reales ni simular que un test message contiene una compra real.
10. **Respaldo y reconciliación.** El backup cifrado actual y su restore aislado ya pasaron integridad/extensiones y se consideran válidos para este corte; no generar otro innecesariamente. Antes/después de las escrituras autorizadas, guardar snapshots read-only de grants, subscriptions, Paddle, catálogo y cuotas; el plan de corte define las consultas e invariantes.
11. **Cierre entre plataformas.** Después de validar una compra de licencia, iniciar sesión con el mismo usuario en Windows y consultar `get_user_entitlements()`. Confirmar el mismo tier y cuota de 10 GB; comprobar que una grant válida de otro proveedor/Lifetime permanezca efectiva si una suscripción Google Play vence.

## Cálculo de ahorro y pruebas

- USD: `12 × 3,99 = 47,88`; `47,88 − 34,99 = 12,89`; `12,89 / 47,88 = 26,9 %`.
- Sólo el entorno de licencia de Google Play se considera compra de prueba. Una compra normal de Play es real aunque se haya iniciado desde un track de prueba si la cuenta no es tester de licencia.
- No repitas migraciones. No canceles Lemon Squeezy, Paddle o suscripciones reales. La cancelación de la auto-renovación de una compra de licencia, si se requiere para detener las renovaciones aceleradas del tester, debe hacerse desde el centro de suscripciones y sólo con indicación del propietario.

## Estados del gate Production

- `PRE_DEPLOYMENT_GO`: prerrequisitos locales aprobados, con autorización del corte pendiente. La ausencia de runtime desplegado no bloquea este estado.
- `PRODUCTION_GO`: sólo después de que funciones, secretos, cron y RTDN estén desplegados/configurados y las validaciones pasen.
- Las escrituras Production (secretos, despliegue, cron y cambio RTDN) requieren la única autorización explícita del propietario.
- Plan de ejecución/rollback: [GOOGLE_PLAY_PRODUCTION_CUTOVER_PLAN_ES.md](GOOGLE_PLAY_PRODUCTION_CUTOVER_PLAN_ES.md). No repetir migraciones ni modificar Paddle.

## Referencias oficiales consultadas

- [Getting ready — Play Billing](https://developer.android.com/google/play/billing/getting-ready)
- [Create and manage subscriptions — Play Console Help](https://support.google.com/googleplay/android-developer/answer/140504)
- [Test Play Billing Library integration](https://developer.android.com/google/play/billing/test)
- [Test in-app billing and subscriptions with application licensing](https://support.google.com/googleplay/android-developer/answer/6062777)
- [Internal, closed, and open testing](https://support.google.com/googleplay/android-developer/answer/9845334)
- [Testing requirements for new personal developer accounts](https://support.google.com/googleplay/android-developer/answer/14151465)
- [Google Play Developer API: getting started](https://developers.google.com/android-publisher/getting_started)
- [RTDN reference](https://developer.android.com/google/play/billing/rtdn-reference)
- [Create push subscriptions — Cloud Pub/Sub](https://docs.cloud.google.com/pubsub/docs/create-push-subscription)
- [Authenticate push subscriptions — Cloud Pub/Sub](https://docs.cloud.google.com/pubsub/docs/authenticate-push-subscriptions)

### Addendum 2026-12-01 16:05 UTC — Estado observado, sin cambios remotos

El producto `autumn_pro` y sus planes `monthly`/`annual` ya fueron configurados anteriormente. Esta guía es solo de verificación para este estado: inspeccionar los IDs, períodos `P1M`/`P1Y`, precios de referencia y estado activo; no recrear, editar ni activar nuevamente los recursos existentes. La lectura Android Publisher sigue bloqueada por HTTP 403 con la identidad local, por lo que el estado actual de Console debe confirmarse allí por el titular.

El topic RTDN de Production y su push autenticado están preparados en Google Cloud, pero no se debe cambiar la configuración RTDN de Play Console hasta después del despliegue autorizado de las cuatro funciones, la carga de secretos y la prueba de entrega OIDC. La configuración de Play Console es un único destino por app; al cambiarlo, Staging deja de recibir los eventos nuevos.

## Estado vigente — 2026-12-01 17:41 UTC

El acceso Publisher de solo lectura y el catálogo `autumn_pro` están verificados; ambos planes están activos. La clave está protegida con DPAPI en el equipo operador y el JSON de origen fue eliminado. El backup cifrado reciente pasó verificación HMAC y restauración aislada completa en PostgreSQL 17.12 con las siete extensiones esperadas.

El despliegue Production sigue NO-GO hasta preparar y autorizar el corte: desplegar las cuatro funciones, configurar los seis secretos `PLAY_BILLING_*`, crear el cron `*/15 * * * *` y completar el cambio coordinado del topic RTDN. No repetir las 39 migraciones ni tocar Paddle. Ver el informe de restauración `D:\autumn-reader-backups\production-pre-paddle-20261201-164215Z.restore-report.json`.

## Gate vigente — 2026-12-01 19:12 UTC

PRE_DEPLOYMENT_GO: aprobado. PRODUCTION_GO: pendiente de ejecución del corte y validación. La autorización del propietario es la única condición pendiente para iniciar el plan completo; la ausencia de componentes que sólo se crean en el corte no bloquea el preflight.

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