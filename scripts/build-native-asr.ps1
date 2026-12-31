$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$WhisperTag = "v1.8.3"
$WhisperDir = Join-Path $RootDir "native\whisper.cpp"
$WhisperBuildDir = Join-Path $RootDir "native\build\luma_whisper"
$OutLibDir = Join-Path $RootDir "native\lib"

New-Item -ItemType Directory -Force -Path $OutLibDir | Out-Null

Write-Host "==> [1/2] Building luma_tinyasr (Rust staticlib)"
& cargo build --release --manifest-path (Join-Path $RootDir "native\luma_tinyasr\Cargo.toml")
if ($LASTEXITCODE -ne 0) { throw "cargo build luma_tinyasr failed" }
Copy-Item -Force (Join-Path $RootDir "native\luma_tinyasr\target\release\luma_tinyasr.lib") (Join-Path $OutLibDir "luma_tinyasr.lib")

Write-Host "==> [2/2] Building luma_whisper (whisper.cpp $WhisperTag staticlib)"
if (-not (Test-Path (Join-Path $WhisperDir ".git"))) {
    if (Test-Path $WhisperDir) { Remove-Item -Recurse -Force $WhisperDir }
    & git clone --depth 1 --branch $WhisperTag https://github.com/ggml-org/whisper.cpp.git $WhisperDir
    if ($LASTEXITCODE -ne 0) { throw "git clone whisper.cpp failed" }
}

& cmake -S (Join-Path $RootDir "native\luma_whisper") -B $WhisperBuildDir `
    -A x64 `
    -DWHISPER_CPP_DIR="$WhisperDir" `
    -DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreadedDLL `
    -DBUILD_SHARED_LIBS=OFF `
    -DWHISPER_BUILD_EXAMPLES=OFF `
    -DWHISPER_BUILD_TESTS=OFF `
    -DWHISPER_BUILD_SERVER=OFF `
    -DGGML_OPENMP=OFF `
    -DGGML_NATIVE=OFF `
    -DGGML_AVX512=OFF `
    -DGGML_CUDA=OFF `
    -DGGML_VULKAN=OFF `
    -DGGML_BLAS=OFF
if ($LASTEXITCODE -ne 0) { throw "cmake configure luma_whisper failed" }

& cmake --build $WhisperBuildDir --config Release --target luma_whisper --parallel
if ($LASTEXITCODE -ne 0) { throw "cmake build luma_whisper failed" }

$Libs = Get-ChildItem -Path $WhisperBuildDir -Recurse -Filter "*.lib" | Where-Object {
    $_.FullName -match "\\Release\\"
} | Select-Object -ExpandProperty FullName | Sort-Object

if (-not $Libs -or $Libs.Count -eq 0) {
    throw "No .lib files found under $WhisperBuildDir"
}

$LibExe = (Get-Command lib.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1)
if (-not $LibExe) {
    $VsWhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
    if (Test-Path $VsWhere) {
        $VsPath = & $VsWhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        if ($VsPath) {
            $LibExe = Get-ChildItem -Path (Join-Path $VsPath "VC\Tools\MSVC") -Recurse -Filter "lib.exe" | Where-Object {
                $_.FullName -match "Hostx64\\x64\\lib\.exe$"
            } | Select-Object -ExpandProperty FullName -First 1
        }
    }
}
if (-not $LibExe) { throw "Could not locate MSVC lib.exe to merge whisper static libraries" }

$OutWhisperLib = Join-Path $OutLibDir "luma_whisper.lib"
Write-Host "==> Merging $($Libs.Count) libraries into $OutWhisperLib using $LibExe"
& $LibExe /NOLOGO "/OUT:$OutWhisperLib" @Libs
if ($LASTEXITCODE -ne 0) { throw "lib.exe merge failed" }

Get-Item (Join-Path $OutLibDir "luma_tinyasr.lib"), $OutWhisperLib | Format-Table Name, Length
