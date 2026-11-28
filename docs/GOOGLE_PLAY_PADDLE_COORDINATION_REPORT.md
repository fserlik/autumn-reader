# Informe de coordinación: Google Play Billing y Paddle

**Preparado para compartir con el agente Paddle.** No enviado automáticamente. No se modificaron archivos Paddle ni datos/configuración de ningún proveedor.

## Hallazgo que requiere acuerdo

Las migraciones de Google Play y Paddle redefinen `public.plan_catalog()` y el resultado depende del orden:

- `202610180001_premium_entitlements.sql`: exige por `INNER JOIN` que Lifetime esté disponible para devolver el catálogo Premium.
- `202611250001_google_play_billing.sql`: devuelve Premium con precios de referencia 399/3499 desde `access_tiers`, Lifetime nulo, sin consultar disponibilidad de ofertas.
- `202611260001_paddle_billing.sql`: devuelve mensual desde `commercial_offers`, Lifetime por `LEFT JOIN`, pero no devuelve un campo anual aunque inserta `premium_annual`.
- `202611250002_hide_lifetime_catalog_price.sql` solo limpia un precio legacy; no apaga la oferta Lifetime.

Google Play y Paddle sí deben seguir compartiendo el **tier de derechos**, no la identidad de sus transacciones ni sus precios efectivos. `private.subscriptions` tiene identidad `(provider, provider_subscription_id)`; el trigger crea/actualiza el grant que apunta a ese subscription_id. `private.effective_access_tier()` de `202610180001` usa existencia de cualquier `access_grants` válido y ofrece el comportamiento requerido para varios proveedores. Una definición anterior en `202610040001` selecciona una suscripción con subconsulta escalar y no es segura ante más de una fila; la versión de 20261018 la reemplaza.

## Propuesta para integración

1. Acordar un cuerpo canónico de `public.plan_catalog()` que se instale **después** de las migraciones de ambos proveedores. Aplicar Google→Paddle→unificador y Paddle→Google→unificador en una base de prueba y comprobar mismo resultado. Si una migración posterior reemplaza la función, volver a ejecutar el unificador o cambiar en el futuro esa migración para invocar un helper común.
2. Mantener precios efectivos separados: `Paddle pricing-preview` y sus price IDs siguen siendo autoridad para Paddle; Google Play `ProductDetails`/Publisher para Play. `private.commercial_offers` puede conservar importes de referencia, pero no se debe usar como validación de pago cross-provider.
3. `private.access_tiers` sigue siendo la fuente de cuotas: Free 500.000.000 bytes/dos dispositivos; Premium 10.000.000.000 bytes/sin límite de dispositivos. La tabla legacy `private.plan_catalog` puede mantenerse sincronizada por compatibilidad, sin resolver derechos desde ahí.
4. Retirar Lifetime solo de nuevas ofertas (`commercial_offers.available=false`, catálogo público sin precio), dejando intactos compra/grant/reference legacy. En producción read-only se encontró una oferta Lifetime todavía disponible y un grant activo de tipo purchase; no eliminar/revocar ese grant.
5. Cancelación/vencimiento/revocación de un proveedor solo debe recalcular el grant asociado a su `subscription_id`. Si cualquier otro grant Premium sigue válido, el usuario sigue Premium. No emitir update de plan Free a nivel de usuario.
6. Mantener RLS/ACL actuales, idempotencia y claves por proveedor. Cambios de catálogo no deben abrir permisos a tablas privadas ni modificar eventos/cuentas/price IDs Paddle.

## Baseline Production verificado (solo lectura)

- Ref `xzgyvydmoejtshfxjybi`: 26 migraciones, máximo `202610180003`; las tablas comunes existen, pero `private.google_play_purchase_tokens` aún no.
- Las tablas privadas de grants, tiers, offers y subscriptions tienen RLS activo; SELECT de `anon` y `authenticated` denegado, `service_role` permitido. `public.plan_catalog()` es security definer y authenticated-only.
- `access_tiers`: Free 500 MB/dos dispositivos, Premium 10 GB/ilimitados.
- Catálogo legacy `private.plan_catalog` mantiene filas Free/Plus/Pro/Premium y precios antiguos; `commercial_offers.premium_lifetime` continúa disponible. Las ofertas y el catalog RPC deben unificarse sin borrar las filas de compatibilidad.
- El inventario de grants incluye derechos activos por suscripción, uno manual y uno de compra. La consulta de proveedores muestra Lemon y manual; no hay filas Paddle ni Google Play en las suscripciones actuales. Producción conserva derechos Lemon/manual; Google Play y Paddle no deben normalizar ni retirar esos derechos. No se devolvieron identificadores de usuarios.
- Hay 17 migraciones locales posteriores al máximo remoto, mezclando proveedores/cambios de producto. No correr `db push` global ni incluir migraciones ajenas.

## Acción solicitada al agente Paddle

- Revisar estos hallazgos y confirmar el contrato/orden final de `plan_catalog()` antes de proponer integrar su migración con Google Play.
- No cambiar en este informe ni en este turno migraciones Paddle, oferta/precio externo, secrets, funciones remotas ni suscripciones.
- Entregar el diff/schema que deberá preservar el finalizador común, para poder revisar ambos órdenes en una base desechable antes de un cambio remoto.

## Implementación local para revisión cruzada

- Migración correctiva: `supabase/migrations/202611280001_unified_provider_billing_contract.sql`. Se creó una versión nueva y no se reescribió historial ya aplicado.
- Prueba automatizada: `tests/unit/provider-unified-billing-migration.test.ts`; corre las migraciones reales en PGlite local descartable.
- Contrato esperado: Free + Premium; monthly 399, annual 3499 y Lifetime null; importes de referencia no gobiernan precios efectivos Paddle/Play. Beneficios del RPC salen de `private.access_tiers`.
- Lifetime queda `available=false`; la migración no borra ni actualiza compras/grants.
- `effective_access_tier` exige grant Premium activo con `valid_from <= now()` y fecha de fin futura o abierta. `user_entitlements` selecciona del mismo conjunto válido.
- El finalizador no modifica triggers del proveedor; trigger existente mantiene grant por `subscription_id`. No se modificaron archivos, Edge Functions ni migraciones Paddle.
- Aplicación exclusivamente local/desechable por ahora. Sin cambios remotos, secretos, catálogo externo, Producción, Paddle, Lemon ni R2.

### Evidencia de ejecución

- **PASS:** `npx vitest run tests/unit/provider-unified-billing-migration.test.ts tests/unit/plans.test.ts` — 2 archivos, 22 pruebas aprobadas.
- **PASS:** `npx tsc --noEmit` — exit code 0.
- **PASS:** Google→Paddle y Paddle→Google con finalizador al final; instalación solo Google y solo Paddle; respuestas JSON idénticas.
- **PASS:** fixtures Production-shaped y Staging-shaped convergen en definición de función, respuesta JSON y ACL (`SECURITY DEFINER`, authenticated sí, anon/public no). Las cuotas quedan Free 500.000.000 bytes/2 dispositivos y Premium 10.000.000.000 bytes/sin límite.
- **PASS (audit fuente de cobros):** Paddle checkout usa `priceId` y Paddle pricing usa `configuredPrice("monthly"/"annual")`; esos flujos no consultan `commercial_offers.price_usd_cents`. Los valores 399/3499 del catálogo se mantienen como referencia. Google Play conserva `ProductDetails` como origen de precios de compra.
- **PASS:** dos grants de suscripción independientes; expirar cada proveedor afecta solo su grant. Lifetime se desactiva comercialmente pero el grant purchase histórico conserva Premium. Grants legacy Lemon y manual permanecen.
- **PASS:** re-ejecución idempotente y transacción fallida con rollback. RLS y permisos privados continúan restringidos.
- **PASS (contrato de cliente):** `plans.test.ts` valida el consumo de RPC compartido; no se cambiaron `src/services/plans`, tipos, Kotlin ni cliente Windows. Ambos usan `get_user_entitlements` y `plan_catalog` mantiene `PlanDefinition`.
- **BLOCKED (binarios):** no hay AAB 5010 ni portable Windows en el workspace para instalación end-to-end. La validación fue de esquema/API y pruebas del cliente fuente, no sobre esos binarios.
- **Nota de ejecución:** una primera corrida excedió el timeout de 30 s por los cuatro esquemas completos PGlite; el test recibió un límite de 70 s y la corrida final terminó en PASS. Se corrigieron también dos fallos del fixture antes de la corrida final.

### Puntos para que Paddle revise

1. Validar que el cuerpo `public.plan_catalog()` y el esquema JSON siguen siendo compatibles con todas las versiones de cliente activas.
2. Confirmar que `commercial_offers.price_usd_cents` es solo referencia; los cobros Paddle usan sus price IDs/API y Google Play usa ProductDetails/Publisher.
3. Revisar que filtrar grants por `valid_from <= now()` no contradice reglas de Paddle en suscripciones programadas.
4. Confirmar el orden obligatorio: migraciones específicas de ambos proveedores y finalizador común al final. Toda migración posterior que redefina la función compartida debe invocar este contrato.
5. Revisar el alcance de cuotas/beneficios y los resultados de ambos ordenes, grants mixtos, Lifetime histórico, ACL/RLS, rollback e idempotencia.
6. Emitir aprobación o lista concreta de cambios; mientras no exista, el estado permanece **NO-GO**.

### Hallazgo adicional de preflight Production (solo lectura)

En la revalidación independiente del 2026-11-28, Production reporta `premium.cloud_tts_monthly_characters=25000`, mientras Staging reporta `0`. La versión local actual de `202611280001` conserva el valor de cada entorno y solo normaliza límites de almacenamiento/dispositivos. La prueba `production and staging TTS/translation benefits remain unchanged` lo verifica. El reviewer debe revisar esta corrección antes de cualquier migración remota.

Los artefactos preexistentes 5010 y Windows Staging Portable se localizaron y pasaron verificaciones estáticas de endpoint/ref Staging y de campos/RPC del contrato. Producción fue consultada con `--read-only`: 26 migraciones (máximo `202610180003`), RLS/ACL esperados, Lifetime disponible y usado por la definición actual de catálogo, grants Lemon/manual/purchase que deben preservarse, y sin tablas ni filas de suscripción Google Play/Paddle. No se leyeron valores de secretos. Google Cloud CLI no está instalado; Publisher/Pub/Sub/OIDC Production quedan pendientes de credenciales y herramienta apropiadas.

Los artefactos encontrados son AAB 5010 y Windows Portable Staging, con hashes registrados en `progreso.md`. Pasan checks estáticos de Staging/no-Production, RPCs y campos del catálogo. El AAB se valida con versionCode 5010 y Billing bridge; el portable tiene perfil `app.autumnreader.reader.staging`.

La prueba de interrupción de conexión sigue **PENDIENTE**: en Staging solo hay eventos de compra/renovación/vencimiento procesados normalmente; no existe evidencia de que se cortara conectividad durante checkout. No hubo cambios remotos.

## Prevención de regresiones y contrato de migraciones

- Propietario único actual: `202611280001_unified_provider_billing_contract.sql`.
- La batería `tests/unit/billing-migration-governance.test.ts` permite solo las cuatro definiciones históricas congeladas y el propietario común; cualquier redefinición nueva fuera de la lista falla en Vitest.
- `scripts/billing-migration-plan.mjs` construye el orden autorizado para Google Play, Paddle o ambos órdenes, y agrega el propietario automáticamente. `provider-unified-billing-migration.test.ts` aplica este plan en PGlite; incluye seguimientos Paddle antes y después del contrato.
- Migraciones históricas aplicadas se congelan. `202611280001` puede cambiarse mientras siga sin aplicar; una vez aplicado, cambios futuros van a una nueva migración común forward-only. Nunca se modifica un archivo aplicado.
- Más detalle de archivos congelados/modificables, bundles, schedules por entorno y actualización futura: `docs/BILLING_MIGRATION_GOVERNANCE.md`.
- El planificador no despliega ni ejecuta SQL remoto. Las dos migraciones de retiro Lemon/legacy y los schedules de Staging no entran en el bundle de esquema.

## Trazabilidad del portable Windows Staging

- El hash antiguo `74E5A26D…A01AC67` quedó registrado el 2026-11-27 para la primera compilación. Esa entrada confirma build 0.5.0, endpoint Staging y ausencia de Production; por la secuencia de progreso antecede al arreglo de aislamiento Tauri/Auth. El ZIP ya no está presente, solo se encontró el archivo actual. No es posible reexaminarlo ni asociarlo con un commit.
- El hash vigente `3319F438…650C646` corresponde al ZIP en `local-builds`, modificado el 2026-11-28 00:35:07 UTC; `build-info.txt` registra assets de 00:33:05 UTC, perfil Tauri Staging y ref Staging. Incluye el aislamiento de perfil/Auth y el fallback Staging endurecido, según el historial local. Endpoints y contrato compilado pasan inspección estática.
- Ninguno de estos builds contiene commit ID o hash del árbol fuente. El HEAD actual `ffb7e632…` no acredita ninguno: el build-info no registra el estado sucio/limpio al compilar y el segundo build contiene cambios de trabajo locales. Se registra la limitación en `docs/WINDOWS_STAGING_ARTIFACT_PROVENANCE.md`; certificación formal bloqueada por procedencia, sin recompilar.

La propuesta completa y matriz de casos están en `docs/PROVIDER_UNIFIED_BILLING_MIGRATION_PROPOSAL.md`. Este informe no es aprobación de despliegue ni de migración, y no se envió automáticamente al agente.

## Revisión correctiva independiente — 2026-11-28

Este addendum reemplaza los resultados de prueba anteriores que describían cobertura incompleta. La migración común sigue local y no fue aplicada a Supabase Staging ni Producción.

- `202611250001_google_play_billing.sql` y `202611260001_paddle_billing.sql` contienen definiciones históricas de `public.plan_catalog()`. Ya están aplicadas en Staging, por lo que no se editaron. En Producción ambas figuran pendientes según el inventario de solo lectura; el plan selectivo es aplicar ambas en cualquiera de los dos órdenes y luego `202611280001_unified_provider_billing_contract.sql`.
- No se afirma que el finalizador pueda impedir una reejecución manual de migraciones históricas. Las migraciones posteriores al contrato se someten a una prueba estática que rechaza nuevas redefiniciones de `public.plan_catalog()`. La incorporación futura de proveedores debe ser aditiva. El requisito «contrato común antes de volver a ejecutar una base histórica que redefine el catálogo» no es compatible con mantener intacta esa historia; ese orden queda expresamente fuera de la secuencia autorizada.
- Corrección SQL: la migración común ya no cambia `cloud_tts_monthly_characters`. Se verifican fixtures Production-shaped (Premium=25.000) y Staging-shaped (Premium=0), junto con cuotas de traducción/DeepL conservadas.
- Los fixtures representan `private.subscriptions` Lemon con IDs 2587096/2619082, `private.purchases` Lifetime con orden 9795341, grants vinculados, dos grants administrativos y registros de Paddle/Google Play. Se comparan snapshots completos, incluyendo timestamps, y se comprueba expiración/revocación independiente.
- Validación de precios internos de referencia: 399/3499 centavos; Lifetime no vendible pero preservado. No se validaron recursos externos Paddle ni Google Play con SQL local.
- Seguridad ampliada: ACL por rol para las cuatro funciones relevantes, `SECURITY DEFINER`, `search_path` vacío, permisos de tablas privadas y estado RLS.
- Rollback corregido en la propuesta: antes del commit, rollback transaccional; después del commit, migración correctiva hacia delante; restauración de backup solo para desastre y reconciliando escrituras/pagos/eventos posteriores.
- **PASS:** `npx vitest run tests/unit/provider-unified-billing-migration.test.ts tests/unit/plans.test.ts` — 2 archivos, 26 pruebas, salida 0 (91.32 s). PGlite no reemplaza una ejecución contra PostgreSQL 17/Supabase real.
- La instancia local WSL2 no respondió a `wsl.exe -d Ubuntu-24.04 -- psql --version` durante 30 s; se interrumpió sin cambios. No se afirma validación PostgreSQL 17 adicional.
- No se alteraron migraciones específicas de proveedor, Edge Functions, Google Play Android, Staging, Producción, compras o derechos remotos. Las migraciones destructivas Lemon siguen fuera del plan.

**Resultado propuesto para nueva revisión independiente: APROBADO CON OBSERVACIONES.** El corte actual converge si ambas bases históricas preceden al contrato. No hay garantía técnica contra una reejecución manual de esas migraciones viejas; el plan de despliegue y la gobernanza deben hacer cumplir el orden y el test estático cubre únicamente versiones posteriores.

## Validación final, lanzamientos separados y protección de despliegue — 2026-11-28

### Servicios inactivos al aplicar las bases

Inspección de solo lectura de `202611250001_google_play_billing.sql` y `202611260001_paddle_billing.sql`: ambas son migraciones de esquema, pero cambian ofertas genéricas y redefinen temporalmente `public.plan_catalog()`. Google Play crea tablas de tokens, cuentas y notificaciones y funciones `SECURITY DEFINER`; no configura Vault/secretos, cron, RTDN/webhook URL, Publisher API ni Edge Functions. No inserta compras, suscripciones o grants existentes. Su función de aplicar derechos es invocable solo por `service_role`; definir su cuerpo no lo ejecuta. Paddle crea tablas/functions de facturación; no configura credenciales, cron ni un destino webhook, y su procesador de eventos también queda `service_role`-only. Los cambios de catálogo no deben interpretarse como activación del checkout.

Decisión: coinstalar ambas bases y el contrato común en el mismo corte de esquema. Paddle puede tener su activación comercial antes: mantener sin configurar/desplegar el runtime comercial Google Play (Edge Functions, secretos, RTDN/Publisher y cliente Android de compra). Google Play se activa posteriormente sin volver a aplicar su base histórica. Si esa base está ausente después del contrato, el preflight bloquea; solo se permite una migración forward-only nueva y revisada, que no redefina el catálogo.

### Comprobación automática previa

Nuevo `scripts/check-billing-contract-preflight.mjs`, estrictamente de lectura SQL (`BEGIN READ ONLY`/`ROLLBACK`): obtiene el ledger, compara dependencias/orden con los bundles y el plan compartido, escanea definiciones del catálogo en fuentes locales, obtiene `pg_get_functiondef(public.plan_catalog())`, verifica el JSON efectivo y valida los atributos/ACL de resolvedores, ACL/RLS de tablas, cuotas y ofertas internas. `--phase=after` falla si la migración común no consta, una base/schema requerido falta, la función fue sobrescrita o seguridad/datos de catálogo no coinciden. La autenticación se toma del entorno PostgreSQL o `pgpass`; la salida saneada no imprime credenciales. No se conectó a Staging ni Producción durante este turno.

### Prueba PostgreSQL 17 sobre restauración existente

- Origen: base local aislada `restore_paddle_backup`, PostgreSQL 17.12, restauración completa verificada previamente con `supabase_vault` v0.3.2. El dump cifrado fuente no se volvió a descargar, descifrar ni modificar.
- Ensayo realizado en clones desechables locales `autumn_contract_gp_first` y `autumn_contract_paddle_first`; no se modificaron los datos de `restore_paddle_backup`.
- **PASS Google Play→Paddle→contrato común:** SQL real aplicó y confirmó las tres migraciones; Premium/Free correcto; atributos TTS/traducción conservados; Lifetime no disponible; 2 suscripciones Lemon, 1 compra Lifetime y 2 grants administrativos activos; hash de derechos/registros históricos igual antes/después; ejecución repetida del contrato no cambió tablas/timestamps; aserciones PostgreSQL de grants cruzados, ACL, `SECURITY DEFINER`, `search_path`, RLS y permisos pasaron.
- **PASS Paddle→Google Play→contrato común:** mismas aserciones y valores que el orden anterior.
- Prueba sintética PostgreSQL: dos grants de proveedores distintos confieren Premium; expirar Google Play conserva el grant Paddle; expirar después Paddle devuelve Free. Solo afectó usuarios/filas sintéticos de los clones.
- No hubo webhooks, RTDN, cron, llamadas externas, secretos ni operaciones comerciales. La base parcial Windows de una restauración previa no se usó como evidencia; la prueba se ejecutó contra la restauración completa WSL 2.

### Evidencia final y veredicto

- Comando: `npx vitest run tests/unit/provider-unified-billing-migration.test.ts tests/unit/plans.test.ts tests/unit/billing-migration-governance.test.ts tests/unit/billing-contract-preflight.test.ts` — **4 archivos, 41 aprobadas, 0 fallidas, 0 omitidas**; exit 0.
- Comando PG17: `wsl.exe -d Ubuntu-24.04 -u root -- bash /mnt/d/autumn-reader-backups/verify-common-billing-pg17.sh` — **2 escenarios aprobados, 0 fallidos**. Copias desechables derivadas de la restauración completa local. Los conteos baseline confirmados fueron 2 suscripciones Lemon, 1 compra Lifetime, 3 grants enlazados y 2 grants administrativos activos. Hashes de filas Lemon/admin y prestaciones ajenas a Billing iguales antes/después.
- La instancia fuente `restore_paddle_backup` conserva sus 26 migraciones y los registros anteriores; solo se eliminaron las dos bases temporales del ensayo. La instancia Windows parcial iniciada para diagnóstico fue detenida. No se repitió descarga del dump.
- El preflight nuevo se validó por análisis estático, sintaxis y pruebas unitarias. No se ejecutó contra Staging/Producción; la conexión remota y cualquier autorización de despliegue quedan fuera de este trabajo.
- Las bases de proveedores son inertes respecto a sus servicios mientras no se configuren/deployen sus componentes externos. El SQL sí actualiza ofertas de referencia y redefine temporalmente el RPC: el contrato común debe ser el último paso de esquema.

**Veredicto del contrato común: APROBADO.** La propuesta es válida para el corte de esquema, con requisito de aplicar ambas bases históricas antes del contrato y utilizar el preflight. **Autorización de despliegue comercial: NO OTORGADA.** No hubo cambios en Staging/Producción, secretos, cron, webhooks o proveedores externos.

### Revisión final de gobernanza (2026-11-28)

El agente Paddle completó la revisión independiente de solo lectura del planificador con ledger exacto y las reglas de secuencia: confirmó PASS para el bloqueo del corte incompleto de Staging, la inclusión de ambos proveedores en el corte inicial de Production y el rechazo de bases históricas agregadas tras el contrato. En la pasada final reportó y luego verificó una corrección documental: el ejemplo CLI de Staging ahora incluye `google_play paddle`, ambos argumentos posicionales obligatorios. **PASS de revisión cruzada local**; no implica aprobación ni autorización de cambios remotos.

## Integración controlada en el worktree Google Play — 2026-11-28, Linux

El commit aprobado `4056e1256776a12473b17d672b720a53d02d556c` ya es HEAD/ancestro del worktree; no se hizo cherry-pick duplicado. Se verificaron SHA-256 del contrato SQL, planificador, preflight y tres suites: coincidencia exacta con los seis blobs aprobados. Los dos documentos compartidos conservan añadidos operativos posteriores; diferencias de CRLF/LF no se trataron como cambios de implementación. Informe saneado en `reports/google-play-common-package-linux-review.json` (ignorado). No se sobrescribieron cambios independientes ni se reimplementó el contrato.

El usuario eligió acceso seguro Linux y proporcionó la credencial mediante prompt oculto local, no chat. Nueva consulta Session Pooler Staging PASS, PG17.11/read-only; preflight aprobado PASS real, solo contrato común pendiente. Backup cifrado Staging y suplemento cron coinciden con SHA-256 del manifiesto; restore PostgreSQL17.12 previo PASS preservado sin repetirlo ni afirmar nuevo descifrado DPAPI.

Estrategia Production vigente: ambos esquemas y contrato común en el mismo corte; activación comercial exclusivamente Google Play. Ningún runtime Paddle, secreto, webhook o cron Paddle se configura. La propuesta operativa está en `GOOGLE_PLAY_PRODUCTION_INFRASTRUCTURE_PLAN.md`. Se excluyen retiros Lemon y schedules Staging/Paddle Production. Ninguna escritura remota autorizada ni ejecutada.

Validación Linux focal del paquete integrado: 2 archivos/15 pruebas PASS, 0 fallidas/omitidas (`billing-migration-governance` y `billing-contract-preflight`). Dependencias nativas Rollup/esbuild Linux colocadas únicamente en /tmp; package/lock no modificados. Preflight remoto Staging PASS real repetido tras el ensayo del tester. No hubo migración ni configuración remota por el agente. Compra/restauración del usuario produjeron el RTDN y actualizaciones normales; restauración offline/online PASS, corte previo a primera sincronización pendiente. Nuevo diseño operativo: ambos esquemas estructurales y solo runtime Google Play; Paddle permanece desactivado en Production.
