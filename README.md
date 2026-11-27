# p2-editor

Editor nativo (Apple Silicon) para el Mooer Prime P2 por USB, sin la app Prime.

```
npm install && npm run build
ln -s "$PWD/bin/p2" ~/.local/bin/p2
p2 list
p2 get 19A --json
npm test                                # pruebas con un pedal simulado
```

Lectura: `info`, `list`, `get <preset>`, `globals`, `files`, `backup`.
Cambio de preset activo: `select <preset>`.
Edición: `set`, `on`, `off`, `model`, `add`, `rm`, `move`, `apply`, `save`, `copy`,
`restore` (ver `p2 help`; `--select` activa el preset antes de editar).
Ajustes globales: `global <ajuste> <valor>` (Cabsim, Global EQ, Input Gain, EFX). Los presets se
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
{ "protected": ["19A", "19B", "19C", "19D"], "writable": ["10D"] }
```

`protected`: nunca se escriben. `writable` (opcional): si está, solo esos. Durante
el desarrollo ese fichero protege 19A–19D y limita las pruebas al 10D; al terminar
basta con borrarlo. Cada escritura deja una instantánea en `backups/auto/`.

Estado: fase 2 (lectura y escritura por CLI) completa; falta la interfaz gráfica. El protocolo está en [docs/protocolo.md](docs/protocolo.md).

Prime Studio y la app Prime tienen que estar cerradas mientras se usa `p2`.
