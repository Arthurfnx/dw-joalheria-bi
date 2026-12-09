# Nobreza Jóias — monta o pacote e gera o instalador "Instalar Nobreza Jóias.exe".
#
# Uso (PowerShell, na raiz do repositório):
#   powershell -ExecutionPolicy Bypass -File instalador\montar-pacote.ps1 -Dump <arquivo .dump>
#
# Parâmetros:
#   -Dump      dump do banco nobreza_app (pg_dump -Fc) que vai como dados iniciais. Obrigatório.
#   -PgDir     instalação do PostgreSQL 18 de onde saem bin, lib e share
#              (padrão C:\Program Files\PostgreSQL\18).
#   -Saida     pasta de saída, dentro de data\processed (padrão data\processed\pacote).
#   -SemBuild  usa o build e o lançador já compilados em web\ (pula npm run build e tsc).
#
# O pacote leva dados reais: a saída fica sempre em data\processed\ (fora do Git).
# Usa só o que já existe na máquina: Node e npm do projeto, o PostgreSQL
# instalado, o csc.exe do .NET Framework, tar.exe e iexpress.exe do Windows.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Dump,
    [string]$PgDir = 'C:\Program Files\PostgreSQL\18',
    [string]$Saida,
    [switch]$SemBuild
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$web = Join-Path $repo 'web'
if (-not $Saida) { $Saida = Join-Path $repo 'data\processed\pacote' }
$Saida = [IO.Path]::GetFullPath($Saida)
$processed = [IO.Path]::GetFullPath((Join-Path $repo 'data\processed')) + '\'
if (-not $Saida.StartsWith($processed, [StringComparison]::OrdinalIgnoreCase)) {
    throw "A saída precisa ficar dentro de $processed (o pacote leva dados reais)."
}
$Dump = [IO.Path]::GetFullPath($Dump)
if (-not (Test-Path -LiteralPath $Dump)) { throw "Dump não encontrado: $Dump" }
foreach ($pasta in 'bin', 'lib', 'share') {
    if (-not (Test-Path -LiteralPath (Join-Path $PgDir $pasta))) { throw "PostgreSQL não encontrado em $PgDir (falta $pasta)." }
}

function Etapa([string]$texto) { Write-Host "==> $texto" }

function Copiar-Pasta([string]$de, [string]$para, [string[]]$excluirArquivos = @()) {
    $argumentos = @($de, $para, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:1', '/W:1')
    if ($excluirArquivos.Count -gt 0) { $argumentos += '/XF'; $argumentos += $excluirArquivos }
    & robocopy @argumentos | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Falha ao copiar $de (robocopy $LASTEXITCODE)." }
    $global:LASTEXITCODE = 0
}

# ---------------------------------------------------------------------------
# 1. Build da aplicação e do lançador
# ---------------------------------------------------------------------------
if (-not $SemBuild) {
    Push-Location $web
    try {
        Etapa 'npm run build'
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'npm run build falhou.' }
        Etapa 'Compilando o lançador (tsc)'
        if (Test-Path '.lancador') { Remove-Item '.lancador' -Recurse -Force }
        & npx.cmd tsc -p tsconfig.lancador.json
        if ($LASTEXITCODE -ne 0) { throw 'A compilação do lançador falhou.' }
    } finally {
        Pop-Location
    }
}
$standalone = Join-Path $web '.next\standalone'
$lancadorJs = Join-Path $web '.lancador'
foreach ($p in $standalone, $lancadorJs) { if (-not (Test-Path -LiteralPath $p)) { throw "Falta $p. Rode sem -SemBuild." } }

# ---------------------------------------------------------------------------
# 2. Montagem da pasta "programa"
# ---------------------------------------------------------------------------
$montagem = Join-Path $Saida 'montagem'
$programa = Join-Path $montagem 'programa'
if (Test-Path -LiteralPath $montagem) { Remove-Item -LiteralPath $montagem -Recurse -Force }
New-Item -ItemType Directory -Force -Path $programa | Out-Null

Etapa 'Servidor do sistema (Next.js standalone)'
$app = Join-Path $programa 'app'
# O build copia o .env local para a saída standalone: nunca vai para o pacote.
Copiar-Pasta $standalone $app @('.env', '.env.*')
Copiar-Pasta (Join-Path $web '.next\static') (Join-Path $app '.next\static')
if (Test-Path (Join-Path $web 'public')) { Copiar-Pasta (Join-Path $web 'public') (Join-Path $app 'public') }
Copiar-Pasta $lancadorJs (Join-Path $app 'lancador')

Etapa 'Node.js portátil'
$nodeExe = (Get-Command node.exe).Source
New-Item -ItemType Directory -Force -Path (Join-Path $programa 'node') | Out-Null
Copy-Item -LiteralPath $nodeExe -Destination (Join-Path $programa 'node\node.exe')
$versaoNode = (& $nodeExe --version).Trim()

Etapa 'PostgreSQL portátil (bin, lib, share)'
$pgsql = Join-Path $programa 'pgsql'
foreach ($pasta in 'bin', 'lib', 'share') { Copiar-Pasta (Join-Path $PgDir $pasta) (Join-Path $pgsql $pasta) }
# Runtime do Visual C++ ao lado dos executáveis (implantação local): o
# computador do cliente pode não ter o pacote redistribuível instalado.
foreach ($dll in 'vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll') {
    $destinoDll = Join-Path $pgsql "bin\$dll"
    if (-not (Test-Path -LiteralPath $destinoDll)) {
        Copy-Item -LiteralPath (Join-Path $env:SystemRoot "System32\$dll") -Destination $destinoDll
    }
}
$versaoPg = (& (Join-Path $pgsql 'bin\postgres.exe') --version).Trim()

Etapa 'Migrations e dados iniciais'
New-Item -ItemType Directory -Force -Path (Join-Path $programa 'migracoes'), (Join-Path $programa 'carga') | Out-Null
Copy-Item -Path (Join-Path $web 'db\migrations\*.sql') -Destination (Join-Path $programa 'migracoes')
Copy-Item -LiteralPath $Dump -Destination (Join-Path $programa 'carga\nobreza_inicial.dump')

Etapa 'Lançador (csc.exe do .NET Framework)'
$csc = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { throw "csc.exe não encontrado em $csc." }
$exe = Join-Path $programa 'Nobreza Jóias.exe'
& $csc -nologo -codepage:65001 -target:winexe -platform:anycpu -optimize+ "-out:$exe" `
    "-win32icon:$(Join-Path $web 'src\app\favicon.ico')" `
    -r:System.Management.dll -r:System.Windows.Forms.dll -r:System.Drawing.dll `
    (Join-Path $PSScriptRoot 'lancador\NobrezaJoias.cs')
if ($LASTEXITCODE -ne 0) { throw 'A compilação do lançador (csc) falhou.' }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Restaurar backup.cmd') -Destination $programa

Etapa 'Licenças'
$licencas = Join-Path $programa 'licencas'
New-Item -ItemType Directory -Force -Path $licencas | Out-Null
$legal = Join-Path $PgDir 'doc\src\sgml\html\legalnotice.html'
if (Test-Path -LiteralPath $legal) { Copy-Item -LiteralPath $legal -Destination (Join-Path $licencas 'PostgreSQL-legalnotice.html') }
# Licença de cada pacote npm que foi para o servidor standalone.
$modulos = Join-Path $app 'node_modules'
$pacotes = Get-ChildItem -LiteralPath $modulos -Directory | ForEach-Object {
    if ($_.Name.StartsWith('@')) { Get-ChildItem -LiteralPath $_.FullName -Directory | ForEach-Object { "$($_.Parent.Name)/$($_.Name)" } } else { $_.Name }
}
foreach ($pacote in $pacotes) {
    $origemPacote = Join-Path $web "node_modules\$pacote"
    $arquivo = Get-ChildItem -LiteralPath $origemPacote -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^(licen[cs]e|copying)(\.|$)' } | Select-Object -First 1
    if ($arquivo) { Copy-Item -LiteralPath $arquivo.FullName -Destination (Join-Path $licencas ("npm-" + ($pacote -replace '/', '__') + '-' + $arquivo.Name)) }
}
@"
Componentes de terceiros incluídos no Nobreza Jóias
====================================================

PostgreSQL ($versaoPg): PostgreSQL License. Texto em PostgreSQL-legalnotice.html.
  https://www.postgresql.org/about/licence/
Node.js ($versaoNode): licença MIT, com as licenças das dependências embutidas.
  https://github.com/nodejs/node/blob/$versaoNode/LICENSE
Microsoft Visual C++ Runtime (vcruntime140.dll, vcruntime140_1.dll, msvcp140.dll):
  arquivos redistribuíveis do Visual C++, implantados ao lado de postgres.exe.
  https://learn.microsoft.com/cpp/windows/redistributing-visual-cpp-files
Pacotes npm do servidor (Next.js, React, pg, @node-rs/argon2 e dependências):
  licença de cada um nos arquivos npm-*.
"@ | Set-Content -LiteralPath (Join-Path $licencas 'LEIA-ME.txt') -Encoding UTF8

# ---------------------------------------------------------------------------
# 3. Conferências
# ---------------------------------------------------------------------------
Etapa 'Conferindo o pacote'
$envs = Get-ChildItem -LiteralPath $programa -Recurse -Force -File | Where-Object { $_.Name -like '.env*' }
if ($envs) { throw "Arquivo .env no pacote: $($envs.FullName -join ', ')" }
$obrigatorios = @(
    'Nobreza Jóias.exe', 'Restaurar backup.cmd', 'node\node.exe', 'app\server.js',
    'app\lancador\scripts\local\lancador.js', 'app\lancador\scripts\local\restaurar.js',
    'app\node_modules\pg\package.json', 'app\node_modules\@node-rs\argon2-win32-x64-msvc\package.json',
    'pgsql\bin\postgres.exe', 'pgsql\bin\pg_ctl.exe', 'pgsql\bin\initdb.exe', 'pgsql\bin\pg_dump.exe',
    'pgsql\bin\pg_restore.exe', 'pgsql\bin\vcruntime140.dll', 'carga\nobreza_inicial.dump'
)
foreach ($o in $obrigatorios) { if (-not (Test-Path -LiteralPath (Join-Path $programa $o))) { throw "Falta no pacote: $o" } }
$argon2 = Get-ChildItem -LiteralPath (Join-Path $app 'node_modules\@node-rs\argon2-win32-x64-msvc') -Filter '*.node'
if (-not $argon2) { throw 'Falta o binário nativo do argon2 (win32-x64).' }

# ---------------------------------------------------------------------------
# 4. Instalador IExpress
# ---------------------------------------------------------------------------
Etapa 'Compactando (tar.exe)'
$iexpress = Join-Path $Saida 'iexpress'
if (Test-Path -LiteralPath $iexpress) { Remove-Item -LiteralPath $iexpress -Recurse -Force }
New-Item -ItemType Directory -Force -Path $iexpress | Out-Null
$zip = Join-Path $iexpress 'programa.zip'
& (Join-Path $env:SystemRoot 'System32\tar.exe') -a -c -f $zip -C $programa *
if ($LASTEXITCODE -ne 0) { throw "Falha ao compactar (tar $LASTEXITCODE)." }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'instalar.ps1') -Destination $iexpress

Etapa 'Gerando o instalador (iexpress.exe)'
$alvo = Join-Path $Saida 'Instalar Nobreza Jóias.exe'
# O IExpress não aceita acento no nome do arquivo de saída: gera com nome
# ASCII e renomeia no fim.
$alvoAscii = Join-Path $Saida 'InstalarNobrezaJoias.exe'
foreach ($a in $alvo, $alvoAscii) { if (Test-Path -LiteralPath $a) { Remove-Item -LiteralPath $a -Force } }
$sed = Join-Path $Saida 'instalador.sed'
# Formato do assistente do IExpress. Dois cuidados, vistos em teste:
# - PostInstallCmd=<None> é o "nenhum" que o extrator reconhece; vazio, ele
#   tenta criar um processo sem nome ("Erro ao criar o processo <>").
# - Os comandos do modo silencioso (/Q) precisam ser preenchidos; vazios,
#   viram "<None>" e o extrator tenta executá-lo ("<<None>>").
@"
[Version]
Class=IEXPRESS
SEDVersion=3
[Options]
PackagePurpose=InstallApp
ShowInstallProgramWindow=1
HideExtractAnimation=0
UseLongFileName=1
InsideCompressed=0
CAB_FixedSize=0
CAB_ResvCodeSigning=0
RebootMode=N
InstallPrompt=%InstallPrompt%
DisplayLicense=%DisplayLicense%
FinishMessage=%FinishMessage%
TargetName=%TargetName%
FriendlyName=%FriendlyName%
AppLaunched=%AppLaunched%
PostInstallCmd=%PostInstallCmd%
AdminQuietInstCmd=%AdminQuietInstCmd%
UserQuietInstCmd=%UserQuietInstCmd%
SourceFiles=SourceFiles
[Strings]
InstallPrompt=
DisplayLicense=
FinishMessage=
TargetName=$alvoAscii
FriendlyName=Nobreza Jóias
AppLaunched=powershell.exe -NoProfile -ExecutionPolicy Bypass -File instalar.ps1
PostInstallCmd=<None>
AdminQuietInstCmd=powershell.exe -NoProfile -ExecutionPolicy Bypass -File instalar.ps1
UserQuietInstCmd=powershell.exe -NoProfile -ExecutionPolicy Bypass -File instalar.ps1
FILE0="programa.zip"
FILE1="instalar.ps1"
[SourceFiles]
SourceFiles0=$iexpress\
[SourceFiles0]
%FILE0%=
%FILE1%=
"@ | Set-Content -LiteralPath $sed -Encoding Default
# O IExpress não aceita o caminho do .sed entre aspas: ele não pode ter espaço.
if ($sed.Contains(' ')) { throw "O caminho de saída não pode ter espaços (limitação do IExpress): $sed" }
$p = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\iexpress.exe') -ArgumentList '/N', '/Q', $sed -Wait -PassThru
if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $alvoAscii)) { throw "O IExpress não gerou o instalador (código $($p.ExitCode))." }
Rename-Item -LiteralPath $alvoAscii -NewName (Split-Path -Leaf $alvo)

$tamanho = (Get-Item -LiteralPath $alvo).Length
Write-Host ''
Write-Host ("Instalador: {0}" -f $alvo)
Write-Host ("Tamanho: {0:N1} MB ({1} bytes)" -f ($tamanho / 1MB), $tamanho)
Write-Host ("Componentes: {0}; Node.js {1}" -f $versaoPg, $versaoNode)
