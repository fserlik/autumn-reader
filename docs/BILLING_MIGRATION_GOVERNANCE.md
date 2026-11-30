# Gobierno de migraciones de Billing

**Estado:** propuesta local para revisión independiente. No aplica migraciones ni autoriza cambios remotos.

## Propietario del contrato

- `supabase/migrations/202611280001_unified_provider_billing_contract.sql` es la versión actual propietaria de `public.plan_catalog()` y de la resolución compartida de Premium.
- `scripts/billing-migration-plan.mjs` construye la lista autorizada según el orden y los nombres exactos del ledger de migraciones aplicado, y agrega el propietario común automáticamente cuando corresponde. El comando imprime un plan; no ejecuta SQL ni llama a Supabase.
- `tests/unit/billing-migration-governance.test.ts` falla si aparece una nueva definición de `public.plan_catalog()` fuera de la lista histórica congelada y del propietario común. También exige que las secuencias de Google Play, Paddle y ambos órdenes terminen con el propietario.
- `npm test`/Vitest debe ser obligatorio en CI y en toda preparación de release de migraciones. La base descartable consume el plan generado en vez de enumerar manualmente el finalizador.

## Historial congelado y archivos modificables

Staging tiene registradas migraciones hasta `202611270004`; Production, hasta `202610180003`. Ninguna migración ya aplicada en cualquiera de los entornos se reescribe. Esto incluye las definiciones históricas de `public.plan_catalog()` en:

- `202610020001_account_plans.sql`
- `202610180001_premium_entitlements.sql`
- `202611250001_google_play_billing.sql`
- `202611260001_paddle_billing.sql`

También quedan congeladas las demás migraciones históricas de ambos proveedores, aunque Production todavía no las registre, y las dos migraciones de retiro excluidas:
`202611260002_retire_legacy_billing_provider.sql` y `202611270002_retire_confirmed_lemonsqueezy_test_rights.sql`.

La migración común `202611280001_unified_provider_billing_contract.sql` aún no está aplicada y puede recibir cambios locales antes de la aprobación y el primer despliegue. Una vez aplicada en cualquier entorno, queda congelada. Después de eso, los cambios al contrato se hacen en una nueva migración común forward-only con versión superior; nunca se edita una migración aplicada. Migraciones nuevas de proveedor pueden añadirse, pero no redefinir `public.plan_catalog()`.

## Secuencia autorizada

Para bases descartables nuevas, el plan admite cuatro secuencias de esquema:

1. Google Play → contrato común.
2. Paddle → contrato común.
3. Google Play → Paddle → contrato común.
4. Paddle → Google Play → contrato común.

El planificador agrega el contrato sin que quien invoca enumere esa migración. Las pruebas PGlite ejecutan el plan real en los cuatro casos y comparan respuesta del catálogo; además prueban actualizaciones Paddle posteriores para detectar cualquier reemplazo.

Para el corte inicial remoto de Producción solo se autoriza un lote que incluya ambas bases, en cualquiera de los dos órdenes, antes del contrato. No se autoriza instalar una sola base histórica en Producción y después agregar la segunda: las migraciones base contienen definiciones antiguas que pueden reemplazar el catálogo cuando el contrato ya fue aplicado. El planificador exige ambas bases para `--target=production_initial`. En Staging, donde todas las migraciones de esquema de ambos proveedores ya están registradas y el contrato no, el plan correcto es solamente el propietario. La entrada `--applied=` recibe los nombres exactos del ledger, no una declaración resumida `provider installed`; para inspeccionar un entorno, el pipeline debe leer `schema_migrations` en modo solo lectura y pasar esos nombres. Si el contrato ya figura aplicado, solo se acepta un proveedor cuyos archivos de esquema completos también estén en el ledger; una adición parcial falla cerrado.

Después de que el contrato figure aplicado, intentar agregar otra base histórica falla cerrado. El segundo proveedor deberá entrar mediante una migración forward-only revisada que no contenga el DDL heredado de `public.plan_catalog()`. El test automatizado reproduce y rechaza el caso incremental inseguro.

Las migraciones de scheduler son específicas del entorno y no forman parte del bundle de esquema descartable:

- Staging: `202611260004_schedule_paddle_reconciliation.sql` y `202611270004_schedule_google_play_reconciliation.sql`.
- Paddle Production: `202611270003_paddle_live_reconciliation_schedule.sql`, solo con autorización de Production separada.
- Falta una migración de scheduler Google Play exclusiva de Production; no se debe reutilizar `202611270004`, que apunta explícitamente a Staging.

El plan excluye siempre las migraciones de retiro Lemon/legacy indicadas arriba. No se usa `db push` global para evitar incorporar migraciones ajenas. Ejemplo Production inicial (solo listar, no ejecutar): `node scripts/billing-migration-plan.mjs google_play paddle --target=production_initial`. Para Staging, el pipeline invoca `node scripts/billing-migration-plan.mjs google_play paddle --applied=<lista separada por comas> --target=staging`, pasando todos los nombres exactos de ambas listas de `PROVIDER_SCHEMA_MIGRATIONS`; si el ledger no contiene todavía el propietario común, el comando debe emitir únicamente `202611280001_unified_provider_billing_contract.sql`. Los argumentos posicionales `google_play paddle` son obligatorios. El pipeline obtiene `schema_migrations` en modo solo lectura y pasa ese estado explícitamente. Si no puede probar el estado del propietario o de cada archivo de proveedor, se detiene. No se debe ejecutar a mano una lista copiada de la documentación.

## Cambios futuros del contrato

1. Actualizar únicamente la última migración común no aplicada; si ya se aplicó, crear un nuevo archivo común forward-only.
2. No duplicar el cuerpo de `public.plan_catalog()` en migraciones específicas de proveedor. Cambios provider-specific deben modificar solo sus tablas/funciones propias.
3. Añadir el nuevo contrato al manifiesto/planificador y reemplazar el propietario actual como versión final; conservar el anterior en la lista histórica congelada.
4. Actualizar pruebas PGlite de ambos órdenes, instalaciones individuales, ACL/RLS, derechos mixtos, TTS/cuotas, idempotencia/rollback y consumidores Android/Windows.
5. Ejecutar el escáner de propiedad y la suite completa; entregar diff/resultados al agente Paddle. Requerir segunda revisión antes de planificar Producción.
6. Ninguna aprobación de tests autoriza despliegue. Una migración remota requiere autorización explícita independiente.

## Evidencia y bloqueos conocidos

- La preflight Production solo lectura encontró 25.000 caracteres de TTS cloud para Premium; Staging conserva 0. El propietario común actual conserva ambos valores y solo normaliza almacenamiento/dispositivos. La prueba correspondiente protege esa diferencia configurada.
- La interrupción de conexión durante checkout sigue pendiente de una reproducción manual con licencia de prueba; las renovaciones/expiraciones RTDN observadas son flujos normales.
- Las migraciones Staging/Production, credenciales, schedulers y secretos no fueron modificados.

**NO-GO** hasta completar revisión Paddle, prueba manual de red, preflight GCP/Publisher Production y autorización independiente de cualquier despliegue.
