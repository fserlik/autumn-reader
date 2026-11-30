# Retirada coordinada de Lemon Squeezy

Estado: preparada localmente; no desplegada. No modificar Producción hasta una autorización de corte independiente.

## Decisión y alcance

El propietario confirmó que las suscripciones `2587096`, `2619082` y la orden Lifetime `9795341` fueron pruebas propias y que Lemon Squeezy nunca tuvo clientes reales. Por esa confirmación, la auditoría de la API de Lemon no es requisito para Paddle Live. No se consultaron ni modificaron recursos externos de Lemon en esta preparación.

La nueva migración `202611290001_retire_confirmed_lemonsqueezy_test_grants.sql` reemplaza como candidata a `202611270002_retire_confirmed_lemonsqueezy_test_rights.sql`; no se debe aplicar ambas. También queda excluida permanentemente `202611260002_retire_legacy_billing_provider.sql`, porque elimina filas históricas.

La migración nueva:

- exige el inventario exacto de dos suscripciones y una compra confirmadas por el propietario;
- exige exactamente dos grants de suscripción y uno de compra enlazados a esas operaciones;
- archiva antes de modificar los tres grants;
- revoca solo esos grants y conserva `private.subscriptions`, `private.purchases` y el historial existente;
- compara una instantánea JSON completa de todos los demás grants antes y después, incluidos los administrativos, otros proveedores, derechos futuros, vencidos y revocados;
- aborta transaccionalmente ante inventario distinto, motivo de revocación previo incompatible o cualquier cambio en grants fuera del alcance.

En la lectura de Producción del 2026-11-29, los dos grants administrativos independientes aparecen como un grant `source_type=manual` sin suscripción y otro grant enlazado a una suscripción cuyo proveedor es `manual`. El agregado de grants externos al alcance debe permanecer idéntico; no se presume que solo exista un derecho administrativo por el valor de `source_type`.

## Paquete de retirada

### Código

- Eliminar el endpoint `lemonsqueezy-webhook` y sus pruebas exclusivas.
- Retirar Lemon de checkout, portal, selección del proveedor, callbacks y fallbacks en frontend/backend. Mantener `paddle-*` y Google Play sin cambios.
- Quitar SDK/dependencias, precios/variantes, enlaces, traducciones y textos comerciales Lemon/Lifetime que sigan en rutas activas. Conservar menciones solo en migraciones inmutables, auditoría, este runbook o un rollback temporal autorizado.
- Mantener el sistema compartido de entitlements y el contrato `public.plan_catalog()`; no crear un resolver paralelo ni eliminar Lifetime histórico de los derechos existentes.

### Producción, en una ventana coordinada después de validar Paddle Live

1. Comprobar que Paddle Live schema, funciones, secretos, webhook y reconciliación están listos. Retirar del cliente los botones/rutas Lemon en el mismo release que habilite Paddle para evitar una ruta de compra rota.
2. Confirmar que el nuevo checkout/portal Paddle está servido por Production antes de retirar `billing-checkout` y `billing-portal` antiguos. El endpoint Lemon dedicado es `lemonsqueezy-webhook`.
3. Aplicar selectivamente `202611290001_retire_confirmed_lemonsqueezy_test_grants.sql` una sola vez. No usar `supabase db push` global ni aplicar las dos migraciones Lemon antiguas.
4. Verificar que los tres grants de prueba quedan revocados, las tres filas históricas permanecen, todos los grants ajenos mantienen su instantánea, y las cuentas, bibliotecas, archivos, preferencias, cuotas y permisos administrativos no cambian.
5. Eliminar de Supabase Production los nombres de secretos exclusivamente Lemon: `LEMONSQUEEZY_API_KEY`, `LEMONSQUEEZY_MODE`, `LEMONSQUEEZY_PREMIUM_LIFETIME_VARIANT_ID`, `LEMONSQUEEZY_PREMIUM_MONTHLY_VARIANT_ID`, `LEMONSQUEEZY_STORE_ID` y `LEMONSQUEEZY_WEBHOOK_SECRET`, solo después de confirmar que ninguna función restante los consume.
6. Revisar `cron.job` y los mecanismos de scheduler antes/después; en el preflight local no se encontró una migración de cron Lemon. La consulta remota de solo lectura a `cron.job` no terminó en esta sesión, así que el inventario de jobs Production sigue pendiente y no se afirma que no existan. No borrar jobs por coincidencia de nombre sin revisar su comando y dependencias.
7. Auditar búsqueda global de referencias; clasificar migraciones históricas, este runbook y evidencia contable como referencias de auditoría no funcionales.

El estado de renovación en Lemon no se verificó vía API. La lectura de base del 2026-11-29 mostraba `2587096` como `active` con `cancel_at_period_end=false` y un período terminado el 2026-11-07; `2619082` figuraba `canceled`. La migración de derechos no cancela cargos externos. Cualquier cancelación externa de esas pruebas se gestiona por separado en la cuenta Lemon del propietario; no es un requisito para habilitar Paddle Live ni se hará desde este plan.

## Recuperación

- Si una precondición falla antes del commit, PostgreSQL revierte toda la migración.
- Si se confirma el commit y aparece un error, usar una migración correctiva hacia delante, limitada a los grants afectados. No restaurar Producción completa como rollback ordinario.
- Para desastre, usar el respaldo recuperable y reconciliar escrituras, pagos, webhooks y grants posteriores al punto de respaldo antes de reabrir facturación.

## Validación y autorización pendiente

La migración está preparada pero todavía no aplicada en PostgreSQL descartable, Staging ni Producción. Antes del corte debe ejecutarse el preflight selectivo sobre una copia descartable PostgreSQL 17, revisar el diff y el inventario de grants, y obtener autorización expresa para el despliegue comercial Production. No se realizan compras reales como prueba.
