# Propuesta: contrato unificado de derechos y catálogo por proveedor

**Estado:** implementación local lista para revisión cruzada. La migración solo se aplicó en bases descartables PGlite; no se aplicó a Staging ni Producción. No se editaron archivos del agente Paddle.

## Hallazgos del código y del preflight

### `public.plan_catalog()` y catálogo comercial

Hay tres cuerpos incompatibles de la misma función:

1. `202610180001_premium_entitlements.sql` consulta `commercial_offers` y hace `INNER JOIN` tanto con `premium_monthly` como con `premium_lifetime`. Si Lifetime pasa a no disponible, esa unión puede dejar el catálogo sin fila Premium.
2. `202611250001_google_play_billing.sql` cambia la función por precios de referencia estáticos (`399/3499`), lee `access_tiers`, devuelve `lifetime=null` y no respeta la disponibilidad de `commercial_offers`.
3. `202611260001_paddle_billing.sql` vuelve a cambiarla: obtiene mensual de `commercial_offers`, usa `LEFT JOIN` para Lifetime y no incluye el precio anual en el objeto Premium aunque crea `premium_annual`.

`202611250002_hide_lifetime_catalog_price.sql` solo pone a null el precio histórico del Lifetime en `private.plan_catalog`; por sí sola no desactiva `commercial_offers.premium_lifetime` ni cambia el `INNER JOIN` antiguo.

Preflight de Producción, solo lectura: proyecto `xzgyvydmoejtshfxjybi`, 26 migraciones aplicadas, máximo `202610180003`; aún no existe `private.google_play_purchase_tokens`. `access_tiers`, `commercial_offers`, `subscriptions` y `access_grants` existen. Las tablas privadas revisadas tienen RLS activo y niegan SELECT a `anon`/`authenticated`; `service_role` conserva SELECT. `public.plan_catalog()` es `SECURITY DEFINER`, ejecutable por authenticated y no por anon. `commercial_offers.premium_lifetime` figura disponible, y hay un grant activo de tipo purchase: **hay que preservar el derecho Lifetime y retirar la oferta comercial en una migración futura aprobada**. No se modificó nada.

La Producción actual conserva además filas históricas/providers ajenos a Google Play, incluidas suscripciones y grants Lemon y manuales. Se deben preservar; las migraciones Lemon no son parte del corte Google Play.

### Resolución de derechos y proveedores

- `private.subscriptions` identifica cada registro por `(provider, provider_subscription_id)`. Google Play, Paddle, Lemon y manual son filas independientes.
- `private.access_grants` tiene unicidad por `subscription_id`, `purchase_id` y `legacy_reference`. El trigger `sync_subscription_grant()` recalcula el grant asociado a **una** suscripción por su UUID. Cancelar, expirar o revocar esa suscripción no debe actualizar grants de otros proveedores.
- `private.effective_access_tier()` de `202610180001` resuelve Premium con `EXISTS` sobre cualquier grant Premium activo y no vencido. `private.user_entitlements()` usa el grant válido para describir el origen/periodo, mientras el tier se decide por todos los grants. Este es el contrato que debe conservarse.
- La definición anterior de `private.effective_plan_code()` en `202610040001` usaba una subconsulta escalar a `subscriptions`; dos suscripciones elegibles simultáneas podían producir “more than one row”. `202610180001` la reemplazó por el resolver basado en grants. Producción ya tiene hasta `202610180003`, pero la migración final debe comprobar que ese cuerpo siga instalado.
- `202610180001` mapea `active`/`trialing`, `canceled` con periodo futuro y `past_due` hasta `grace_until` a grants efectivos. Estados terminales vencen solo el grant ligado a esa suscripción. Este comportamiento mantiene Premium si aún queda otro grant válido.

### Cuotas, Lifetime, permisos

- `private.access_tiers` es la fuente actual de prestaciones: Free `500000000` bytes, `max_devices=2`; Premium `10000000000` bytes, `max_devices=NULL` (sin límite). `202611180001` fija esas cantidades.
- `private.plan_catalog` es una tabla de compatibilidad comercial anterior con filas `free/plus/pro/premium`; no debe usarse para decidir derechos. En Producción todavía expone montos/referencias antiguos, mientras `access_tiers` contiene los límites correctos. El finalizador debe mantener coherentes las cuotas legacy que aún consultan las funciones antiguas, sin borrar filas que puedan ser FK.
- Lifetime se retira de venta mediante `available=false` y precio público nulo; no se borran `purchases`, `access_grants`, referencias legacy ni historial. Los grants Lifetime válidos, que normalmente no tienen `valid_until`, siguen contando para Premium.
- Mantener RLS, ACL y grants actuales: tablas privadas solo para `service_role`; catálogos RPC solo authenticated; ninguna política amplia nueva.

## Propuesta de migración final y orden de despliegue

**No se puede garantizar el orden arbitrario dejando los dos `CREATE OR REPLACE public.plan_catalog()` actuales intactos y omitiendo un paso final:** el último cuerpo ejecutado gana. Sin editar ahora ningún archivo Paddle, la propuesta segura es:

1. Aplicar, en entorno aislado, las migraciones específicas de proveedor en cualquiera de estos órdenes:
   - Google Play → Paddle; o
   - Paddle → Google Play.
2. Para el corte inicial, las migraciones base históricas de ambos proveedores deben ejecutarse en cualquiera de los dos órdenes y la migración común queda después de ambas. Las bases ya aplicadas en Staging son historia inmutable: no se editan para cambiar su definición de `public.plan_catalog()`. El planificador `scripts/billing-migration-plan.mjs` agrega el propietario común automáticamente al final de cada secuencia permitida, de modo que el release no enumera a mano un finalizador. La prueba de gobernanza rechaza cualquier `CREATE FUNCTION public.plan_catalog()` fuera de las definiciones históricas congeladas y del propietario común actual.
3. La finalización define una sola vez las funciones comunes y mantiene el contrato actual del cliente:
   - `public.plan_catalog()` devuelve Free y Premium desde las dos filas `private.access_tiers`, sin consultar disponibilidad comercial. Devuelve mensual/anual de referencia y Lifetime nulo; si falta una fila obligatoria, falla cerrado y no devuelve un catálogo parcial. Mantiene permisos `authenticated` únicamente.
   - Precios de cobro no se toman de una cifra compartida: Paddle sigue validando sus price IDs y consulta Paddle Pricing; Google Play usa `ProductDetails`/precios localizados. Los centavos del catálogo son referencia de compatibilidad y no autorización de pago.
   - Las cuotas vienen de `access_tiers`; los valores legacy de `private.plan_catalog` quedan sincronizados para los consumidores antiguos.
   - `effective_access_tier()` conserva un `EXISTS` sobre grants válidos; `effective_plan_code()` delega al resolver; `user_entitlements()` calcula una sola respuesta por usuario y el origen visible no decide si se pierde otro grant.
   - El trigger mantiene el upsert por el `subscription_id` afectado; los handlers de cada proveedor siguen filtrando por su provider y clave de idempotencia.
4. Mantener ofertas mensuales/anuales genéricas activas solo como catálogo de producto; la disponibilidad de checkout por proveedor se valida en su integración (Play Catalog / Paddle price IDs y API). `premium_lifetime` queda no disponible. No sobrescribir secretos, price IDs, estado externo ni compras Paddle.
5. No recrear ni migrar grants en masa. Antes/después comparar agregados por provider/status y verificar grant por suscripción sin devolver PII. La migración actualiza catálogo/funciones/ACL solamente, salvo que una diferencia explícita y revisada requiera otra operación aprobada.

La implementación local está en `supabase/migrations/202611280001_unified_provider_billing_contract.sql`. Es una migración correctiva nueva; no edita migraciones históricas. En el estado remoto conocido, Staging ya aplicó ambas migraciones base y el contrato común está pendiente. Producción tiene ambas bases y el contrato pendientes. La secuencia selectiva de Producción debe aplicar las dos bases en cualquiera de los dos órdenes y luego el contrato común. No usar `supabase db push` global. Se excluyen `202611260002_retire_legacy_billing_provider.sql` y `202611270002_retire_confirmed_lemonsqueezy_test_rights.sql`.

El finalizador establece únicamente las cuotas de almacenamiento/dispositivos aprobadas, desactiva la oferta Lifetime sin borrar su fila, mantiene monthly/annual como importes de referencia y define el catálogo canónico. No modifica TTS, traducción, cuotas DeepL ni otros beneficios. Actualiza `effective_access_tier()` y `user_entitlements()` para que solo grants activos cuya ventana ya comenzó y no terminó concedan Premium. No crea ni reescribe grants, compras o suscripciones. El trigger preexistente conserva el upsert por `subscription_id`; cada proveedor opera sobre su propia fila.

La migración es transaccional e idempotente. **No está autorizada para Staging/Producción**: el agente Paddle debe revisar el diff y la matriz. Los seguimientos actuales de Paddle se incluyen en el plan generado antes del propietario común. Las migraciones nuevas de proveedor son aditivas y no vuelven a declarar el catálogo.

## Matriz de validación propuesta

| Caso | Preparación | Aserción |
|---|---|---|
| Doble orden | Planificador: Google→Paddle→propietario y Paddle→Google→propietario en DBs descartables | Igual definición/campos de `plan_catalog`, misma ACL y mismas filas de grants; el propietario se agrega automáticamente. |
| Dos proveedores | Paddle y Google Play activos simultáneamente para un usuario sintético | Tier Premium; límites 10 GB/ilimitados. |
| Expira un proveedor | Vencer/revocar solo el grant de Google Play mientras Paddle sigue válido, y al revés | Se conserva Premium por el otro grant; no se toca la suscripción/grant ajeno. |
| Último derecho expira | Sin otros grants activos | Free, 500 MB y dos dispositivos después de los vencimientos validados. |
| Lifetime histórico | Grant de compra/legacy válido más suscripción expirable | La oferta no aparece, el grant Lifetime sigue manteniendo Premium después de vencer la suscripción. |
| Cancelación/grace/hold | Cambios de Publisher en un solo token/proveedor | Retención hasta la fecha límite y revocación solo de ese grant; idempotencia frente a RTDN/reconcile. |
| Seguridad | Roles authenticated/anon y service_role | No hay lectura directa/escritura de privados por clientes; RPC pública con ACL original. |
| Cuotas | Resolver Free/Premium usado por almacenamiento y dispositivos | 500 MB/2 y 10 GB/ilimitados, sin alterar contadores ni datos. |

## Resultado de ejecución local (2026-11-28)

La batería automatizada está en `tests/unit/provider-unified-billing-migration.test.ts`, usa PGlite desechable y ejecuta las migraciones reales del repositorio sin conectarse a Supabase. También se ejecutó `tests/unit/plans.test.ts` para la compatibilidad del cliente. Resultado final y cualquier limitación de la simulación se registran en `docs/GOOGLE_PLAY_PADDLE_COORDINATION_REPORT.md`.

### Secuencia futura explícita

1. Backup restaurable y lectura de baseline de cada proyecto.
2. Aplicar solo las migraciones Google Play/Paddle requeridas, en el orden aprobado; excluir las dos migraciones de retiro indicadas arriba.
3. Generar la secuencia con `scripts/billing-migration-plan.mjs`; esta agrega el propietario común como paso final automáticamente. El pipeline debe cotejar el plan contra `schema_migrations` y aplicar solo los archivos no registrados.
4. Verificar catálogo, ACL/RLS, cuotas, grants de muestra por agregados, RTDN/reconciliación y funciones de ambos proveedores.
5. No promover a Producción hasta revisión cruzada completa y criterios GO.

Recuperación: un fallo antes del `COMMIT` se revierte transaccionalmente y no requiere restaurar un backup. Un fallo detectado después del `COMMIT` se corrige con una migración hacia delante revisada; no se recomienda un `down` destructivo. La restauración del backup es únicamente para recuperación ante desastre, con procedimiento controlado que preserve o reconcilie escrituras, pagos, notificaciones y eventos ocurridos después de la hora del respaldo.

### Rectificación y cobertura de regresión (2026-11-28)

- Las migraciones base `202611250001` y `202611260001` ya están aplicadas en Staging. No se reescriben. Las dos están pendientes en Producción. La garantía del corte inicial es convergencia al aplicar ambas bases en cualquier orden y ejecutar después `202611280001`.
- La migración compartida no puede impedir una ejecución manual fuera del migrador de una migración histórica congelada. La suite automatizada escanea todas las migraciones, admite exclusivamente la lista histórica y el propietario vigente, y bloquea cualquier definición adicional. El planificador añade el propietario sin intervención del operador para los cuatro órdenes autorizados; el release futuro debe consumir este plan y no mantener una lista paralela.
- PGlite prueba los cuerpos reales de estas migraciones en un motor PostgreSQL embebido, pero no sustituye PostgreSQL 17/Supabase para Vault, `pg_cron`, extensiones administradas, privilegios del entorno ni concurrencia. Los schedules Staging/Production y las migraciones destructivas se excluyen.
- El caso Production-shaped conserva TTS Premium en 25.000; el caso Staging-shaped conserva 0. DeepL y `service_quota_config` permanecen idénticos.
- Validación de referencias internas: `private.commercial_offers` y `public.plan_catalog()` devuelven referencias 399/3499. No valida precios externos. Paddle mantiene sus Price IDs y Play mantiene ProductDetails como autoridad de cobro.

## Lanzamientos comerciales independientes y preflight

El preflight actual de Staging, el ledger real, el plan simulado exacto, el estado agregado previo y los bloqueos se registran en [`STAGING_BILLING_CONTRACT_PREFLIGHT.md`](./STAGING_BILLING_CONTRACT_PREFLIGHT.md). El plan vigente devuelve solo `202611280001_unified_provider_billing_contract.sql`; permanece pendiente de autorización y de un backup restaurable de Staging.

Las migraciones base pueden instalarse conjuntamente sin activar los servicios de compra, con una salvedad: ambas editan el catálogo comercial genérico y redefinen temporalmente `public.plan_catalog()`. Google Play crea sus tablas/funciones y ofertas mensuales/anuales, desactiva Lifetime y reemplaza el RPC; Paddle agrega sus tablas/funciones, ofertas y otra definición del RPC. El contrato común debe ser el último cambio de catálogo.

La base Google Play no configura secretos/Vault, cron, URL de webhook/RTDN, conexión con Google Play Developer API ni Edge Functions. No inserta subscriptions, purchases, purchase tokens ni grants. `apply_google_play_entitlement()` y las funciones auxiliares quedan ejecutables únicamente por `service_role`; sus cuerpos no corren al crear la función. La base Paddle tiene el mismo límite operativo: no configura secretos, webhook remoto ni cron; `process_paddle_webhook_event()` es `service_role`-only y la creación de la función no procesa eventos ni otorga derechos.

Estrategia para fechas de lanzamiento diferentes: aplicar las dos bases de esquema en una sola ventana, inmediatamente seguidas por el contrato común; desplegar y configurar Paddle cuando esté listo. Mantener sin publicar el flujo comercial Android: no desplegar sus Edge Functions, secretos, RTDN, configuración de Publisher ni la versión de aplicación que habilita compras. Cuando Google Play se lance, la base ya está instalada y no se vuelve a ejecutar una migración histórica. Si la base faltara, el preflight la bloquea después del contrato; se requiere una migración forward-only revisada que no redefina el catálogo común. Esta estrategia deja las tablas/RPC de Google inertes con respecto a los compradores mientras Paddle puede operar.

Comprobación previa de solo lectura:

```powershell
$env:PGHOST = '...'
$env:PGPORT = '5432'
$env:PGDATABASE = '...'
$env:PGUSER = '...'
# Autenticación mediante pgpass/servicio seguro; no pasar la clave en argumentos.
node scripts/check-billing-contract-preflight.mjs --phase=before --target=production_initial --order=paddle,google_play
```

El chequeo lee `supabase_migrations.schema_migrations`, valida dependencias y plan, escanea las migraciones posteriores por redefiniciones, lee la definición efectiva del RPC y verifica cuotas, funciones, ACL, `SECURITY DEFINER`, `search_path`, RLS y SELECT directo. El modo `--phase=after` exige el contrato ya registrado y bloquea si la función efectiva o los permisos no coinciden. Es de solo lectura y no ejecuta migraciones. Requiere conectividad SQL de lectura suficiente; no usar `db push`.

### Validación sobre respaldo restaurado PostgreSQL 17.12

Se clonó la restauración local `restore_paddle_backup` en dos bases desechables WSL 2; no se volvió a descargar ni se modificó el respaldo fuente. En ambas se aplicaron las migraciones reales del repositorio y se repitió el contrato común. Google→Paddle→común y Paddle→Google→común pasaron en PostgreSQL 17.12 con `supabase_vault` disponible en el origen restaurado. Los resultados observaron Free 500.000.000 bytes/2 dispositivos, Premium 10.000.000.000 bytes/ilimitados, TTS Premium 25.000 y traducción 20.000, 2 suscripciones Lemon, 1 compra Lifetime y 2 grants administrativos activos antes/después. Se compararon hashes de los registros Lemon/admin y beneficios ajenos a Billing; todos coincidieron. Las verificaciones SQL de idempotencia, `plan_catalog`, grants independientes, ACL, RLS y `search_path` pasaron. No se activaron cron, webhooks, Edge Functions ni operaciones comerciales. Las bases de ensayo se descartan después de capturar los resultados; la restauración fuente permanece intacta.

Comando de validación PostgreSQL: `wsl.exe -d Ubuntu-24.04 -u root -- bash /mnt/d/autumn-reader-backups/verify-common-billing-pg17.sh`. Resultado: 2 escenarios aprobados, 0 fallidos. Comando de suite automatizada: `npx vitest run tests/unit/provider-unified-billing-migration.test.ts tests/unit/plans.test.ts tests/unit/billing-migration-governance.test.ts tests/unit/billing-contract-preflight.test.ts`; 4 archivos, 41 pruebas aprobadas, 0 fallidas, 0 omitidas.
