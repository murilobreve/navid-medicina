# Liga o numero do WhatsApp do Navid: confere o token, registra o numero, manda um teste,
# grava a configuracao em dados\config-local.txt, cria os modelos de mensagem e, se quiser, envia tudo ao Fly.
# Os segredos sao digitados aqui e nao aparecem na tela nem saem do seu computador (so para a Meta e o Fly).
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$api = 'https://graph.facebook.com/v26.0'

function Segredo($texto) {
  $s = Read-Host $texto -AsSecureString
  [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)).Trim()
}
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$script:http = New-Object System.Net.Http.HttpClient
function Chamar($metodo, $caminho, $corpo) {
  # HttpClient em vez de Invoke-RestMethod: o PowerShell do Windows esconde a resposta de erro, e e ela que diz o motivo
  try {
    $req = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($metodo)), "$api/$caminho")
    $req.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $script:token)
    if ($corpo) { $req.Content = New-Object System.Net.Http.StringContent(($corpo | ConvertTo-Json -Depth 6), [Text.Encoding]::UTF8, 'application/json') }
    $res = $script:http.SendAsync($req).GetAwaiter().GetResult()
    $txt = $res.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  } catch { return @{ ok = $false; erro = "sem conexao com a Meta: $($_.Exception.Message)" } }
  $obj = $null; try { $obj = $txt | ConvertFrom-Json } catch {}
  if ($res.IsSuccessStatusCode) { return @{ ok = $true; r = $obj } }
  $msg = $txt
  if ($obj -and $obj.error) { $e = $obj.error; $msg = "$($e.message) $($e.error_user_title) $($e.error_user_msg) $($e.error_data.details) (codigo $($e.code)/$($e.error_subcode))" }
  return @{ ok = $false; erro = "[HTTP $([int]$res.StatusCode)] $msg" }
}
function Parar($texto) { Write-Host ""; Write-Host $texto -ForegroundColor Red; Read-Host "Aperte Enter para sair"; exit 1 }

Write-Host "=== Configurar o WhatsApp do Navid ===" -ForegroundColor Cyan
Write-Host "Para colar no PowerShell, use o botao direito do mouse ou Ctrl+V. O que voce colar nao aparece na tela."
Write-Host ""

$script:token = Segredo "1/5 Cole o token permanente (comeca com EAA)"
$wabaId = (Read-Host "2/5 ID da conta do WhatsApp Business (a conta de mensagens Navid que tem o numero)").Trim()
$lista = Chamar 'GET' "$wabaId/phone_numbers?fields=id,display_phone_number,verified_name"
if (-not $lista.ok) { Parar "A Meta recusou: $($lista.erro)`nConfira o token e o ID da conta." }
$nums = @($lista.r.data)
if ($nums.Count -eq 0) { Parar "Essa conta nao tem nenhum numero. Confira se e a conta Navid com o seu numero." }
if ($nums.Count -eq 1) { $numeroId = $nums[0].id }
else {
  for ($i = 0; $i -lt $nums.Count; $i++) { Write-Host "  $($i + 1)) $($nums[$i].display_phone_number)  $($nums[$i].verified_name)" }
  $numeroId = $nums[[int](Read-Host "3/5 Qual numero? Digite o numero da lista") - 1].id
}

Write-Host ""; Write-Host "Conferindo o numero na Meta..."
$info = Chamar 'GET' "$($numeroId)?fields=display_phone_number,verified_name,code_verification_status,name_status,status"
if (-not $info.ok) { Parar "A Meta recusou: $($info.erro)`nConfira o token e o ID do numero." }
$n = $info.r
Write-Host "Numero: $($n.display_phone_number)  Nome: $($n.verified_name)  Verificacao: $($n.code_verification_status)  Nome aprovado: $($n.name_status)"
if ($n.code_verification_status -ne 'VERIFIED') {
  Parar "O numero ainda nao foi verificado. Verifique pelo codigo (SMS ou ligacao) no Gerenciador do WhatsApp e rode de novo."
}

Write-Host ""
$pin = (Read-Host "4/5 Invente um PIN de 6 numeros e guarde junto do token (a Meta pede de novo se o numero mudar de servidor)").Trim()
if ($pin -notmatch '^\d{6}$') { Parar "O PIN precisa ter 6 numeros." }
Write-Host "Situacao do numero na Meta: $($n.status)"
$reg = Chamar 'POST' "$numeroId/register" @{ messaging_product = 'whatsapp'; pin = $pin }
if ($reg.ok) { Write-Host "Numero registrado." -ForegroundColor Green }
elseif ($reg.erro -match 'already|registrad' -or $n.status -eq 'CONNECTED') { Write-Host "O numero ja estava registrado. Seguindo." -ForegroundColor Yellow }
else { Parar "Nao consegui registrar: $($reg.erro)" }

$local = Chamar 'POST' "$numeroId/settings" @{ storage_configuration = @{ status = 'ENABLED'; data_localization_region = 'BR' } }
if ($local.ok) { Write-Host "Mensagens guardadas no Brasil (armazenamento local ligado)." -ForegroundColor Green }
else { Write-Host "Nao liguei o armazenamento no Brasil: $($local.erro). Os envios funcionam mesmo assim." -ForegroundColor Yellow }

Write-Host ""
$destino = ((Read-Host "5/5 Seu WhatsApp pessoal para o teste, so numeros com 55 e DDD (ex: 5511987654321)") -replace '\D', '')
$teste = Chamar 'POST' "$numeroId/messages" @{ messaging_product = 'whatsapp'; to = $destino; type = 'template'; template = @{ name = 'hello_world'; language = @{ code = 'en_US' } } }
if ($teste.ok) { Write-Host "Mensagem de teste enviada. Confira o seu WhatsApp (chega em ingles: 'Hello World')." -ForegroundColor Green }
else { Write-Host "O teste nao saiu: $($teste.erro)" -ForegroundColor Yellow; Write-Host "Seguindo com a configuracao mesmo assim." }

Write-Host ""
Write-Host "Agora a chave secreta do app: developers.facebook.com > app Navid > Configuracoes do app > Basico > Chave secreta > Mostrar."
$segredo = Segredo "Cole a chave secreta do app"
$bytes = New-Object byte[] 12; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$verificacao = 'navid-' + (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')

$valores = [ordered]@{
  NAVID_WHATSAPP_TOKEN = $script:token; NAVID_WHATSAPP_NUMERO_ID = $numeroId; NAVID_WHATSAPP_WABA_ID = $wabaId
  NAVID_WHATSAPP_SEGREDO = $segredo; NAVID_WHATSAPP_VERIFICACAO = $verificacao
}
New-Item -ItemType Directory -Force dados | Out-Null
$arq = 'dados\config-local.txt'
$linhas = @(); if (Test-Path $arq) { $linhas = @(Get-Content $arq | Where-Object { $_ -notmatch '^NAVID_WHATSAPP_' }) }
$linhas += $valores.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }
Set-Content -Path $arq -Value $linhas -Encoding Default
Write-Host "Configuracao gravada em $arq (essa pasta nao vai para o GitHub)." -ForegroundColor Green

Write-Host ""; Write-Host "Criando os modelos de mensagem do Navid na Meta (lembrete, confirmacao, pagamento)..."
foreach ($k in $valores.Keys) { Set-Item "env:$k" $valores[$k] }
& uv run python -m app.whatsapp modelos
Write-Host "Os modelos passam por aprovacao da Meta (minutos a algumas horas)."

Write-Host ""
$fly = Get-Command fly -ErrorAction SilentlyContinue
if (-not $fly) { $fly = Get-Command flyctl -ErrorAction SilentlyContinue }
if (-not $fly -and (Test-Path "$env:USERPROFILE\.fly\bin\flyctl.exe")) { $fly = Get-Command "$env:USERPROFILE\.fly\bin\flyctl.exe" }
if ($fly -and (Read-Host "Enviar a configuracao para o servidor no ar (Fly)? s/n") -match '^[sS]') {
  & $fly.Source secrets set @($valores.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" })
  if ($LASTEXITCODE -eq 0) { Write-Host "Configuracao enviada. O Fly reinicia o Navid sozinho (1 a 2 minutos)." -ForegroundColor Green }
  else { Write-Host "O Fly nao aceitou. Rode este arquivo de novo depois de entrar no Fly (fly auth login)." -ForegroundColor Yellow }
} elseif (-not $fly) { Write-Host "Nao achei o programa do Fly neste PC; a configuracao ficou so no seu computador." -ForegroundColor Yellow }

Write-Host ""
Write-Host "=== Ultimo passo, na Meta ===" -ForegroundColor Cyan
Write-Host "developers.facebook.com > app Navid > Casos de uso > Conectar no WhatsApp > Configuracao (Webhook):"
Write-Host "  URL de callback:      https://www.navid.com.br/api/whatsapp/webhook"
Write-Host "  Token de verificacao: $verificacao"
Write-Host "Depois de 'Verificar e salvar', assine o campo 'messages'."
Write-Host "(O token de verificacao tambem ficou salvo em $arq, na linha NAVID_WHATSAPP_VERIFICACAO.)"
Write-Host ""
Read-Host "Pronto. Aperte Enter para fechar"
