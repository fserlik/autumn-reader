# Previsualización: creación de carpetas

Inicia desde la raíz del worktree:

```sh
npm run dev -- --host 127.0.0.1 --port 4179
```

Abre `http://127.0.0.1:4179/previews/folder-create/`.

El prototipo usa libros de muestra y no persiste nada. Permite probar el diálogo compacto en PC y Android, cambiar entre temas e idiomas (ES/EN/IT/FR), editar el nombre, elegir entre seis muestras y abrir una muestra circular para seleccionar cualquier color, buscar libros, alternar selección múltiple y ver el contador en vivo. El nombre vacío mantiene deshabilitada la acción de crear. La opción de movimiento del selector y `prefers-reduced-motion` apagan las transiciones.

La paleta provisional es `#C49A3A`, `#C46A4F`, `#8A9B7A`, `#7E93A6`, `#9A8AA5` y `#92918C` (ocre, terracota, verde salvia, azul grisáceo, violeta apagado y gris). La captura de referencia no llegó como archivo visible, así que estos valores aún requieren comparación con sus muestras exactas.

La aplicación real no se modifica en esta fase. Las capturas de esta revisión están en `screenshots/`.
