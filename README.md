# Protector de Pantalla — Guía de uso

## Cómo encenderlo

1. Abrir una terminal en la carpeta del proyecto:
   ```powershell
   cd "C:\Users\marbai23\orca\projects\protector-pantalla"
   ```
2. Iniciar el servidor:
   - **Solo en esta PC:**
     ```powershell
     python usage_server.py
     ```
     Abrir en el navegador: `http://127.0.0.1:8790/`

   - **Para enviar cuotas al celular / otra PC en el mismo Wi-Fi:**
     ```powershell
     python usage_server.py --bind auto --port 8787 --link-file enlace.txt
     ```
     `--link-file enlace.txt` conserva el mismo enlace con token privado entre reinicios (`enlace.txt` está en `.gitignore` para no subirlo a GitHub).

*(Si no necesitás ver las cuotas de IA, también se puede abrir `index.html` directamente o usar la versión publicada en `https://brubai.github.io/protector-pantalla/`).*

---

## Enviar las cuotas de IA al celular (web en GitHub)

### 1. En la PC
1. **Conectá la PC y el celular al mismo Wi-Fi** (red privada).
2. **Iniciá el servidor en modo red local:**
   ```powershell
   cd "C:\Users\marbai23\orca\projects\protector-pantalla"
   python usage_server.py --bind auto --port 8787 --link-file enlace.txt
   ```
3. **Permití Python en el Firewall de Windows** si aparece el aviso (*Redes privadas*) para habilitar el puerto `8787`.
4. **Copiá la dirección exacta** que imprime la terminal, por ejemplo:
   `http://tu-pc.local:8787/<token>/`
   *(Si el celular no resuelve `.local`, reemplazá `tu-pc.local` por la IP local de tu PC, ej. `http://192.168.1.10:8787/<token>/`, visible con `ipconfig`).*

### 2. En el celular
1. Abrí **`https://brubai.github.io/protector-pantalla/`** en **Chrome** (recomendado, porque soporta el permiso de red local desde HTTPS).
2. **Tocá la pantalla** una vez para abrir el panel de ajustes.
3. En la tarjeta **ACENTO DIURNO Y MÓDULO LATERAL**:
   - Activá **Widgets de consumo** y marcá los proveedores que quieras ver (`Codex`, `Antigravity`, `Antigravity′`, `Copilot`, etc.).
   - Desplegá **Conectar cuotas de la PC**.
   - Pegá la dirección del paso 4 en **Dirección del servidor en tu Wi-Fi** (no hace falta agregar `usage.json`, la web lo agrega sola).
   - Tocá **CONECTAR**.
4. **Aceptá el permiso de red local** si Chrome pregunta si permitís que `brubai.github.io` acceda a dispositivos en tu red local.
5. Cuando figure **`Cuotas conectadas`**, queda listo:
   - La PC actualiza las lecturas cada **5 minutos**.
   - El celular refresca los datos cada **1 minuto** (y al volver a activar la pantalla).

### Si no conecta
- Cambiá `tu-pc.local` por la **IP numérica** de la PC (`192.168.x.x`).
- Verificá que el **Firewall de Windows** permita TCP entrante en el puerto `8787` (red privada).
- Revisá en Chrome del celular el **permiso de red local** para `brubai.github.io`.
- Iniciá el servidor con `--diagnose` para ver en la terminal si las peticiones del celular llegan:
  ```powershell
  python usage_server.py --bind auto --port 8787 --link-file enlace.txt --diagnose
  ```

---

## Arranque automático en Windows

El acceso directo `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Protector Pantalla.lnk` inicia el servidor en segundo plano y sin ventana cada vez que iniciás sesión:

```text
pythonw.exe usage_server.py --bind auto --port 8787 --link-file enlace.txt
```

Para desactivarlo, podés deshabilitarlo desde el **Administrador de tareas → Aplicaciones de arranque** o borrar ese archivo `.lnk`.

---

## Requerimientos

- **Obligatorios:**
  - **Python 3.9 o superior** (usa solo librería estándar, no requiere `pip install`).
  - **Navegador web moderno** (Chrome recomendado en el celular).

- **Opcionales (solo para mostrar las cuotas de uso):**
  - **Codex:** sesiones locales en `~/.codex/sessions` (o `CODEX_HOME`).
  - **Antigravity (Gemini / Claude + GPT):** CLI `agy` instalado y disponible en el `PATH`.
  - **GitHub Copilot:** GitHub CLI (`gh auth login`) o el SDK de Python (`pip install github-copilot-sdk`) con sesión iniciada.
