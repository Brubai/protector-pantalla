# Protector de Pantalla — Guía de uso

## Cómo encenderlo

- **Forma rápida para el celular + cuotas (recomendada):** hacé doble clic en **`iniciar-celular.bat`** (en la carpeta del proyecto).
  - Si el servidor no estaba iniciado, lo arranca en segundo plano (`--bind auto --port 8787 --link-file enlace.txt`), espera la primera lectura de cuotas y no se cierra si cerrás la ventana.
  - Si ya estaba corriendo (por ejemplo por el arranque automático), muestra el estado actual y las lecturas en vivo.
  - Copia automáticamente al portapapeles un **enlace 1-clic** (`https://brubai.github.io/protector-pantalla/#server=http://tu-pc.local:8787/<token>/`) listo para mandarte al celular por WhatsApp o KDE Connect.
  - Desde el panel podés copiar la URL mDNS (`[1]`), el enlace 1-clic (`[2]`), la IP de red actual (`[3]`) o su enlace 1-clic (`[4]`), reiniciar (`[R]`) o detener (`[D]`) el servidor.

- **Desde la terminal:**
  ```powershell
  cd "C:\Users\marbai23\orca\projects\protector-pantalla"
  ```
  - **Atajo celular + cuotas (con logs en consola):**
    ```powershell
    python usage_server.py --celular
    ```
    Equivale a `--bind auto --port 8787 --link-file enlace.txt --diagnose`. `enlace.txt` conserva el mismo token privado entre reinicios y está en `.gitignore` para no subirlo a GitHub.
  - **Ver estado y enlaces sin reiniciar:**
    ```powershell
    python usage_server.py --estado
    ```
  - **Solo en esta PC:**
    ```powershell
    python usage_server.py
    ```
    Abrir en el navegador: `http://127.0.0.1:8790/`

*(Si no necesitás ver las cuotas de IA, también se puede abrir `index.html` directamente o usar la versión publicada en `https://brubai.github.io/protector-pantalla/`).*

---

## Enviar las cuotas de IA al celular (web en GitHub)

### 1. En la PC
1. **Conectá la PC y el celular al mismo Wi-Fi** (red privada).
2. **Hacé doble clic en `iniciar-celular.bat`** (o ejecutá `python usage_server.py --celular`).
3. **Permití Python en el Firewall de Windows** si aparece el aviso (*Redes privadas*) para habilitar el puerto `8787`.
4. **Mandate al celular el enlace 1-clic** que se copió automáticamente al portapapeles (`https://brubai.github.io/protector-pantalla/#server=http://tu-pc.local:8787/<token>/`).
   *(Si el celular no resuelve `.local`, usá la opción `[4]` del panel para copiar el enlace 1-clic con la IP numérica actual de tu PC.)*

### 2. En el celular
1. **Abrí el enlace 1-clic en Chrome** (recomendado, porque soporta el permiso de red local desde HTTPS): la página abre Ajustes automáticamente con la dirección de tu PC ya precargada.
2. **Tocá `CONECTAR`** (si preferís configurarlo a mano, abrí `https://brubai.github.io/protector-pantalla/`, tocá la pantalla → **Ajustes → Conectar cuotas de la PC**, pegá la URL y tocá **CONECTAR**).
3. Activá **Widgets de consumo** y marcá los proveedores que quieras ver (`Codex`, `Antigravity`, `Antigravity′`, `Copilot`, etc.).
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
