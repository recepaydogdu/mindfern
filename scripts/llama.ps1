# Yerel modelin çalıştırıcısını (llama.cpp) Windows için, llama.sh ile aynı sabit sürümden derler.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$script = Get-Content "$PSScriptRoot/llama.sh" -Raw
$tag = [regex]::Match($script, '(?m)^tag=(\S+)').Groups[1].Value
$commit = [regex]::Match($script, '(?m)^commit=(\S+)').Groups[1].Value
$root = Split-Path $PSScriptRoot
$work = Join-Path ([IO.Path]::GetTempPath()) "mindfern-llama"
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
git -c advice.detachedHead=false clone -q --depth 1 --branch $tag https://github.com/ggml-org/llama.cpp "$work/src"
if ((git -C "$work/src" rev-parse HEAD) -ne $commit) { throw 'Kaynak beklenen sürüm değil' }
# Çalışma kitaplıkları programın içine konur; bilgisayarda başka paket aranmaz.
cmake -S "$work/src" -B "$work/build" -A x64 -DBUILD_SHARED_LIBS=OFF -DCMAKE_POLICY_DEFAULT_CMP0091=NEW `
  -DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF `
  -DLLAMA_OPENSSL=OFF -DLLAMA_USE_PREBUILT_UI=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF
cmake --build "$work/build" --config Release --target llama-server -j
New-Item -ItemType Directory -Force "$root/src-tauri/binaries" | Out-Null
Copy-Item "$work/build/bin/Release/llama-server.exe" "$root/src-tauri/binaries/mindfern-llama-x86_64-pc-windows-msvc.exe"
