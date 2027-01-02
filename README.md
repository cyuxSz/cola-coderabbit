# cola-coderabbit

Pide a CodeRabbit una revisión por hora entre varios repositorios públicos, siguiendo un orden. Corre en GitHub Actions y no usa IA.

- **Orden:** edita `orden.json`. Los PR nuevos entran solos al final.
- **Se salta** los PR cerrados, los que ya tienen revisado su último commit y los que CodeRabbit dijo que no revisa y los que no respondieron a dos pedidos.
- **No depende de un horario:** mientras haya pendientes, la corrida se queda despierta y pide uno cada 61 minutos. A las cinco horas y media deja lista la siguiente.
- **Llave:** el secreto `COLA_TOKEN`, un token de GitHub limitado a esos repositorios, con permiso de lectura y escritura en *Pull requests*. Sin él, solo muestra qué pediría.
- **Probar sin comentar:** `node cola.mjs --seco` con `GITHUB_TOKEN` en el entorno.

Nunca fusiona ni cierra PR.
