# hosts/bandit-lab/services/minecraft/sleep.sh against fake systemctl/mcrcon/curl: parsing, idle clock, stop order, wake.
{pkgs}:
pkgs.runCommand "sleep-test" {nativeBuildInputs = [pkgs.jq pkgs.util-linux];} ''
  cp ${../hosts/bandit-lab/services/minecraft/sleep.sh} sleep.sh
  cp ${../hosts/bandit-lab/services/minecraft/sleep.test.sh} sleep.test.sh
  bash sleep.test.sh
  touch $out
''
