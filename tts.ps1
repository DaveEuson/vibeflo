# Windows voice for Vibeflo vocals: speaks each line of a job file into its own WAV with System.Speech.
# Job: JSON array of { text, rate (-10..10), out (wav path) }. Text is spoken as plain text, never as SSML.
# -Voice: an installed voice's name ("" = the system default). -List: print the installed voices' names instead.
param([string]$Job, [string]$Voice = "", [switch]$List)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  if ($List) { $s.GetInstalledVoices() | Where-Object Enabled | ForEach-Object { $_.VoiceInfo.Name }; return }
  if ($Voice) { try { $s.SelectVoice($Voice) } catch { } }   # gone since it was picked: the default speaks instead
  foreach ($l in (Get-Content -LiteralPath $Job -Raw -Encoding UTF8 | ConvertFrom-Json)) {
    $s.Rate = [int]$l.rate
    $s.SetOutputToWaveFile([string]$l.out)
    $s.Speak([string]$l.text)
  }
} finally { $s.SetOutputToNull(); $s.Dispose() }
