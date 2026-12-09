# Nobreza Jóias — instalação no computador do cliente.
#
# Executado pelo "Instalar Nobreza Jóias.exe" (IExpress), a partir da pasta
# temporária onde ele extrai programa.zip e este script. Não exige
# administrador: instala em %LOCALAPPDATA%\NobrezaJoias.
#
# Atualização: encerra o sistema se estiver aberto, troca só a pasta
# "programa" e preserva "dados", "config", "edge" e "logs". Os backups ficam em
# Documentos\Nobreza Jóias\Backups e não são tocados.
#
# Variáveis para testes (opcionais):
#   NOBREZA_DESTINO                 pasta de instalação no lugar da padrão
#   NOBREZA_SEM_ATALHOS=1           não cria atalhos
#   NOBREZA_INSTALACAO_SILENCIOSA=1 sem mensagens na tela

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms

$silencioso = $env:NOBREZA_INSTALACAO_SILENCIOSA -eq '1'
$destino = if ($env:NOBREZA_DESTINO) { $env:NOBREZA_DESTINO } else { Join-Path $env:LOCALAPPDATA 'NobrezaJoias' }
$origem = $PSScriptRoot
$nomeExe = 'Nobreza Jóias.exe'
$log = Join-Path $env:TEMP 'NobrezaJoias_instalacao.log'

function Registrar([string]$texto) {
    Add-Content -LiteralPath $log -Value ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $texto) -Encoding UTF8
}

function Avisar([string]$texto, [bool]$erro = $false) {
    if ($silencioso) { Write-Output $texto; return }
    $icone = if ($erro) { 'Error' } else { 'Information' }
    [void][System.Windows.Forms.MessageBox]::Show($texto, 'Nobreza Jóias', 'OK', $icone)
}

function Novo-Atalho([string]$arquivo, [string]$alvo, [string]$argumentos, [string]$descricao) {
    $shell = New-Object -ComObject WScript.Shell
    $atalho = $shell.CreateShortcut($arquivo)
    $atalho.TargetPath = $alvo
    $atalho.Arguments = $argumentos
    $atalho.WorkingDirectory = Split-Path -Parent $alvo
    $atalho.IconLocation = (Join-Path (Join-Path $destino 'programa') $nomeExe) + ',0'
    $atalho.Description = $descricao
    $atalho.Save()
}

try {
    Registrar "Instalação em $destino."
    $zip = Join-Path $origem 'programa.zip'
    if (-not (Test-Path -LiteralPath $zip)) { throw 'O arquivo programa.zip não está no instalador.' }

    New-Item -ItemType Directory -Force -Path $destino | Out-Null
    $programa = Join-Path $destino 'programa'
    $novo = Join-Path $destino 'programa.novo'
    $antigo = Join-Path $destino 'programa.antigo'

    # Sistema aberto: pede o encerramento (banco e servidor param de forma limpa).
    $exeAtual = Join-Path $programa $nomeExe
    if (Test-Path -LiteralPath $exeAtual) {
        Registrar 'Pedindo o encerramento do sistema em execução.'
        $p = Start-Process -FilePath $exeAtual -ArgumentList '--parar' -PassThru -Wait
        Registrar "Encerramento: código $($p.ExitCode)."
    }

    foreach ($pasta in @($novo, $antigo)) {
        if (Test-Path -LiteralPath $pasta) { Remove-Item -LiteralPath $pasta -Recurse -Force }
    }
    New-Item -ItemType Directory -Force -Path $novo | Out-Null
    $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
    & $tar -xf $zip -C $novo
    if ($LASTEXITCODE -ne 0) { throw "Falha ao extrair os arquivos (tar, código $LASTEXITCODE)." }
    if (-not (Test-Path -LiteralPath (Join-Path $novo $nomeExe))) { throw 'O pacote extraído está incompleto.' }

    # Troca a versão do programa; os dados ficam onde estão.
    if (Test-Path -LiteralPath $programa) { Rename-Item -LiteralPath $programa -NewName 'programa.antigo' }
    Rename-Item -LiteralPath $novo -NewName 'programa'
    if (Test-Path -LiteralPath $antigo) { Remove-Item -LiteralPath $antigo -Recurse -Force }
    Registrar 'Arquivos do programa instalados.'

    $exe = Join-Path $programa $nomeExe
    if ($env:NOBREZA_SEM_ATALHOS -ne '1') {
        $areaDeTrabalho = [Environment]::GetFolderPath('Desktop')
        Novo-Atalho (Join-Path $areaDeTrabalho 'Nobreza Jóias.lnk') $exe '' 'Abrir o Nobreza Jóias'
        $menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Nobreza Jóias'
        New-Item -ItemType Directory -Force -Path $menu | Out-Null
        Novo-Atalho (Join-Path $menu 'Nobreza Jóias.lnk') $exe '' 'Abrir o Nobreza Jóias'
        Novo-Atalho (Join-Path $menu 'Restaurar backup do Nobreza Jóias.lnk') (Join-Path $programa 'Restaurar backup.cmd') '' 'Substituir os dados por um backup'
        Registrar 'Atalhos criados.'
    }

    if ($silencioso) {
        Write-Output "Instalado em $destino."
    } else {
        $resposta = [System.Windows.Forms.MessageBox]::Show(
            "O Nobreza Jóias foi instalado.`n`nUse o atalho Nobreza Jóias na área de trabalho. Na primeira abertura, o sistema prepara o banco de dados e pode levar alguns minutos.`n`nAbrir agora?",
            'Nobreza Jóias', 'YesNo', 'Information')
        if ($resposta -eq 'Yes') { Start-Process -FilePath $exe -WorkingDirectory $programa }
    }
    exit 0
} catch {
    Registrar "ERRO: $($_.Exception.Message)"
    Avisar "A instalação não foi concluída: $($_.Exception.Message)`n`nDetalhes em $log" $true
    exit 1
}
