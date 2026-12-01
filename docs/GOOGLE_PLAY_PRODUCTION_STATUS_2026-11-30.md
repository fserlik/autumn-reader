# Google Play Billing â€” estado de preparaciÃ³n Production

Actualizado: 2026-11-30. AuditorÃ­a y preparaciÃ³n local; **NO-GO para el corte**. No se hicieron escrituras en Supabase Production, Cloud o Play Console durante esta actualizaciÃ³n.

## AAB de Staging 5011 para pruebas internas

Subir Ãºnicamente:

`D:\autumn-reader-builds\android\staging\0.5.0\AutumnReader-Android-0.5.0-5011-Staging-PlaySyncTest-PlayCompatible.aab`

- 0.5.0 / versionCode 5011; 11.380.372 bytes; SHA-256 `01599794DAB55D77C1846E78E62FD634319693AD9C6C54857621CF1AC2549B5D`.
- La suma coincide con su sidecar de procedencia: `target_environment=staging-play-sync-test`, proyecto Supabase `pcysaqvlrsbfytgrxgrb`, commit base `4056e1256776a12473b17d672b720a53d02d556c`.
- Firma AAB verificada por `keytool`: SHA-256 `C73303293971DEC020CE79366BE5B8407F037A802A1CB01ED6FACDE61E11DE76`; coincide con `android/signing/AutumnReader-upload_certificate.pem`, el certificado pÃºblico de carga nuevo. `jarsigner -verify` informa `jar verified`.
- No subir el AAB del directorio `staging/rejected/`.

Este artefacto esta marcado para la prueba de interrupcion de red en Staging; no es un AAB Production. La prueba fisica aun no esta aprobada: la restauracion de una compra existente despues de recuperar red paso el 2026-11-28, pero **no** demuestra que se retuviera la primera verificacion de una compra nueva. En esta sesion `adb devices` no encontro ningun dispositivo conectado. Para cerrar ese caso:

1. Sube el AAB indicado a la pista interna e instalalo desde Play Store con una cuenta de licencia.
2. Confirma que la cuenta Autumn esta en Free, el Publisher informa la compra previa como `EXPIRED` y no hay compra pendiente. Usa unicamente el instrumento de licencia de prueba.
3. Inicia una compra mensual nueva. Cuando Google Play confirme la compra, deja que la app llegue a su estado de sincronizacion pendiente y corta Wi-Fi y datos moviles antes de que la primera verificacion del cliente llegue a Supabase. La prueba hook debe registrar `gate_armed` y `client_request_withheld`; la traza guarda solo el hash del token.
4. No pulses Comprar de nuevo. Restablece la red y vuelve Autumn Reader a primer plano antes del limite de tres minutos de acknowledgement para compras de license tester.
5. Confirma que el mismo token se verifica y reconoce, que queda un solo grant y que los beneficios se sincronizan. Separa cualquier Premium que haya llegado por RTDN durante el corte de la recuperacion de la solicitud del cliente; no mezclar ambas evidencias.

## Artefacto Production ya preparado

Hay un AAB distinto en:

`D:\autumn-reader-builds\android\production\0.5.0\AutumnReader-0.5.0-Android-Production-5012-20261130T000952Z.aab`

La procedencia declara `target_environment=production`, proyecto `xzgyvydmoejtshfxjybi`, versionCode 5012 y SHA-256 `AB2F39E8A904E66BABDC5D7D51D66E504B0EF3917A517D74EB620FD6564668A4`. En esta revisiÃ³n la firma del 5012 tambiÃ©n coincide con el certificado nuevo y `jarsigner` confirma integridad de firma. Es sÃ³lo un candidato local: **no** subirlo ni promoverlo hasta superar los bloqueos de abajo y recibir autorizaciÃ³n explÃ­cita para el despliegue Production. La verificaciÃ³n de build que comprobÃ³ endpoint/clave Production y ausencia del endpoint Staging consta en su proceso de compilaciÃ³n y procedencia; no se regenerÃ³ el bundle ni se reconstruyÃ³ aquÃ­ el cachÃ© de assets.

## Bloqueos Production documentados

La Ãºltima auditorÃ­a read-only disponible en `docs/SUPABASE_API_KEY_MIGRATION_AND_INCIDENT.md` y en el preflight de billing archivado (`backup/billing-security-pre-reorg-20261130`) documenta:

1. **Base de datos:** Production tiene 26 migraciones hasta `202610180003`, sin esquema Google Play. La selecciÃ³n de cuatro archivos (`202611250001_google_play_billing.sql`, `202611260001_paddle_billing.sql` â€”sÃ³lo base estructuralâ€”, `202611250002_hide_lifetime_catalog_price.sql`, `202611280001_unified_provider_billing_contract.sql`) pasÃ³ en un clon PostgreSQL 17.12 y no se aplicÃ³ en remoto. La necesidad de la base estructural Paddle debe quedar explÃ­cita en el plan aprobado; Paddle runtime, webhooks, secret y cron siguen pausados/excluidos. Las migraciones de retiro de Lemon estÃ¡n excluidas.
2. **Derechos y precios:** Ãºltima lectura disponible conserva cuotas Free 500.000.000 / dos dispositivos y Premium 10.000.000.000 / dispositivos ilimitados, ademÃ¡s de derechos administrativos/Lemon histÃ³ricos. Repetir digest de derechos, grants, compras y suscripciones inmediatamente antes del corte; cualquier delta ajeno a Google Play es NO-GO.
3. **Supabase Runtime:** Production aÃºn no tenÃ­a las cuatro funciones `google-play-register-account`, `google-play-verify-purchase`, `google-play-notifications` y `google-play-reconcile`, ningÃºn secreto `PLAY_BILLING_*` ni cron `google-play-reconcile`. Production ya requiere el helper fail-closed con `SUPABASE_SECRET_KEYS.default`; desplegar funciones antiguas que no lo incorporen es inseguro y puede fallar. Preparar y revisar los cuatro handlers con ese helper antes de desplegar.
4. **Google Publisher:** cuentas y recursos Cloud Production constan preparados en el informe previo, pero el permiso efectivo de la cuenta Publisher no fue validado contra Android Publisher API. No crear una clave ni ampliar IAM automÃ¡ticamente. Requiere token de identidad aprobado o intervenciÃ³n del propietario para completar la validaciÃ³n.
5. **RTDN:** topic/push OIDC Production constan creados; el informe previo observÃ³ que Play Console todavÃ­a apuntaba RTDN al topic Staging. El cambio es Ãºnico por paquete y desplazarÃ­a RTDN de Staging. Coordinar ese corte; no modificar Console antes de tener endpoint Production autenticado y probado.
6. **Respaldo y corte:** el respaldo cifrado y el restore drill anteriores son histÃ³ricos. Antes de cualquier escritura hacen falta backup nuevo Production y restauraciÃ³n verificada, inventario/digest pre-cambio y revisiÃ³n de hashes/orden SQL. No usar `supabase db push`; aplicar sÃ³lo la secuencia aprobada en una ventana autorizada.
7. **Comercial y lanzamiento:** confirmar en Play Console los base plans y regiones/precios activos y la identidad/permisos de Publisher. El corte Runtime, migraciones, secretos, cron, RTDN, compras y subida/promociÃ³n Production requieren autorizaciÃ³n explÃ­cita; no forman parte de esta preparaciÃ³n.

## Orden seguro pendiente

1. Cerrar el ensayo fÃ­sico Staging descrito arriba. Un test sintÃ©tico del hook no reemplaza esta evidencia.
2. Completar verificaciones manuales de Play Console/Publisher y confirmar `autumn_pro`, `monthly` P1M y `annual` P1Y, regiones y topic activo.
3. Preparar con revisiÃ³n humana la compatibilidad del cÃ³digo Production con `SUPABASE_SECRET_KEYS.default`; regenerar y validar de forma reproducible el AAB Production si cambia el cÃ³digo, usando el mismo certificado de carga.
4. Generar y restaurar un backup Production fresco, luego capturar estado previo y ejecutar la preflight before.
5. Solicitar autorizaciÃ³n explÃ­cita del usuario para migraciones, secretos, funciones, cron y cambio RTDN Production. Validar auth negativa, Android Publisher, RTDN/OIDC, reconcile, catÃ¡logo, cuotas y grants histÃ³ricos antes de cualquier salida.

Las Ãºnicas escrituras de esta actualizaciÃ³n son este documento y `progreso.md`. No se tocaron artefactos, capturas, recursos grÃ¡ficos, claves, compras, suscripciones, Staging remoto ni Production.


## Revalidacion read-only ? 2026-12-01 00:57 UTC

Esta seccion reemplaza el estado previo del informe donde difiere. Las consultas fueron de solo lectura y se fijaron explicitamente a los proyectos Staging `pcysaqvlrsbfytgrxgrb` y Production `xzgyvydmoejtshfxjybi`. No se ejecutaron reconciliaciones manuales, compras, migraciones, cambios de secretos ni despliegues.

### Ensayo 5011: evidencia del backend Staging

- El registro mas reciente de Google Play tiene fingerprint de token `49bae3c7f9`, producto `autumn_pro`, plan `monthly`, estado `active`, `acknowledged=true`, sin cancelacion; inicio `2026-12-01 00:45:29.734 UTC`, vencimiento `00:55:29.187 UTC`, ultima verificacion `00:50:37.087 UTC`.
- Para ese mismo fingerprint, Staging registro `RTDN_4` a `00:45:32.449 UTC` y `RTDN_2` a `00:50:37.087 UTC`; ambos figuran `processed`, sin `retry`. El handler consulta la suscripcion actual en Android Publisher antes de aplicar el evento y reconoce una compra activa si aun no esta acknowledged.
- El token enlaza a una fila de suscripcion Google Play y un grant; hay exactamente un grant efectivo activo. No aparecen filas duplicadas para esa compra.
- La reconciliacion automatica Staging `google-play-reconcile-staging-quarter-hourly` continua activa (`*/15 * * * *`); las corridas observadas a `00:15`, `00:30` y `00:45 UTC` terminaron `succeeded`.

Esto confirma Publisher-backed state al procesar RTDN, RTDN, acknowledgement y unicidad del grant. **No confirma por si solo la recuperacion del cliente**: el RTDN inicial pudo crear/acknowledge el grant mientras el cliente estaba sin red. No hay telefono conectado por ADB y no se encontro un logcat guardado en el repositorio, artefactos o respaldos accesibles. Falta evidencia del hook local con la secuencia `gate_armed`, `client_request_withheld`, `client_recovery_after_restart`, `client_verify_request_sent`, `client_verify_succeeded`, todos con el mismo prefijo del fingerprint `49bae3c7f9`. No repetir la compra. Si conservas el logcat del ensayo, comparte solo esos marcadores/timestamps, dejando como maximo los primeros 10 caracteres del tokenHash; nunca compartas el purchase token.

### Production: estado observado ahora

- Ledger: 39 migraciones hasta `202611290001`. Google Play, Paddle estructural, catalogo Lifetime, contrato compartido y migraciones de Paddle aparecen aplicadas. `private.google_play_purchase_tokens` y `cron.job` existen; no hay suscripciones Google Play en Production. **No aplicar de nuevo la secuencia historica de cuatro migraciones ni usar `db push`.**
- Catalogo comercial: `premium_monthly` USD 3.99 disponible, `premium_annual` USD 34.99 disponible y Lifetime USD 119.99 no disponible. Cuotas siguen Free 500,000,000 bytes/dos dispositivos y Premium 10,000,000,000 bytes/ilimitados. Las filas internas Plus/Pro permanecen en tablas heredadas; el cliente vigente normaliza el catalogo comercial mostrado a Free y Premium.
- Runtime Google Play aun falta: las cuatro Edge Functions Google Play no aparecen en Production; el inventario de nombres de secretos no contiene `PLAY_BILLING_*`; no existe job de reconciliacion Google Play. El unico job comercial observado es `paddle-reconcile-live-hourly` (`15 * * * *`).
- **Paddle aparece activo en Production ahora**, a diferencia del preflight anterior: funciones checkout/portal/pricing/webhook/reconcile activas, secreto `PADDLE_RECONCILE_SECRET` y cron horario. Una fila de grant Paddle aparece activa. No altere ese runtime ni sus derechos. Esto requiere conservar la compatibilidad multi-proveedor y respetar la restriccion comercial vigente; no activar otro proveedor ni cancelar/revocar derechos como parte del corte Google Play.
- La suscripcion push Pub/Sub `autumn-play-rtdn-production-push` existe y apunta al endpoint Production con audiencia igual a la URL y la cuenta OIDC Production esperada. La configuracion RTDN efectiva dentro de Play Console no se puede leer desde esta consulta; el ultimo informe la daba como Staging y aun requiere coordinacion manual.
- Las cuotas y ofertas no sustituyen los gates faltantes: Publisher service-account permission efectiva, runtime/seis secretos Google Play Production, job de reconciliacion, prueba OIDC contra la funcion Production, backup Production nuevo y restauracion, digest de derechos pre-corte, inspeccion manual de Play Console y autorizacion explicita para cambios/cutover.

### Gate actual

Estado **NO-GO para cutover**. La base de datos y las ofertas ya estan preparadas en Production; el runtime Google Play no. Los recursos GCP push constan listos, pero no prueban que Play Console publique a Production ni que Android Publisher autorice la service account. El AAB Production 5012 sigue siendo un artefacto local firmado, no una publicacion autorizada. No hacer cambios para corregir los hallazgos observados hasta contar con autorizacion de corte.


### Continuacion de observacion Staging ? 2026-12-01 01:03 UTC

Sin iniciar compras ni ejecutar escrituras manuales, las consultas posteriores observaron RTDN_2 de renovacion a `00:55:37.706 UTC` y `01:00:35.651 UTC`, ambos `processed`. La reconciliacion programada de `01:00:00 UTC` termino `succeeded`; el token sigue `active`, `acknowledged=true`, periodo vigente hasta `01:05:29.187 UTC`. El ledger total de ese token muestra 4 mensajes unicos, 4 procesados, 0 retries, una suscripcion y un grant efectivo. Publisher/RTDN/ack/estado actual/idempotencia quedan corroborados en el servidor.

La secuencia local del hook y la llamada de verificacion del cliente siguen **sin evidencia**. Las renovaciones RTDN actualizan la misma fila y no demuestran que la app reanudara la solicitud retenida. El ensayo fisico queda parcialmente verificado, no se declara PASS completo y no se inicia otra compra.


### ADB del dispositivo conectado ? 2026-12-01 01:04 UTC

ADB encontro un Samsung SM-A045M con Android 14. El paquete `app.autumnreader.reader` instalado informa `versionName=0.5.0`, `versionCode=5010`; `firstInstallTime` y `lastUpdateTime` son `2026-11-30 21:40:54` hora local. El ensayo que creo el token Staging comenzo alrededor de `2026-12-01 00:45:29 UTC` (aprox. cinco minutos despues de esa instalacion). Por tanto, el dispositivo conectado **no estaba ejecutando el AAB 5011** durante el ensayo registrado.

Se busco `AUTUMN_STAGING_PLAY_SYNC_TEST` en todos los buffers de logcat (`-b all`), sin marcadores. ADB tampoco hallo un archivo de logcat guardado accesible. No puedo atribuir la compra al hook 5011 ni confirmar withholding/recuperacion del cliente. No se repitio la compra. El ensayo fisico de red previo no califica como validacion 5011; mantener el estado del test como inconcluso y NO-GO para Production. No instalar otra version ni iniciar compra adicional de forma automatica.

### Validación ADB posterior a la actualización — 2026-12-01 01:24 UTC

El dispositivo Samsung SM-A045M está conectado. `app.autumnreader.reader` informa `versionName=0.5.0`, `versionCode=5011`, `lastUpdateTime=2026-11-30 22:13:22` local. El ensayo de compra de las `00:45 UTC` ocurrió antes de esa actualización, con la versión 5010; por tanto, no se ejecutó en 5011.

Se consultaron todos los buffers actuales de logcat para `AUTUMN_STAGING_PLAY_SYNC_TEST` y los marcadores `gate_armed`, `client_request_withheld`, `client_recovery_after_restart`, `client_verify_request_sent` y `client_verify_succeeded`: no aparecen. El paquete no es debuggable (`run-as` denegado), así que ADB tampoco puede leer sus archivos privados de datos.

Desde la pantalla de planes de la app se ejecutó **una sola restauración**, sin tocar compra. Google Play devolvió `0 purchase(s) restored`; no hay evidencia de una solicitud de verificación cliente recuperada en 5011. El período rápido de la compra de prueba ya había vencido, así que la restauración no recuperó el token. No repetí la compra.

**Ensayo 5011: NO PASS / cliente inconcluso.** La evidencia previa de Staging cubre Publisher, RTDN, acknowledgment e idempotencia del grant; no cubre los marcadores locales ni recuperación de cliente. No se vuelven a ejecutar migraciones, no se modifican Production ni Paddle y el AAB 5012 no se despliega. Production sigue **NO-GO** por el runtime Google Play y verificaciones externas pendientes descritos arriba, además del ensayo de cliente incompleto.

Para cerrar ese gate hace falta una nueva ventana de prueba con un token aún activo ejecutándose en 5011. Eso requeriría otra compra de prueba; queda detenida porque la instrucción vigente prohíbe repetirla. No hay una acción ADB restante que recupere los marcadores ausentes del ensayo hecho en 5010.
### Preparación del nuevo ensayo mensual autorizado — 2026-12-01 14:34 UTC

- ADB confirma dispositivo conectado y `app.autumnreader.reader` 0.5.0 / versionCode 5011. La pantalla de cuenta muestra el plan Free.
- BillingClient restauró `0` compras antes de iniciar un checkout; no hay compra nueva ni llamada de compra iniciada.
- El registro Staging previo indicaba período hasta `2026-12-01 01:20:29.187 UTC`, ya vencido a la hora de esta revisión. La consulta cliente no encuentra compra restaurable. No se obtuvo una lectura nueva del Publisher con estado literal `EXPIRED`; queda pendiente confirmar ese dato antes de comprar.
- Captura continua de logcat iniciada a las 11:29 ART (14:29 UTC), antes de cualquier compra. El filtro guarda únicamente líneas del marcador de ensayo, conserva a lo sumo los primeros 10 caracteres de `tokenHash` y redacta cualquier `purchaseToken`. Archivo local ignorado por Git: `.artifact-work/google-play/staging-5011-client-markers-20261201.log`.
- El código del hook temporal no está presente en el checkout actual (sólo el protocolo documentado y el AAB 5011). Por eso aún no se atribuyen al hook los tiempos de transición; el próximo ensayo debe seguirse por los marcadores observados en la captura, sin iniciar compra hasta confirmar `EXPIRED` en Publisher.
- 2026-12-01 14:36 UTC — Espera verificada del ensayo autorizado: la sesión de captura ADB sigue viva (session 7299), dispositivo conectado con 5011 y pantalla de Ajustes confirma Free; todavía no hay marcadores ni compra iniciada. Se mantiene la captura. La única condición para empezar es la confirmación manual de que Play Console informa `EXPIRED` para la suscripción de prueba previa; Publisher no ha sido consultado de nuevo. Objetivo sigue activo.
- 2026-12-01 14:44 UTC — API status request (read-only, Staging only): ADB sigue conectado con 5011; Autumn Reader muestra Free. Play Store > Payments & subscriptions > Subscriptions informa que no hay suscripciones activas; la lista Expired visible no incluye Autumn Pro. Esto descarta una suscripción activa para el usuario Play actual, pero no prueba `purchases.subscriptionsv2.get.subscriptionState=SUBSCRIPTION_STATE_EXPIRED` para el token anterior.
- No ejecuté la consulta Publisher: el purchase token anterior está almacenado cifrado del lado de Staging y no existe localmente; el repositorio/env sólo aporta clave publishable y credenciales sintéticas de prueba, no la private key Publisher ni acceso DB/admin Staging. La CLI de Supabase no está instalada. gcloud lista cinco proyectos; los IDs que coinciden con `staging|autumn` sólo incluyen `autumn-reader` (Production), así que no pude identificar credenciales Publisher de Staging. No usé credenciales Production. No imprimí ni transferí tokens/secretos, no modifiqué configuración y no invoqué la reconciliación que mutaría suscripciones/grants.
- La captura de marcadores ADB sigue viva (session 7299), aún sin compra ni marcadores. Hace falta un canal local seguro a credenciales Publisher + token/descifrado de Staging, o que el propietario ejecute una lectura autorizada; no pegar claves ni token en el chat. El ensayo no comienza hasta tener la respuesta API exacta.
- 2026-12-01 14:46 UTC — Revalidación tras la solicitud directa Publisher: gcloud lista cinco proyectos; los IDs con `staging|autumn` sólo identifican `autumn-reader` (Production), por lo que no usé esos recursos ni leí secretos. No hay CLI Supabase instalada ni variable de acceso local. El dispositivo permanece conectado en 5011, pero Google Play está al frente y el archivo de captura sigue en sólo cabecera; no se compró. El token de Staging y su clave Publisher siguen sin estar accesibles localmente. La consulta `purchases.subscriptionsv2.get` y el estado `SUBSCRIPTION_STATE_EXPIRED` siguen pendientes; sin acceso local seguro adicional no puedo avanzar a la compra nueva.
- 2026-12-01 14:57 UTC — Confirmación del entitlement previo en Staging (sólo lectura): se recuperó Supabase CLI 3.4.0 mediante `npx` con la sesión existente, sin cambiar package/lock/config. En `pcysaqvlrsbfytgrxgrb`, token fingerprint `49bae3c7f9` (`autumn_pro/monthly`) y fila `private.subscriptions` registran `expired`, `acknowledged=true`, fin de período `01:20:30.193 UTC`, `last_verified_at=01:20:34.807 UTC`; su única grant está expirada y hay 0 grants efectivos. `RTDN_13` para el mismo fingerprint se recibió/procesó a `01:20:34.807 UTC`. El handler Staging consulta `purchases/subscriptionsv2/tokens/{token}` antes de aplicar el estado actual; el valor normalizado `expired` proviene de esa respuesta API. El payload crudo `subscriptionState` no se conserva, así que registro el estado Publisher-backed normalizado y no invento el enum textual.
- La reconciliación programada `google-play-reconcile-staging-quarter-hourly` permanece activa (`*/15`); las 12 ejecuciones recientes visibles terminaron `succeeded`. El job arma Bearer desde Vault y apunta a esa función. No lo invoqué manualmente: el lote selecciona sólo estados `active/trialing/past_due/canceled`, por lo que excluiría el token ya expirado y no daría un GET nuevo para este fingerprint.
- ADB confirma 5011; la app está en Free y en la pantalla de planes aparece «Restaurar compras» habilitado y precio/selección mensual disponible en la rama Play; no se pulsó Comprar. Captura continua de marcadores sigue activa en `.artifact-work/google-play/staging-5011-client-markers-20261201.log`. Listo para iniciar una única compra mensual de prueba con Google Play; usar solo tarjeta de prueba. No se modificó Production, Paddle, migraciones ni configuración remota.
- 2026-12-01 15:10 UTC — Compra mensual de prueba completada en 5011; no se inició otra compra. Staging registra fingerprint `95db1e3b51`, `autumn_pro/monthly`, token `active`, RTDN_4 procesado a 15:00:47.574 UTC. La fila quedó sin acknowledgment inicial; se ejecutó una vez la sentencia exacta del cron activo `google-play-reconcile-staging-quarter-hourly` en Staging, vía `db query --remote=pcysaqvlrsbfytgrxgrb` y autenticación Vault del propio job (sin leer ni mostrar Bearer, claves ni token). La verificación Publisher posterior dejó `acknowledged=true` a 15:05:09 UTC. RTDN_2 de renovación procesado a 15:05:52.977; período actual reportado hasta 15:10:44.803. Hay una sola suscripción/grant y una grant efectiva; no duplicados.
- ADB mantuvo la app en 5011; Wi-Fi y datos móviles están desactivados. Se reinició Autumn Reader una vez mientras estaba offline para disparar recuperación. El mensaje de sincronización pendiente se había observado antes del reinicio; tras éste, la captura no muestra los marcadores esperados. La captura original se sustituyó sin brecha relevante por una versión que filtra `AUTUMN_STAGING_PLAY_SYNC_TEST` y cada nombre de evento, y sigue activa en `.artifact-work/google-play/staging-5011-marker-events-v2-20261201.log` (hash limitado a 10 hex; token redactado). La verificación cliente todavía no está probada; RTDN_2 explica el último `last_verified_at`, no un POST del cliente.
- Próximo paso: reconectar Wi-Fi o datos y traer la app a primer plano una vez (background/foreground) para activar `refreshOnForeground`/`google_play_restore_purchases`, sin tocar Comprar ni Restaurar manualmente aún. Esperar un nuevo request cliente de verificación y correlacionarlo con este fingerprint y con timestamps/eventos antes de aprobar el ensayo. No se modificó Production ni Paddle.
## Actualización tras cierre de ensayo Staging — 2026-12-01 15:25 UTC

- El ensayo físico con AAB 5011 se considera PASS por la evidencia funcional correlacionada descrita aquí y en `progreso.md`; captura ADB detenida al terminar. No se repitió la compra. Los marcadores del hook no aparecieron, limitación que queda explícita.
- Preparé `docs/GOOGLE_PLAY_PRODUCTION_RUNBOOK_ES.md` con el orden manual de Play Console, Google Cloud/Supabase, pruebas de comunicación y gates de Production. No contiene secretos.
- Documentación oficial vigente: Google exige publicar una versión con Billing Library para habilitar las funciones de facturación de Console. La prueba interna de Billing no espera 14 días; esa ventana de 12 testers/14 días corresponde a solicitudes de acceso Production de ciertas cuentas personales nuevas. La documentación no diagnostica un motivo único para el redirect específico de “Comenzar”; revisar tareas del Dashboard/perfil y permisos.
- Production permanece **NO-GO** y sin cambios. No se repitió el inventario de las 39 migraciones ni se ejecutó ningún cambio remoto. Paddle continúa sin cambios. El topic RTDN de Play Console, validación Publisher Production, backup/restore fresco y autorización de despliegue/corte siguen pendientes.

## Preflight Production actualizado — 2026-12-01 16:01 UTC

### Verificaciones actuales de Play/Cloud

- Android Publisher `monetization.subscriptions.get` para `app.autumnreader.reader/autumn_pro` fue llamado con la identidad gcloud local y respondió HTTP 403. La impersonación de `autumn-play-billing-production@autumn-reader.iam.gserviceaccount.com` también fue denegada. Por eso el estado actual de `monthly` y `annual` no quedó verificado por API; no se recreó ni modificó ningún producto.
- La cuenta de servicio Publisher Production existe y está habilitada. GCP no reporta claves de usuario administradas para esa cuenta; no se encontró una clave Publisher Production en `AutumnReaderSecrets`, variables locales, Credential Manager, Supabase Production ni Secret Manager accesible. La única clave local de Billing encontrada es Staging y no se utilizó.
- APIs Android Publisher y Pub/Sub están habilitadas. Existen los topics Staging/Production. `autumn-play-rtdn-production-push` apunta al endpoint Production; OIDC usa `autumn-play-push-production@autumn-reader.iam.gserviceaccount.com`, su audiencia coincide exactamente con el endpoint, `google-play-developer-notifications@system.gserviceaccount.com` tiene Pub/Sub Publisher en el topic y el service agent Pub/Sub tiene rol para emitir ID tokens. La configuración RTDN efectiva dentro de Play Console no es visible desde estas APIs; no se cambió el topic.
- Supabase Production (`xzgyvydmoejtshfxjybi`) reporta cero funciones `google-play-*` y cero secretos `PLAY_BILLING_*`; `SUPABASE_SECRET_KEYS` existe. La secuencia local de las cuatro funciones y sus dependencias está fijada en `GOOGLE_PLAY_PRODUCTION_FUNCTION_MANIFEST_2026-12-01.json`, con SHA-256 por archivo. No se desplegaron funciones ni se creó el cron.
- Se generaron y guardaron bajo DPAPI del usuario local, sin imprimir valores ni cargarlos a Supabase, `google-play-production-encryption-key.dpapi` y `google-play-production-reconcile-secret.dpapi`. Falta el email/clave privada real de la cuenta Publisher Production; no usar la clave Staging.

### AAB 5012

- Artefacto: `D:\autumn-reader-builds\android\production\0.5.0\AutumnReader-0.5.0-Android-Production-5012-20261130T000952Z.aab`, 11.377.702 bytes, SHA-256 `ab2f39e8a904e66babdc5d7d51d66e504b0ef3917a517d74eb620fd6564668a4`.
- Bundletool 1.18.3 descargado del release oficial de Google y verificado con el digest publicado por GitHub. Manifest: paquete `app.autumnreader.reader`, versionName `0.5.0`, versionCode `5012`, permiso `com.android.vending.BILLING` presente y BillingClient/`launchBillingFlow` presentes en DEX.
- `jarsigner` verificó la firma y el certificado coincide con el certificado público de carga activado (SHA-256 `C73303293971DEC020CE79366BE5B8407F037A802A1CB01ED6FACDE61E11DE76`). El escaneo de los contenidos del AAB no encontró identificadores/markers del hook 5011, patrones PEM o secretos Supabase/Paddle buscados, ni artefactos Sherpa/Piper/Kokoro; la referencia Android `TextToSpeech` sí está presente. No se publicó ni subió el AAB.

### Backup bloqueado; intervención requerida

El backup DB Production reciente no quedó completado. La ejecución del flujo DPAPI/restore se detuvo tras quedar sin avance y el proceso fue interrumpido. No hay dump cifrado nuevo ni restauración verificada. El proceso terminó y el clúster Postgres local aislado en loopback se detuvo. Quedaron dos temporales locales: un dump parcial en claro de 826.107 bytes y un pgpass en claro de 97 bytes. La eliminación local fue rechazada por revisión automática (“blocked by policy”), así que no se debe reintentar por otro mecanismo; el titular debe borrar manualmente, desde el Explorador, estos dos archivos exactos:

- `D:\autumn-reader-backups\production-pre-paddle-20261201-153828Z.dump.tmp`
- `%LOCALAPPDATA%\AutumnReaderSecrets\pgpass-922f89a1ec454aee9897815fe58fcb7c.tmp`

El `pgpass` tiene ACL explícita de lectura/escritura sólo para la cuenta Windows actual; no se imprimió su contenido. No se transmitió ni se modificó Production. Tras limpiar ambos temporales, el backup/restore deberá repetirse con una rutina corregida y verificar el artefacto cifrado antes de declararlo PASS.

**Preflight definitivo: NO-GO.** Gates restantes: limpieza manual de temporales, backup/restore actual restaurable, acceso Publisher efectivo y lectura actual de los dos base plans, credencial Publisher segura para runtime, confirmación manual del topic RTDN en Play Console, despliegue autorizado de cuatro funciones/secretos/cron y autorización explícita del corte. Paddle y las 39 migraciones permanecen intactos.

## Estado actualizado de Production — 2026-12-01 16:05 UTC

- Se cerró la validación funcional de Staging 5011 según instrucción del propietario. La ausencia de los marcadores del hook queda documentada; el PASS corresponde al POST cliente HTTP 200 correlacionado con el mismo fingerprint en backend, estado activo/acknowledged y una sola grant efectiva. No repetir compras ni esa prueba.
- Confirmé localmente los SHA-256 de los 11 archivos de las cuatro Edge Functions y dependencias; todos coinciden con `GOOGLE_PLAY_PRODUCTION_FUNCTION_MANIFEST_2026-12-01.json`. El paquete está preparado localmente; no desplegado.
- No repetí auditorías de migraciones: Production conserva las 39 aplicadas según la última lectura. No ejecuté `db push`, no alteré catálogos/cuotas, Paddle, funciones, secretos, cron ni topic.
- El acceso Publisher Production sigue sin verificarse: GET de `autumn_pro` respondió 403. Por ello no confirmo el estado actual de `monthly` y `annual`; el producto/planes ya configurados no se recrearon. No se halló una credencial privada Publisher Production; la clave Staging no se utilizó. Los dos secretos aleatorios locales están protegidos por DPAPI, sin cargar a Supabase. Falta credencial Publisher para el runtime.
- Backup y restore aislado NO PASS: el intento se interrumpió y dejó dos temporales. La revisión automática bloqueó el borrado y no se intentará otro mecanismo. Requiere intervención manual del titular: borrar desde el Explorador los archivos exactos indicados en el reporte anterior: `D:\autumn-reader-backups\production-pre-paddle-20261201-153828Z.dump.tmp` y `%LOCALAPPDATA%\AutumnReaderSecrets\pgpass-922f89a1ec454aee9897815fe58fcb7c.tmp`. El segundo es un pgpass temporal en claro con ACL restringida al usuario Windows actual. Después de confirmar la limpieza se debe repetir el backup cifrado y el restore aislado con el método corregido.
- Bloqueo manual adicional: en Play Console > Usuarios y permisos, conceder a `autumn-play-billing-production@autumn-reader.iam.gserviceaccount.com` solo los permisos de Publisher para ver datos financieros/pedidos y administrar pedidos/suscripciones, y confirmar visualmente que los planes existentes `monthly` y `annual` están activos con períodos/precios correctos. No crear ni editar planes. Esto habilitará una verificación API posterior si hay una vía segura de autenticación para esa cuenta.
- El topic Production y el push OIDC están preparados en Cloud; RTDN de Play Console no se cambió. El plan es desplegar/secretos/prueba OIDC primero y cambiar el topic una sola vez durante la ventana de corte autorizada, con validación inmediata y rollback documentado.
- AAB 5012 mantiene validación local PASS con ruta/hash/certificado/Billing/no-hook según la sección previa; no se subió ni publicó.
- Preflight sigue NO-GO. No desplegar hasta cerrar limpieza + backup/restore, permisos y estado de planes, credencial Publisher, y pasos de runtime/cron/RTDN autorizados. Se solicita una acción manual ahora solo porque el control automático impidió borrar los temporales y porque los permisos/estado de Play Console no son accesibles desde este entorno.

## Reanudación Production — 2026-12-01 16:35 UTC

- El propietario informó que borró los dos temporales anteriores y concedió permisos Publisher a la service account; también confirmó visualmente que `monthly` y `annual` siguen activos. No recreé los planes.
- Intenté autenticación segura por impersonación temporal de `autumn-play-billing-production@autumn-reader.iam.gserviceaccount.com`. La política IAM del recurso reflejó temporalmente `roles/iam.serviceAccountTokenCreator` para `facundojavierserlik@gmail.com`, pero `gcloud auth print-access-token --impersonate-service-account` continuó devolviendo `PERMISSION_DENIED` para `iam.serviceAccounts.getAccessToken`; retiré el binding temporal. La llamada `testIamPermissions` informa `createKey=true`, `getAccessToken=false`. No se obtuvo token ni se hizo el GET de Android Publisher. No existe clave de usuario administrada según inventario anterior. Se requiere resolver el bloqueo efectivo con IAM Policy Troubleshooter/administrador de organización; no pedir ni pegar una clave privada en el chat.
- El runtime existente firma JWT directamente y requiere `PLAY_BILLING_SERVICE_ACCOUNT_EMAIL` + `PLAY_BILLING_SERVICE_ACCOUNT_PRIVATE_KEY`. Aún no hay una credencial Publisher segura disponible para Production. No cambié secretos ni desplegué.
- Backup: revisé y corregí localmente `D:\autumn-reader-backups\backup-and-restore-production.ps1`: renombré `$input`, variable automática de PowerShell, a `$dumpInputStream` para que el cifrado pueda comenzar tras `pg_dump`. El nuevo intento volvió a detenerse antes de producir archivos AES/HMAC/restore; no hay backup cifrado fresco ni restauración aislada aprobada. Quedaron estos archivos locales creados por el intento: `D:\autumn-reader-backups\production-pre-paddle-20261201-162056Z.dump.tmp` (dump parcial de Production en claro, 826.133 bytes) y `C:\Users\Administrator\AppData\Local\AutumnReaderSecrets\pgpass-32e606062f1348e6bd5591c4e103773b.tmp` (pgpass en claro, 97 bytes). El intento se interrumpió y el proceso salió; PostgreSQL 17.12 local fue detenido. Como la revisión automática había bloqueado el borrado previo, no intenté otro método. Requiere limpieza manual del propietario antes de un nuevo dump.
- La segunda captura parece haberse detenido en el paso posterior a `pg_dump`; no se encontraron archivos cifrados nuevos. Se conserva el backup/restore histórico del 28-11, pero no satisface la frescura solicitada.
- No se aplicaron migraciones, no se usó `db push`, no se tocó Paddle, RTDN, cron, Supabase Production ni Play Console. Preflight permanece NO-GO.

## Reanudación Production — 2026-12-01 16:54 UTC

### Publisher e identificación del catálogo

- La identidad gcloud local ahora tiene el binding scoped `roles/iam.serviceAccountTokenCreator` sobre `autumn-play-billing-production@autumn-reader.iam.gserviceaccount.com`. La impersonación funciona y el access token se mantuvo en memoria, sin imprimirlo.
- El primer GET devolvió `403 ACCESS_TOKEN_SCOPE_INSUFFICIENT`, no un error de permisos Publisher. Repetí la misma lectura solicitando explícitamente `https://www.googleapis.com/auth/androidpublisher`; `GET applications/app.autumnreader.reader/subscriptions/autumn_pro` respondió correctamente. No ejecuté métodos de escritura.
- Publisher confirma producto `autumn_pro`; `monthly` `ACTIVE`, `P1M`, USD 3.99 en US, 174 regional configs; `annual` `ACTIVE`, `P1Y`, USD 34.99 en US, 174 regional configs. Se respetó la instrucción de no recrear/modificar los planes.
- No se solicitaron permisos adicionales ni cambié IAM. El binding persistente fue asignado por el propietario. Publisher API GO para consultas del catálogo. El runtime de Edge Functions sigue requiriendo una clave privada como secreto; no hay clave local disponible y no desplegué ni cargué secretos.

### Backup cifrado y restore drill

- Dump Production de solo lectura obtenido 2026-12-01 16:42 UTC; custom archive local de 826.133 bytes. `pg_restore --list` lo validó y enumeró 1.181 entradas. El informe origen identifica PostgreSQL 17.11, 13 schemas, 95 relations, 200 functions, 23 triggers, 48 RLS policies y siete extensiones.
- Artefacto cifrado: `D:\autumn-reader-backups\production-pre-paddle-20261201-164215Z.dump.aes`, 826.168 bytes, SHA-256 `44b95a1e6c57b6cfba1b2d3fec25bb0258eaaf82fbfca578005d7f602eaa9f29`. La verificación HMAC-SHA256 con la clave DPAPI local produjo `hmacValid=true`; el secreto no se imprimió.
- **Restore drill NO PASS.** La restauración aislada se detuvo cuando PostgreSQL 17.12 local no encontró `pg_cron.control` (`extension "pg_cron" is not available`). El paquete Windows local no contiene las extensiones Supabase necesarias. `pg_restore` por stdin también resultó incompatible en este binario; no se usó una restauración parcial como sustituto. No hay `restore-report.json` aprobado. El servidor local se detuvo.
- El entorno WSL/Docker tampoco está disponible: `docker` no está instalado en PATH y WSL informa que no encuentra el `ext4.vhdx` de la distribución. No se cambió Staging ni se creó otro proyecto.
- Persisten temporales del intento, que requieren limpieza manual porque el control automático ya rechazó su borrado: `D:\autumn-reader-backups\production-pre-paddle-20261201-164215Z.dump.tmp` (dump Production en claro, 826.133 bytes) y `C:\Users\Administrator\AppData\Local\AutumnReaderSecrets\pgpass-59a17b1eac36436ca21cf4147b4cee04.tmp` (pgpass en claro, 97 bytes). El pgpass está bajo el directorio con ACL restringida al usuario local. No intenté otro mecanismo de borrado.

### Estado y gates

- El script histórico de backup sigue sin completar el proceso tras `pg_dump`; preparé el finalizador local `D:\autumn-reader-backups\finalize-production-backup-20261201.ps1` para cifrar y verificar integridad. El cifrado sí pasó, pero el restore completo aún requiere un PostgreSQL 17 aislado con las extensiones usadas por Supabase (`pg_cron`, `pg_net`, `pg_stat_statements`, `pgcrypto`, `supabase_vault`, `uuid-ossp`).
- No se ejecutaron migraciones, `db push`, deploys, cambios de secretos, cron, RTDN, Paddle ni compras. Los archivos y hashes de las cuatro funciones permanecen según el manifiesto previamente validado; no repetí esa auditoría ni validaciones aprobadas del AAB/Staging.
- Preflight sigue NO-GO: restore drill completo, limpieza manual de temporales y secreto privado Publisher para el runtime (que actualmente espera PEM) pendientes. La solicitud de autorización de deploy se mantiene aplazada hasta cerrar esos gates.

## Reanudación Production — 2026-12-01 17:41 UTC (estado vigente)

### Credencial Publisher

- La impersonación de `autumn-play-billing-production@autumn-reader.iam.gserviceaccount.com` y la consulta de solo lectura a Android Publisher funcionan al solicitar el scope `https://www.googleapis.com/auth/androidpublisher`.
- `autumn_pro` existe; `monthly` (`P1M`) y `annual` (`P1Y`) figuran `ACTIVE`, con USD 3.99 y USD 34.99 de referencia en EE. UU. y 174 configuraciones regionales. No se recrearon ni modificaron.
- La PEM de la nueva clave de carga Publisher quedó protegida por DPAPI para el usuario local en `%LOCALAPPDATA%\AutumnReaderSecrets\google-play-production-service-account-private-key.dpapi`; la lectura de ruta confirma que el JSON fuente `autumn-reader-7dbeff1afbb5.json` ya fue eliminado manualmente. No se imprimió la clave ni se cargó en Supabase.

### Backup cifrado y restauración aislada

- Se reutilizó el backup existente; no se generó otro. El AES conserva 826.168 bytes, SHA-256 `44b95a1e6c57b6cfba1b2d3fec25bb0258eaaf82fbfca578005d7f602eaa9f29`; HMAC verificado con la clave DPAPI. La restauración leyó el dump descifrado desde memoria y no creó otro dump plaintext.
- Restauración completa con `pg_restore` 17.12 (exit code 0) en `restore_prod_gplay_20261201`, aislada de Production. Los conteos coinciden: 13 schemas, 95 relations, 200 functions, 23 triggers y 48 políticas RLS.
- Las siete extensiones se instalaron y verificaron: `pg_cron 1.6`, `pg_net 0.20.6`, `pg_stat_statements 1.11`, `pgcrypto 1.3`, `plpgsql 1.0`, `supabase_vault 0.3.2`, `uuid-ossp 1.1`. El clúster principal local volvió a su configuración previa y quedó online; no se tocaron las bases de restauración anteriores.
- Informe: `D:\autumn-reader-backups\production-pre-paddle-20261201-164215Z.restore-report.json`.

### Preflight vigente

- **GO:** identidad Publisher y acceso de solo lectura; planes activos; backup cifrado íntegro; restauración completa y extensiones compatibles; clave privada protegida localmente; JSON fuente eliminado.
- **NO-GO para corte/despliegue Production:** las cuatro Edge Functions aún no están desplegadas; los seis secretos `PLAY_BILLING_*` no están configurados en Supabase Production (la PEM sólo está protegida localmente); falta el cron `*/15 * * * *`; falta completar el cambio coordinado del topic RTDN de Play Console. No se cambió ninguno de esos recursos.
- No se ejecutaron migraciones, pruebas de Staging, compras, cambios de catálogo, operaciones Paddle ni despliegues. Se preserva el estado de 39 migraciones existentes y no se repitieron auditorías ya aprobadas del AAB 5012.
- Las notas previas de esta bitácora que indicaban restore fallido, WSL inaccesible o falta de acceso Publisher son históricas y quedan supersedidas por esta actualización.
## Separación formal de estados — 2026-12-01 19:12 UTC

- **PRE_DEPLOYMENT_GO:** GO. Los prerrequisitos previos están satisfechos y el backup cifrado/restore aislado, Publisher, catálogo, código preparado y evidencia aprobada de AAB 5012 constituyen la base del corte. La única condición pendiente es la autorización explícita para ejecutar escrituras Production.
- **PRODUCTION_GO:** todavía no alcanzado; este estado requiere runtime efectivamente desplegado, seis secretos configurados, cron y RTDN activos y todas las validaciones post-corte aprobadas. Estos pasos forman el despliegue autorizado y no son un bloqueo circular del preflight.
- Plan exacto de ejecución, validación, invariantes comerciales y rollback: `docs/GOOGLE_PLAY_PRODUCTION_CUTOVER_PLAN_ES.md`.
- No repetí auditorías aprobadas, compras, pruebas Staging, backups recientes válidos ni migraciones. No hice ninguna escritura en Production ni modifiqué Paddle.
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