# P-Squared (p2-editor)

Editor nativo (Apple Silicon) para el Mooer Prime P2 por USB, sin la app Prime:
la app **P-Squared** y la CLI `p2`.

```
npm install && npm run build
ln -s "$PWD/bin/p2" ~/.local/bin/p2
p2 list
p2 get 19A --json
npm test                                # pruebas con un pedal simulado
ble/install.sh                          # puente Bluetooth (opcional): ~/.local/lib/p2/p2-ble
```

Conexión: por USB si el pedal está enchufado; si no, por Bluetooth (si está
instalado `p2-ble`). Se fuerza con `--usb` / `--ble` o `P2_TRANSPORT=usb|ble|auto`.
Por Bluetooth todo funciona igual, pero más despacio (~1 s por orden, ~10 s para
leer los 80 presets). La primera vez macOS pide permiso de Bluetooth para `p2-ble`,
y el pedal no debe estar conectado a la app Prime a la vez.

Lectura: `info`, `list`, `get <preset>`, `globals`, `files`, `backup`.
Cambio de preset activo: `select <preset>`.
Edición: `set`, `on`, `off`, `model`, `add`, `rm`, `move`, `apply`, `save`, `copy`,
`restore` (ver `p2 help`; `--select` activa el preset antes de editar).
Ajustes globales: `global <ajuste> <valor>` (Cabsim, Global EQ, Input Gain, EFX).
IR y capturas: `files`, `file get|put|rename|rm`, `backup --files`, `device-backup`. Los presets se
nombran como en el pedal: banco 0–19 y letra A–D (`10D`), o por índice (`#44`).

```
p2 set 10D 4 decay 35 --select       # en el búfer de edición (se oye, no se guarda)
p2 save 10D                          # guarda
p2 apply 10D preset.json --select --save
p2 copy 19A 10D                      # copia entera, IR incluidos
p2 global geq 100 -1.5
p2 restore 10D backups/<fecha>/p2-backup.json
```

La edición actúa sobre el preset activo del pedal (`--select` lo activa antes) y
puede escribir en cualquier banco. Protección opcional en
`~/.config/p2-editor/config.json` (`p2 config` la muestra):

```json
{ "protected": ["19A", "19B", "19C", "19D"], "writable": ["10D"],
  "files": { "writable": ["gir:9", "gir:10"] } }
```

`protected`: nunca se escriben. `writable` (opcional): si está, solo esos. `files`
hace lo mismo con los huecos de IR/GNR (`gir:1`…`entire:10`). Durante
el desarrollo ese fichero protege 19A–19D y limita las pruebas al 10D; al terminar
basta con borrarlo. Cada escritura deja una instantánea en `backups/auto/`.

Estado: fase 2 (lectura y escritura por CLI) completa; falta la interfaz gráfica. El protocolo está en [docs/protocolo.md](docs/protocolo.md).

Prime Studio y la app Prime tienen que estar cerradas mientras se usa `p2`.

## App para Mac: P-Squared

```
gui/build-app.sh        # compila (arm64) e instala ~/Applications/P-Squared.app
```

La app usa `p2 serve` por debajo: todo pasa por la misma CLI y sus salvaguardas.

- Barra lateral: los 80 presets por bancos. **Pulsar un preset lo selecciona en el
  pedal** (igual que la app Prime); el candado indica que la configuración no
  permite escribirlo.
- Cadena: bloques con encendido; arrastrar un bloque sobre otro lo mueve; "+"
  añade módulos (modelos e IR/GNR de usuario).
- Editor del módulo: modelo, encendido, quitar y deslizadores en las unidades del
  pedal; los cambios se oyen al momento y se guardan con Guardar (⌘S).
- Buscador: por nombre, banco o contenido (`plx`, `ampli mark`, `filtro`, `svt810`…).
- Menú "…": copiar en otro preset y restaurar desde una copia. Barra de
  herramientas: IR y capturas (bajar, subir, renombrar, borrar), ajustes globales,
  copia de seguridad y releer.
- Mientras la app está delante tiene el USB; a los 15 s en segundo plano lo suelta
  para que otro proceso `p2` pueda usar el pedal. Si el preset cambia en el propio
  pedal, la app lo sigue.
- Idioma: inglés o español según el idioma del sistema (las tablas están en
  `gui/Resources/*.lproj`). La app pasa su idioma a la CLI (`P2_LANG`), así que los
  mensajes de error también salen traducidos. La CLI usa `P2_LANG` o el idioma del
  sistema; por defecto, español.
- Cambios sin guardar: al cambiar de preset (en la app), al salir, o si se cambia
  de preset en el propio pedal (que descarta los cambios), la app avisa y ofrece
  guardar, descartar o recuperar los cambios.
