# Auditoría de movimiento — fase 1

Rama `feature/auth-redesign`. Aplicación 0.5.0. Inspección de `src/main.ts`, `src/style.css`, `src/ui/settings.ts`, `src/ui/select-menu.ts` y `src/ui/folders.ts`. No se modificó la aplicación real.

## Estado actual

- Hay transiciones aisladas en autenticación, sidebar del lector, controles y carpetas. No existe una escala central de duración y curvas para la interfaz.
- `setView` en `src/main.ts` cambia secciones mediante `hidden`. Esta actualización prototipa entrada y salida solo para cambios de sección: superpone una copia saliente aria-oculta mientras el nuevo contenido entra. Las páginas del lector y su animación de pasar página no participan.
- La transición de páginas EPUB/PDF usa `autumn-page-turn-animation` y respeta movimiento reducido. Debe seguir siendo independiente de la nueva preferencia global.
- La transición compartida de autenticación aprobada usa una duración de 560 ms. Se conserva tal cual cuando las animaciones están activadas; el control global futuro solo debe poder omitir el movimiento.

## Sistema propuesto

| Token | Valor | Uso |
| --- | --- | --- |
| `--motion-fast` | 140 ms | estado de controles, menús pequeños |
| `--motion-panel` | 200 ms | paneles de ajustes y TTS |
| `--motion-dialog` | 240 ms | modal y fondo |
| `--motion-layout` | 240 ms | cambio de biblioteca mediante FLIP |
| `--motion-auth` | 560 ms | referencia existente, sin cambiar su coordinación |
| `--motion-ease-out` | `cubic-bezier(.23,1,.32,1)` | entrada y salida |
| `--motion-ease-in-out` | `cubic-bezier(.77,0,.175,1)` | movimiento entre posiciones |
| `--motion-ease-drawer` | `cubic-bezier(.32,.72,0,1)` | barra lateral |

Los tokens de esta fase viven solo en el prototipo. Para integrar, usar una preferencia nueva junto al ajuste de Apariencia, persistida por separado de `autumn-page-turn-animation`. El predicado efectivo será `preferencia activada && !prefers-reduced-motion`. La configuración se aplica al instante a la raíz de la app y a WAAPI; el cambio de idioma requiere las cuatro traducciones existentes (`es`, `en`, `it`, `fr`).

## Oportunidades seleccionadas

| Interacción | Frecuencia / propósito | Tratamiento propuesto |
| --- | --- | --- |
| Barra lateral de la app y del lector | Ocasional; consistencia espacial | El panel y su contenido se mueven juntos, 200–240 ms, curva drawer; sin animación de filas. En producción, medir el coste de cambiar ancho o usar una capa con `transform`. |
| Paneles de Apariencia y ajustes del lector | Ocasional; evitar cambio brusco | Un único contenedor entra con `opacity` y `translateY(8px)`, 180–200 ms ease-out. Interacción disponible desde el primer cuadro. |
| Panel de narración TTS | Ocasional; indicar panel activo | Entrada del contenedor con `opacity` y `translateY(8px)`, 200 ms ease-out. Los controles de reproducción responden sin espera. |
| Menús desplegables/contextuales | Ocasional; indicar origen | Panel completo con `opacity` y `translateY(-5px) scale(.97)`, 140 ms ease-out, origen en el disparador. Sin escalonar opciones. |
| Modal y confirmaciones | Ocasional; separación espacial | Fondo por opacidad y caja con `translateY(10px) scale(.97)`, 240 ms ease-out, ejecutados juntos. Cierre reversible. |
| Carpetas y vista de biblioteca | Ocasional; orientación | Entrada de carpeta `opacity`/`translateY(8px)` en 180 ms. Alternancia cuadrícula/lista mediante FLIP de los elementos existentes, 240 ms ease-in-out, sin animar medidas. |

## Candidatos descartados o preservados

1. Paso de páginas EPUB/PDF: ajuste independiente ya existente; no tocar.
2. Elementos permanentes de navegación: estáticos. Las secciones Home/Biblioteca/Lector/Ajustes se cruzan en paralelo dentro del área de contenido; la navegación no se desplaza.
3. Navegación con teclado, foco y atajos: inmediata por frecuencia y accesibilidad.
4. Reproducción/pausa TTS y selección de menús: respuesta inmediata; solo el panel de origen puede animarse.
5. Tarjetas individuales en listas largas: sin entradas escalonadas; retrasarían la lectura y el desplazamiento.

## Revisión de desempeño y accesibilidad

El prototipo usa `transform` y `opacity` para menús, paneles, modal y FLIP; CSS o WAAPI sin dependencias adicionales. La barra lateral de escritorio es una excepción exploratoria: cambiar `grid-template-columns` recalcula layout. Antes de integrarla debe probarse en hardware Android y en ventanas Windows de bajo rendimiento, o sustituirse por un movimiento sobre una capa independiente. `prefers-reduced-motion` y el interruptor omiten desplazamientos. Los controles tienen etiquetas y foco visible; el modal simulado no representa aún la gestión de foco completa de la app real.

La previsualización muestra comportamiento con datos simulados. No prueba persistencia, Supabase, Tauri ni la integración real: esos puntos pertenecen a la fase de implementación posterior a la aprobación.
