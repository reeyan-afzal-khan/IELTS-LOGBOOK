param(
    [Parameter(Mandatory = $true)] [string] $ImageDirectory,
    [Parameter(Mandatory = $true)] [string] $OutputFile
)

# Recognise text with Windows OCR and keep each word's position.
# Output: { "<file name>": { width, height, lines: [ { text, words: [[text, x, y, w, h], ...] } ] } }

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

function Wait-Result($Operation, [type] $ResultType) {
    $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    return $task.GetAwaiter().GetResult()
}

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-GB'))
if ($null -eq $engine) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
}
if ($null -eq $engine) {
    throw 'Windows OCR requires the English (United Kingdom or United States) language pack.'
}

$results = [ordered] @{}
foreach ($image in (Get-ChildItem -LiteralPath $ImageDirectory -File | Where-Object { $_.Extension -in '.png', '.jpg' } | Sort-Object Name)) {
    $file = [System.IO.File]::OpenRead($image.FullName)
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($file)
    try {
        $decoder = Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Wait-Result ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        try {
            $recognized = Wait-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            $lines = @()
            foreach ($line in $recognized.Lines) {
                $words = @()
                foreach ($word in $line.Words) {
                    $box = $word.BoundingRect
                    $words += , @($word.Text, [math]::Round($box.X), [math]::Round($box.Y), [math]::Round($box.Width), [math]::Round($box.Height))
                }
                $lines += , @{ text = $line.Text; words = $words }
            }
            $results[$image.Name] = @{ width = $bitmap.PixelWidth; height = $bitmap.PixelHeight; lines = $lines }
        } finally {
            $bitmap.Dispose()
        }
    } finally {
        $stream.Dispose()
        $file.Dispose()
    }
}

[System.IO.File]::WriteAllText($OutputFile, (ConvertTo-Json -InputObject $results -Depth 8 -Compress), [System.Text.UTF8Encoding]::new($false))
