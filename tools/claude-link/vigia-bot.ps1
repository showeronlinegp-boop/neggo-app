# Vigia de tareas del bot: cada 30 segundos le pregunta al backend (docker exec, sin pasar por la
# red) si el bot pidio ejecutar una tarea (POST /api/agente/notas/{id}/ejecutar) y, si hay una,
# abre Claude Code con abrir-nota.ps1, el mismo lanzador del boton "Enviar a Claude".
# De a una: el backend no entrega otra hasta que Claude conteste la que esta abierta.
#
# SEGURIDAD: del backend solo se acepta un numero y el pedido a Claude es fijo (abrir-nota.ps1).
# Se registra para que arranque con la sesion de Windows con registrar-vigia.ps1; para frenarlo,
# desregistrar-vigia.ps1. Log en %TEMP%\neggo-vigia-bot.log

param([int]$Segundos = 30)

$log = Join-Path $env:TEMP 'neggo-vigia-bot.log'
function Log($msg) { Add-Content -Path $log -Value "$(Get-Date -Format s)  $msg" -Encoding UTF8 }

# Una sola copia corriendo
$mutex = New-Object System.Threading.Mutex($false, 'Local\NeggoVigiaBot')
if (-not $mutex.WaitOne(0)) {
    Log 'Ya hay un vigia corriendo'
    exit 0
}

$docker = 'C:\Program Files\Docker\Docker\resources\bin\docker.exe'
$abrir = Join-Path $PSScriptRoot 'abrir-nota.ps1'
$pedidoWhatsapp = Join-Path $env:USERPROFILE 'neggo-whatsapp-negocio\vigia\abrir-nota.txt'
if (-not (Test-Path $docker) -or -not (Test-Path $abrir)) {
    Log "Falta docker.exe o abrir-nota.ps1"
    exit 1
}

# Mientras el vigia corre, Windows no suspende la PC por inactividad (la pantalla si se puede apagar).
# No evita la suspension al cerrar la tapa ni la manual.
Add-Type -Namespace Neggo -Name Energia -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);
'@
# ES_CONTINUOUS | ES_SYSTEM_REQUIRED
[void][Neggo.Energia]::SetThreadExecutionState([uint32]'0x80000001')

Log "Vigia iniciado (cada $Segundos s, sin suspension)"

# IP de la red local (nota 290): el router la puede cambiar y desde otra PC o el celular hay que
# entrar por esa IP. Se anota en volumes/storage/red-local.json (nginx la sirve en /storage) y el
# menu de la app la muestra. Se toma la de la placa que tiene puerta de enlace (no las de WSL/Docker).
$archivoRed = Join-Path $PSScriptRoot '..\..\volumes\storage\red-local.json'
$ipAnotada = $null
function Update-IpLocal {
    $ip = Get-NetIPConfiguration -ErrorAction SilentlyContinue |
        Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } |
        ForEach-Object { $_.IPv4Address.IPAddress } |
        Where-Object { $_ -match '^\d{1,3}(\.\d{1,3}){3}$' -and $_ -notlike '169.254.*' } |
        Select-Object -First 1
    if (-not $ip -or $ip -eq $script:ipAnotada) { return }
    $json = @{ ip = $ip; actualizado = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText($archivoRed, $json)
    if ($script:ipAnotada) { Log "La IP de la red cambio: $($script:ipAnotada) -> $ip" } else { Log "IP de la red: $ip" }
    $script:ipAnotada = $ip
}

while ($true) {
    try { Update-IpLocal } catch { Log "Error al anotar la IP: $($_.Exception.Message)" }
    try {
        $contenedor = & $docker ps -q --filter 'label=com.docker.compose.project=neggo-app' --filter 'label=com.docker.compose.service=backend' 2>$null |
            Select-Object -First 1
        if ($contenedor) {
            $salida = & $docker exec $contenedor node scripts/notaPrueba.js bot-siguiente 2>$null
            $ultima = $salida | Where-Object { $_ -match '\S' } | Select-Object -Last 1
            if ($ultima -match '^\s*(\d{1,9})\s*$') {
                $id = [int]$Matches[1]
                Log "Tarea del bot #${id}: abriendo Claude"
                & $abrir -Url "neggo-claude://nota/$id"
            }
        }
        # Vigia de WhatsApp (nota 247): si freno el WhatsApp del negocio, deja aca el numero de la
        # nota que creo. Solo se acepta un numero; el archivo se borra antes de abrir Claude.
        if (Test-Path $pedidoWhatsapp) {
            $txt = ([string](Get-Content -Path $pedidoWhatsapp -Raw -ErrorAction SilentlyContinue)).Trim()
            Remove-Item -Path $pedidoWhatsapp -Force -ErrorAction SilentlyContinue
            if ($txt -match '^\d{1,9}$') {
                Log "Vigia de WhatsApp freno el negocio: abriendo Claude con la nota #$txt"
                & $abrir -Url "neggo-claude://nota/$([int]$txt)"
            } else {
                Log "Pedido del vigia de WhatsApp rechazado: '$txt'"
            }
        }
    } catch {
        Log "Error: $($_.Exception.Message)"
    }
    Start-Sleep -Seconds $Segundos
}
