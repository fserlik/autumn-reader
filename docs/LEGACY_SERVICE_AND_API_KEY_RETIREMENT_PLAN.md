# Plan de retiro de servicios obsoletos y claves API legacy

Fecha de auditoría: 2026-11-29. Este documento prepara la retirada; no elimina funciones, secretos ni datos comerciales, y no desactiva claves Supabase.

## Estado de esta etapa

- Solo se actualizó y desplegó `r2-orphan-collector` en Supabase Production (versión 25, activa, `verify_jwt=false` con autenticación propia del handler). No hubo migraciones de esquema, cambios de Paddle ni despliegues de Google Play.
- Supabase incrementó la versión runtime listada de otras funciones al actualizar secretos globales del proyecto; sus siete hashes de bundle no R2 permanecen idénticos a los valores previos. No se cargó código nuevo para Lemon, Microsoft Store Billing, AI Speech, `book-storage` ni `translate-text`.
- Las funciones y secretos de Lemon Squeezy, Microsoft Store Billing y AI Speech siguen configurados. No se migraron a `sb_secret` porque se han decidido retirar.
- El código actual de `src` y `src-tauri` no contiene llamadas a los endpoints `billing-checkout`, `billing-portal`, `lemonsqueezy-webhook`, `microsoft-store-subscriptions` ni `ai-speech`.
- Esa búsqueda no demuestra que versiones anteriores instaladas no llamen esos endpoints. Production conserva las cinco funciones activas y no se pudo consultar una serie de métricas de invocación suficiente para establecer cero tráfico.

## Inventario remoto de solo lectura

Las funciones obsoletas siguen `ACTIVE` (la columna `verify_jwt` está en `false`; cada handler tiene autenticación propia):

| Servicio | Función(es) Production | Hallazgo de dependencia y preservación |
|---|---|---|
| Lemon Squeezy | `billing-checkout`, `billing-portal`, `lemonsqueezy-webhook` | El código remoto aún consume la API de Lemon y puede emitir derechos por webhook. El owner confirmó que las tres operaciones históricas son pruebas. La DB conserva 2 filas de suscripción, 1 compra y 3 grants enlazados; 1 grant Lemon figura válido en la lectura actual. La migración `202611290001_retire_confirmed_lemonsqueezy_test_grants.sql` está preparada para revocar solo esas tres relaciones, archivar before-images y conservar filas fuente. No se aplicó. Dos grants manuales independientes continúan activos. No se reconsultó la API de Lemon.
| Microsoft Store Billing | `microsoft-store-subscriptions` | No hay filas `microsoft_store` en `private.subscriptions` o `private.purchases` en la lectura actual, y el cliente actual no invoca el endpoint. El handler remoto conserva llamadas a Microsoft y puede seguir atendiendo clientes antiguos. Conservar Microsoft Store como canal de distribución y sus manifests, identidad, firma y `build-store-msix.ps1`; retirar únicamente cobros/receipts/RPCs exclusivos después de la ventana de compatibilidad.
| AI Speech / Polly | `ai-speech` | El cliente actual no invoca el endpoint, pero la función continúa activa. La base conserva 16 filas históricas de generaciones, 8 en estado `ready`; conservarlas. El beneficio TTS y sus cuotas no pertenecen al retiro de la función. No retirar credenciales `AWS_*` mientras no se demuestre que son exclusivas: el runbook existente identifica uso compartido con operaciones R2.

Nombres de secretos Lemon presentes en Production: `LEMONSQUEEZY_API_KEY`, `LEMONSQUEEZY_MODE`, `LEMONSQUEEZY_PREMIUM_LIFETIME_VARIANT_ID`, `LEMONSQUEEZY_PREMIUM_MONTHLY_VARIANT_ID`, `LEMONSQUEEZY_STORE_ID`, `LEMONSQUEEZY_WEBHOOK_SECRET`. Sus valores no se leyeron. No hay secretos remotos con prefijo Microsoft Store en el inventario de nombres consultado. AI Speech usa nombres de configuración Polly/AI además de `AWS_*`; separar exclusivamente los primeros y retener los compartidos.

## Retirada propuesta

1. Revisar métricas de invocación de cada endpoint, agregadas por día y status, durante 30 días consecutivos; evitar registrar texto de usuario, tokens o PII. Si no hay `app_version` en logs, primero desplegar instrumentación que registre solo versión/plataforma en clientes actuales.
2. Publicar y anunciar la versión compatible en Android y Windows. El AAB Android `0.5.0`, versionCode `5012`, fue inspeccionado por el agente de Google Play y contiene Production + `sb_publishable`; no se confirmó una subida a Play Console. No alteré ni recompilé Android en esta etapa.
3. Revalidar el inventario remoto y los grants inmediatamente antes del corte. No borrar usuarios, libros, notas, archivos, compras, suscripciones, grants administrativos, cuotas ni configuraciones ajenas al proveedor.
4. En una ventana autorizada, deshabilitar primero endpoints retirados y monitorizar errores/soporte. Conservar sus fuentes de rollback temporalmente, sin mantenerlos como fallback activo.
5. Para Lemon, aplicar solo `202611290001_retire_confirmed_lemonsqueezy_test_grants.sql` después de confirmar que los identificadores/inventario siguen siendo exactamente los tres tests autorizados. No aplicar `202611260002`, `202611270002` ni otra limpieza destructiva general. Conservar compras/suscripciones/eventos históricos y los dos grants administrativos.
6. Eliminar secretos Lemon solo después de retirar las tres funciones. Eliminar secretos Polly solo tras verificar cada consumidor; conservar `AWS_*`/R2 compartidos. Eliminar RPCs/tablas exclusivas únicamente con otra migración revisada que preserve auditoría y generaciones históricas.
7. Microsoft Store Billing no debe eliminar el pipeline de distribución Windows. No eliminar grants existentes por el mero hecho de retirar la opción de compra.

## R2 Orphan Collector Production

La función usa un destino explícito, fijo y fail-closed: proyecto `xzgyvydmoejtshfxjybi`, bucket `autumn-reader-books` y el RPC ya instalado `public.preview_r2_orphan_collection(integer)`. El endpoint requiere `R2_ORPHAN_COLLECTOR_SECRET`; la API key Supabase privada no se entrega al cliente. La petición de prueba usó `dryRun: true` y el helper no contiene operaciones R2 `DELETE`.

Resultado real: HTTP 200, `environment=production`, recorrido completo de 38 objetos bajo `books/`, 3 candidatos registrados por la DB, los 3 existen en R2, 0 faltantes, 0 elegibles antes de vencer la gracia de 7 días, 3.237.471 bytes candidatos y `physicalDeletes=0`. El RPC de producción mantiene la tabla de seguimiento de candidatos, por lo que el dry-run insertó/actualizó esas 3 filas de metadatos. No cambió archivos R2, filas de libros, notas, grants, cuotas ni cuentas existentes. No ejecutar borrados desde esta función.

El secreto de autenticación del collector se guarda en `D:\autumn-reader-backups\supabase-keys` con DPAPI CurrentUser y ACL restrictiva. El script repetible es `scripts/configure-r2-orphan-production.ps1`; `-UseExisting` reutiliza el bundle local, despliega únicamente esta función y verifica el dry-run. Los secretos `R2_ORPHAN_COLLECTOR_SECRET` y `R2_ORPHAN_COLLECTOR_TARGET=production` están configurados en Production.

## Actualización obligatoria antes de retirar `anon`/`service_role`

**Estado actual: NO-GO para desactivar las claves legacy.** El inventario remoto aún contiene `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`. Los clientes antiguos pueden seguir enviando la clave `anon`. La desactivación legacy de Supabase puede cortar en conjunto la pareja `anon`/`service_role`; además, revocar el JWT Secret antiguo puede invalidar sesiones y tokens firmados con él.

La versión actual de Android verificada usa `sb_publishable`, pero no se verificó su publicación ni la adopción por la base instalada. No existe updater Tauri configurado ni telemetría Windows de instalaciones. Un cliente antiguo que no consulta una política de versión no puede recibir un aviso remoto después de perder acceso a Supabase; la desactivación de `anon` sería un corte duro para Auth, sincronización y flujo Google Play en esas versiones.

Secuencia para un corte seguro:

1. En la siguiente versión de cliente, añadir una política de versión mínima consultada al inicio y antes de operaciones remotas; registrar solo versión/plataforma para medir adopción. Preparar un mensaje de actualización obligatorio y una URL estable de descarga.
2. Android: validar el AAB de mayor `versionCode` en pista interna con un tester licenciado, publicar en fases y comprobar instalación/adopción en Play Console. No retirar la integración Google Play ni sus IDs/base plans.
3. Windows: publicar un instalador actualizado, añadir aviso de versión mínima en el cliente y página de descarga, y fijar fecha de corte; actualmente no hay updater que garantice actualización silenciosa.
4. Auditar clientes en uso y revisar API/Auth logs de Supabase antes del corte. La instrumentación no debe registrar claves, JWT ni PII. Mantener una ventana de aviso y soporte documentada.
5. Primero retirar/actualizar los consumidores remotos que aún necesiten `service_role`; los endpoints obsoletos se eliminan en vez de migrarlos. Mantener solo `book-storage`, `translate-text` y `r2-orphan-collector` con `SUPABASE_SECRET_KEYS`; Paddle sigue pausado y no se reactiva aquí.
6. Repetir pruebas de login, refresh de sesión, sincronización, R2, traducción, entitlements, registro/verificación Google Play y funciones Edge. Verificar que no existan builds distribuidas que dependan de las claves legacy.
7. Con una nueva autorización específica y una ventana de mantenimiento, deshabilitar la pareja legacy y revocar el JWT Secret comprometido según el procedimiento oficial de Supabase. Monitorizar 401/403, login y soporte. La recuperación consiste en desplegar una clave moderna/código corregido; no reactivar una credencial comprometida.

## Preservación verificada

Antes del dry-run: 20 usuarios, 39 filas de libros, 14 notas, 38 archivos, 5 grants y 0 filas candidatas R2. Después: 21 usuarios (incluye la cuenta dedicada de smoke), las mismas 39 filas de libros, 14 notas, 38 archivos y 5 grants; 2 grants manuales siguen activos. La única diferencia adicional de datos fue el inventario esperado de 3 candidatos R2. Free permanece en 500.000.000 bytes/2 dispositivos y Premium en 10.000.000.000 bytes/dispositivos ilimitados.

La cuenta Auth de smoke es un usuario nuevo confirmado, sin correo saliente (`example.invalid`), con contraseña guardada cifrada fuera del repositorio en `D:\autumn-reader-backups\supabase-keys\production-auth-smoke-xzgyvydmoejtshfxjybi-20261130T005217Z.dpapi.json`. Login, `plan_catalog`, `get_user_entitlements`, `register_device` y `library_quota` respondieron HTTP 200; la cuota Free fue 500.000.000 bytes y el registro respetó el máximo de 2 dispositivos. Se revocaron los dos registros de dispositivo sintéticos al finalizar; el usuario de prueba y su perfil permanecen para el smoke desde la app.

## Decisión

- **R2 collector:** desplegado y probado en Production, sin operación física ni migración SQL.
- **Retirada de servicios:** preparada, pero no se ejecutó porque siguen activos endpoints remotos y no hay ventana de telemetría que pruebe cero clientes antiguos.
- **Claves legacy:** NO-GO para retirada ahora. Solicitar autorización para el corte únicamente después de cerrar el rollout obligatorio, medir adopción, retirar consumidores Edge obsoletos y validar el flujo Android/Windows actualizado.
- **Paddle:** permanece pausado; no hubo checkout, transacción ni webhook Live.

La prueba PGlite de revocación de dispositivos ya no ejecuta migraciones de billing-retirement ni extensiones cron alojadas; no se debe interpretar como una prueba específica de esas migraciones. La migración Lemon owner-scoped sigue pendiente y debe correr únicamente en la ventana de retirada con su inventario real y verificaciones antes/después.

## Actualización de corte controlado — 2026-11-30

Esta sección reemplaza los estados previos que indicaban que los endpoints y la migración de derechos seguían pendientes. La retirada autorizada se ejecutó en Production; la desactivación de las claves API legacy y la revocación del JWT signing secret comprometido **no** se ejecutaron.

## Post-corte — confirmación del propietario y smoke Production — 2026-11-30

El propietario respondió `LISTO` después de la guía Dashboard, confirmando que deshabilitó Legacy API keys y revocó el firmante JWT legacy. La lectura del Dashboard no está conectada a este entorno; no usé el endpoint que devuelve valores de API keys para validar el toggle. La autenticación nueva y los servicios sí se verificaron con la publishable key protegida por DPAPI.

Script repetible y saneado: `scripts/validate-supabase-production-postcut.ps1`. No imprime claves, contraseña, JWT ni datos de biblioteca; produce estados, cuotas y contadores.

Resultado real post-corte: login nuevo HTTP 200; dispositivo sintético registrado HTTP 200 (1/2) y retirado HTTP 200; logout HTTP 204. `plan_catalog`, `get_user_entitlements`, `library_quota`, `cloud_book_identities`, `sync_changes([])`, lectura RLS de `user_books` y `translate-text` usage dieron HTTP 200. La cuenta smoke siguió Free con 500.000.000 bytes y máximo 2 dispositivos; no contiene libros ni notas. `sync_changes` devolvió cero resultados. `book-storage` denegó un UUID válido inexistente con HTTP 403 esperado; no se probó descarga real porque la cuenta smoke no posee libros. La consulta de traducción fue solo de uso y no consumió cuota.

La lista remota volvió a mostrar únicamente `book-storage`, `translate-text` y `r2-orphan-collector`, activas. Después del corte se repitió el dry-run R2 sin redeploy: HTTP 200, Production, completo; 38 objetos inspeccionados, tres candidatos y los tres presentes, cero faltantes/elegibles/errores y cero borrados físicos. La ejecución actualiza únicamente el seguimiento de candidatos en PostgreSQL; no borra ni sobrescribe objetos R2. Script: `scripts/smoke-r2-orphan-production-postcut.ps1`. El query de datos confirmó dos grants manuales activos, seis filas archivadas, tres grants Lemon revocados, dos suscripciones y una compra Lemon históricas, 21 usuarios, 39 filas de libros y 14 notas.

El smoke prueba nuevas sesiones después de la revocación reportada; no prueba renovar una sesión antigua. Debe asumirse que los tokens firmados con el secret retirado requieren login nuevo. No se probó un cliente antiguo; sus builds deben actualizarse. Paddle y Google Play permanecen sin activación comercial. Tras la salud correcta de Auth y servicios, el incidente backend queda cerrado; Paddle puede retomarse desde la primera migración autorizada del contrato común.

Estado antes de la confirmación manual: el propietario autorizó el corte, pero el entorno no tenía sesión Dashboard ni token Management API con escritura. La subsección **Post-corte** más abajo registra que el propietario ejecutó después el cambio en Dashboard y respondió `LISTO`.

### Retirada ejecutada y preservación

- Eliminadas de Supabase Production las funciones `billing-checkout`, `billing-portal`, `lemonsqueezy-webhook`, `microsoft-store-subscriptions` y `ai-speech`. Se conserva fuera del repositorio un archivo restringido con sus fuentes para auditoría/recuperación puntual: `D:\autumn-reader-backups\legacy-functions-pre-retirement-20261130T011606Z.zip`, SHA-256 `DCBE12C6F427CDBA63582417CF42B8484013D49A8A167B82F2D0662E5D826D7C`.
- Retirados los seis secretos exclusivos de Lemon Squeezy y los tres secretos de configuración exclusivos de AI Speech. Se conservaron las credenciales AWS/R2 compartidas. Los valores no se leyeron ni registraron.
- Aplicada selectivamente `202611290001_retire_confirmed_lemonsqueezy_test_grants.sql` y registrada en el ledger. La migración archivó seis before-images (dos suscripciones, una compra y tres grants). Los registros históricos permanecen; únicamente los tres grants de las pruebas confirmadas por el propietario se revocaron con motivo `owner_confirmed_test_purchase_retired`.
- Postflight de solo lectura: tres grants Lemon revocados, seis filas archivadas, dos suscripciones y una compra Lemon preservadas, dos grants administrativos/manuales activos. Persisten 21 usuarios, 39 filas de libros y 14 notas; la cuenta sintética no tiene libros, notas ni dispositivos activos. No se borraron datos de usuarios ni objetos R2.
- El catálogo permanece Free: 500.000.000 bytes y dos dispositivos; Premium: 10.000.000.000 bytes e ilimitados. Paddle y Google Play no se habilitaron.

### Clientes y pruebas

- Portable Windows Production local (no publicado): `D:\autumn-reader\local-builds\AutumnReader-0.5.0-Windows-Production-Portable-20261129T235650Z.zip`, SHA-256 `90304F74704D33D3EB6072DF810BAFF3330DC9E1EECFBFE25112823099F976F2`. No tiene updater automático.
- AAB Production local versionCode 5012, confirmado por el agente Google Play con `sb_publishable` y sin la clave legacy: `D:\autumn-reader\local-builds\AutumnReader-0.5.0-Android-Production-5012-20261130T000952Z.aab`, SHA-256 `AB2F39E8A904E66BABDC5D7D51D66E504B0EF3917A517D74EB620FD6564668A4`. No se publicó; validar el certificado de upload y cargarlo a Internal testing antes de promoverlo. La disponibilidad local no equivale a distribución pública.
- Smoke autenticado Production posterior a la retirada: login HTTP 200; registro temporal de dispositivo HTTP 200; RPC de catálogo, entitlements y cuota HTTP 200; lectura RLS de biblioteca HTTP 200; `sync_changes` de cero operaciones HTTP 200; `translate-text` consulta de uso HTTP 200 sin consumir traducción. `book-storage` rechazó HTTP 403 un UUID aleatorio inexistente (esperado). Se limpió el dispositivo sintético. Postflight: cero dispositivos activos de esa cuenta.
- `r2-orphan-collector` dry-run: HTTP 200; 38 objetos inspeccionados, tres candidatos existentes, cero faltantes/elegibles, cero borrados físicos y cero errores. La consulta a `storage.objects` no cubre el bucket externo R2.
- Funciones activas: `book-storage`, `translate-text` y `r2-orphan-collector`. El código actual no invoca los cinco endpoints retirados; las versiones antiguas deben actualizarse, según aceptó el propietario. Los artefactos actuales no están publicados.

### Corte de claves comprometidas — estado anterior a la confirmación manual

En el preflight anterior al corte, el inventario mostraba `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`; el par legacy seguía habilitado. El `service_role` se considera comprometido. La confirmación del propietario y el smoke posteriores constan en **Post-corte**.

Deshabilitar las claves legacy impide a builds antiguos que incluyen `anon` usar Auth o APIs Supabase; los clientes actualizados con `sb_publishable` podrán reconectar después de instalarse. Revocar el JWT signing secret legacy invalida access tokens firmados con esa clave y puede requerir nuevo inicio de sesión. No se garantiza que los refresh tokens o sesiones existentes sobrevivan. Clientes con build nuevo podrán iniciar sesión otra vez; el build antiguo debe actualizarse. El contenido ya local debería seguir disponible, pero los cambios no sincronizados podrían requerir actualización y nuevo login para sincronizarse.

Procedimiento ejecutado por el propietario en Dashboard, proyecto Production `xzgyvydmoejtshfxjybi`:

1. **Settings → JWT Keys**: usar **Migrate JWT secret** para importar el firmante actual al sistema nuevo; luego **Rotate keys** para que Auth firme con la clave asimétrica actual. Rotar primero mantiene aceptados los JWT previos hasta que expiren.
2. **Settings → API Keys**: confirmar que `sb_publishable` y `sb_secret` están presentes y que los consumidores están migrados. No copiar claves privadas al chat.
3. En esa sección, deshabilitar **Legacy API keys** (anon y service_role como un par). Esto produce el corte inmediato para clientes viejos.
4. Volver a **Settings → JWT Keys** y, en **Previously used**, revocar el JWT secret legacy. Como incidente activo, hacerlo inmediatamente puede cerrar sesiones antes de que expiren sus access tokens; Supabase requiere que las claves legacy ya estén deshabilitadas.
5. Confirmar en Dashboard que el par está deshabilitado y el firmante viejo revocado; informar al operador para ejecutar smoke post-corte de login, sincronización/lectura, cuotas/entitlements y health de funciones.

Supabase documenta el corte del par legacy y la revocación separada de tokens JWT: [rotar una API key filtrada](https://supabase.com/docs/guides/security/rotate-leaked-api-keys), [JWT signing keys](https://supabase.com/docs/guides/auth/signing-keys), [migrar a las nuevas API keys](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys).

### Recuperación y continuación

- Distribuir el portable Windows y tramitar el AAB mediante Play Console/Internal testing. El dueño acepta que clientes viejos deban actualizarse; no se espera un período de adopción sin métricas.
- Si falla una comprobación tras el corte, corregir y distribuir el cliente con claves modernas, pedir actualización e inicio de sesión nuevo y revisar Auth/API logs. No reactivar credenciales comprometidas.
- El propietario completó los pasos Dashboard y el smoke Auth/servicios pasó según **Post-corte**. Paddle sigue pausado y se retomará desde la primera migración aprobada del contrato común; no hubo transacciones Live en esta etapa.
