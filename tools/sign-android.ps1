$ErrorActionPreference = 'Stop'
# Store the password under the current Windows user's DPAPI protection.
$keys = Join-Path $env:LOCALAPPDATA 'NaBis\Signing'
$vault = Join-Path $keys 'release.p12'
$secret = Join-Path $keys 'release.dpapi'
$root = Split-Path $PSScriptRoot -Parent
$signer = Join-Path $root '.work\build-tools\android-15\lib\apksigner.jar'
if ($env:ANDROID_HOME) { $signer = Join-Path $env:ANDROID_HOME 'build-tools\35.0.0\lib\apksigner.jar' }
$java = Join-Path $env:JAVA_HOME 'bin\java.exe'
$keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
$unsigned = Join-Path $root 'dist\unsigned.apk'
$appVersion = (Get-Content -Raw (Join-Path $root 'VERSION')).Trim()
$output = Join-Path $root "dist\NaBis-$appVersion-Android-TV.apk"
if (!(Test-Path -LiteralPath $unsigned) -or !(Test-Path -LiteralPath $signer)) { throw 'Build Android first' }
if (!(Test-Path -LiteralPath $keys)) { New-Item -ItemType Directory -Path $keys | Out-Null }
if (!(Test-Path -LiteralPath $secret)) {
    if (Test-Path -LiteralPath $vault) { throw 'Missing local signing configuration' }
    $bytes = New-Object byte[] 36
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $protected = ConvertTo-SecureString -String ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
    ConvertFrom-SecureString -SecureString $protected | Set-Content -LiteralPath $secret
}
$secure = Get-Content -LiteralPath $secret | ConvertTo-SecureString
try {
    $env:NABIS_SIGN = [Net.NetworkCredential]::new('', $secure).Password
    if (!(Test-Path -LiteralPath $vault)) {
        & $keytool -genkeypair -keystore $vault -storetype PKCS12 -storepass:env NABIS_SIGN -alias nabis -keyalg RSA -keysize 3072 -validity 12000 -dname 'CN=NaBis Android'
        if ($LASTEXITCODE -ne 0) { throw 'Signing identity creation failed' }
    }
    & $java -jar $signer sign --ks $vault --ks-key-alias nabis --ks-pass env:NABIS_SIGN --v4-signing-enabled false --out $output $unsigned
    if ($LASTEXITCODE -ne 0) { throw 'Signing failed' }
} finally {
    $env:NABIS_SIGN = $null
    $secure.Dispose()
}
& $java -jar $signer verify --verbose --print-certs $output
if ($LASTEXITCODE -ne 0) { throw 'Signature verification failed' }
