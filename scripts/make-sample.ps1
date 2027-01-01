# Generates test-assets/speech.wav using Windows text-to-speech, with deliberate
# long pauses so silence removal has something to cut.
param([string]$Out = "test-assets/speech.wav")
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.Rate = 0
$full = [System.IO.Path]::GetFullPath($Out)
$s.SetOutputToWaveFile($full)
$pb = New-Object System.Speech.Synthesis.PromptBuilder
$lines = @(
  "Hi everyone, welcome to our new apartment tour.",
  "This is the living room. It has big windows and lots of natural light.",
  "Umm. Let me think.",
  "The kitchen was renovated last year with brand new appliances.",
  "And finally, the balcony has an amazing view of the city.",
  "Book a visit today, link in the description."
)
foreach ($l in $lines) { $pb.AppendText($l); $pb.AppendBreak([TimeSpan]::FromSeconds(2.5)) }
$s.Speak($pb)
$s.Dispose()
Write-Output "wrote $full"
