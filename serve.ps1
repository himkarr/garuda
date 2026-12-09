param(
    [int]$Port = 8010,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$prefix = "http://localhost:$Port/"

$mimeTypes = @{
    '.html'        = 'text/html; charset=utf-8'
    '.js'          = 'application/javascript; charset=utf-8'
    '.css'         = 'text/css; charset=utf-8'
    '.svg'         = 'image/svg+xml'
    '.json'        = 'application/json; charset=utf-8'
    '.webmanifest' = 'application/manifest+json; charset=utf-8'
    '.bin'         = 'application/octet-stream'
    '.md'          = 'text/markdown; charset=utf-8'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($prefix)

try {
    $listener.Start()
} catch {
    Write-Host "Garuda server is already running (or port $Port is in use) at $prefix" -ForegroundColor Yellow
    if (-not $NoBrowser) { Start-Process $prefix }
    exit 0
}

Write-Host "Serving Garuda at $prefix (keep this window open while flashing; Ctrl+C to stop)" -ForegroundColor Cyan
if (-not $NoBrowser) {
    Start-Process $prefix
}

try {
    while ($listener.IsListening) {
        $ctx = $null
        try {
            $ctx = $listener.GetContext()
            $reqPath = $ctx.Request.Url.AbsolutePath.TrimStart('/')
            if ([string]::IsNullOrEmpty($reqPath)) { $reqPath = 'index.html' }
            $rel = $reqPath -replace '/', [IO.Path]::DirectorySeparatorChar
            $fullPath = [IO.Path]::GetFullPath((Join-Path $root $rel))

            if (-not $fullPath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $fullPath -PathType Leaf)) {
                $ctx.Response.StatusCode = 404
                $buf = [Text.Encoding]::UTF8.GetBytes('Not found')
                $ctx.Response.OutputStream.Write($buf, 0, $buf.Length)
                $ctx.Response.Close()
                continue
            }

            $ext = [IO.Path]::GetExtension($fullPath).ToLowerInvariant()
            $ctx.Response.ContentType = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { 'application/octet-stream' }
            $ctx.Response.AddHeader('Cache-Control', 'no-store')
            $bytes = [IO.File]::ReadAllBytes($fullPath)
            $ctx.Response.ContentLength64 = $bytes.Length
            $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
            $ctx.Response.Close()
        } catch [System.Net.HttpListenerException] {
            if ($ctx) { try { $ctx.Response.Abort() } catch {} }
            if (-not $listener.IsListening) { break }
        } catch {
            if ($ctx) { try { $ctx.Response.Abort() } catch {} }
        }
    }
} finally {
    try { $listener.Stop() } catch {}
    try { $listener.Close() } catch {}
}
