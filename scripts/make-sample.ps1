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

# Build the test video, logo and music with native ffmpeg (must be on PATH).
$d = "test-assets"
ffmpeg -v error -y -f lavfi -i "testsrc2=size=1920x1080:rate=30:duration=39.25" -i "$d/speech.wav" -c:v libx264 -preset veryfast -crf 28 -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "$d/sample.mp4"
ffmpeg -v error -y -f lavfi -i "color=c=0x1e3a8a@1:s=400x200,format=rgba" -vf "drawbox=x=20:y=20:w=360:h=160:color=white@0.9:t=8,drawtext=fontfile=public/fonts/Anton-Regular.ttf:text='LOGO':fontsize=90:fontcolor=white:x=(w-tw)/2:y=(h-th)/2" -frames:v 1 "$d/logo.png"
ffmpeg -v error -y -f lavfi -i "sine=frequency=220:duration=20" -f lavfi -i "sine=frequency=330:duration=20" -filter_complex "[0][1]amix=inputs=2,volume=0.6" -c:a libmp3lame -b:a 128k "$d/music.mp3"
Write-Output "built $d/sample.mp4, logo.png, music.mp3"
