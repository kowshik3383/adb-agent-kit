# Rebuild assets/adbk-server.jar with only a JDK + Android SDK build-tools.
# Usage: .\build.ps1  (or -Sdk "C:\path\to\Android\Sdk" -JavaHome "C:\path\to\jdk")
param(
  [string]$Sdk = $env:ANDROID_HOME,
  [string]$JavaHome = $env:JAVA_HOME,
  [string]$Api = "android-36",
  [string]$BuildTools = "36.0.0"
)
$ErrorActionPreference = "Stop"
if (-not $Sdk) { throw "Set ANDROID_HOME or pass -Sdk" }
if (-not $JavaHome) { throw "Set JAVA_HOME or pass -JavaHome" }
$javac = Join-Path $JavaHome "bin\javac.exe"
$jar = Join-Path $JavaHome "bin\jar.exe"
$androidJar = Join-Path $Sdk "platforms\$Api\android.jar"
$d8 = Join-Path $Sdk "build-tools\$BuildTools\d8.bat"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

function Invoke-Native([string]$File, [string[]]$Arguments) {
  $saved = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  & $File @Arguments 2>&1 | ForEach-Object { Write-Host $_ }
  $code = $LASTEXITCODE
  $ErrorActionPreference = $saved
  if ($code -ne 0) { throw "$File failed with exit code $code" }
}

Push-Location $here
try {
  Remove-Item -Recurse -Force serverclasses, stubclasses, dex, ..\assets\adbk-server.jar -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force serverclasses, stubclasses, dex, ..\assets | Out-Null
  $stubs = @(Get-ChildItem stubs -Recurse -Filter *.java | ForEach-Object { $_.FullName })
  Invoke-Native $javac (@("-nowarn", "-source", "8", "-target", "8", "-cp", $androidJar, "-d", "stubclasses") + $stubs)
  Invoke-Native $javac @("-nowarn", "-source", "8", "-target", "8", "-cp", "$androidJar;stubclasses", "-d", "serverclasses", "src\com\adbk\Server.java", "src\com\adbk\ServerCore.java", "src\android\test\RepetitiveTest.java")
  Invoke-Native $d8 @("--lib", $androidJar, "--lib", "stubclasses", "--min-api", "26", "--output", "dex", "serverclasses\com\adbk\Server.class", "serverclasses\com\adbk\ServerCore.class", "serverclasses\android\test\RepetitiveTest.class")
  Invoke-Native $jar @("cf", "..\assets\adbk-server.jar", "-C", "dex", "classes.dex")
  Write-Host "Built assets\adbk-server.jar"
} finally { Pop-Location }
