# Lets ONLY the listed speakers fetch songs from the bridge (TCP 8791) when it runs inside WSL. Needs an administrator PowerShell.
#   .\allow_speakers_firewall.ps1 -Speakers 192.168.1.20,192.168.1.21
# Undo: Remove-NetFirewallHyperVRule -Name GaragePartySongs
param([Parameter(Mandatory)][string[]]$Speakers)
Remove-NetFirewallHyperVRule -Name GaragePartySongs -ErrorAction SilentlyContinue
New-NetFirewallHyperVRule -Name GaragePartySongs -DisplayName 'Garage party songs (8791, speakers only)' -Direction Inbound -Action Allow `
  -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -Protocol TCP -LocalPorts 8791 -RemoteAddresses $Speakers
