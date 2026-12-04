# Deep sleep for the Minecraft stack (the lab overheats; owner 2026-12-04): sleep.sh stops the bots, the sandbox and
# Paper after 20 idle minutes and starts them again when a real player knocks at Velocity (BotGate writes
# /run/mc-wake/velocity) or the owner runs `botchef wake` (ssh, touches /run/mc-wake/botchef). Velocity stays up.
{
  config,
  lib,
  pkgs,
  ...
}: let
  scripts = import ./scripts.nix {inherit pkgs;};
  env = {
    MC_SLEEP_WORKERS = toString (lib.filter (lib.hasPrefix "docker-mcbots-worker") (lib.attrNames config.systemd.services));
    MC_SLEEP_RCON_PASSWORD_FILE = config.sops.secrets."minecraft-rcon-password".path;
    MC_SLEEP_SANDBOX_PASSWORD_FILE = "/var/lib/minecraft-sandbox-rcon/password"; # sandbox.nix
    MC_SLEEP_HUB_TOKEN_FILE = "/run/mcbots/remote-token"; # mcbots-seed: the hub's read/stop door, nothing more
  };
in {
  systemd.services.mc-sleep = {
    description = "Put the Minecraft stack to sleep when nobody plays and no bot works";
    after = ["minecraft-server-paper.service"];
    environment = env;
    serviceConfig = {
      Type = "oneshot";
      ExecStart = "${scripts.sleep}/bin/mc-sleep check";
      TimeoutStartSec = "5min"; # two stops of at most 75 s each (nix-minecraft's TimeoutStopSec)
    };
  };
  systemd.timers.mc-sleep = {
    wantedBy = ["timers.target"];
    timerConfig = {
      OnBootSec = "5min";
      OnUnitActiveSec = "5min";
    };
  };

  systemd.services.mc-wake = {
    description = "Wake the sleeping Minecraft stack";
    environment = env;
    serviceConfig = {
      Type = "oneshot";
      ExecStart = "${scripts.sleep}/bin/mc-sleep wake";
      TimeoutStartSec = "10min";
    };
  };
  systemd.paths.mc-wake = {
    wantedBy = ["paths.target"];
    pathConfig.DirectoryNotEmpty = "/run/mc-wake";
  };

  systemd.tmpfiles.rules = [
    # Anyone local may knock (Velocity's minecraft user, the owner over ssh); only root reads or clears it. Waking is all it does.
    "d /run/mc-wake 1733 root root -"
    # Readable for BotGate and botchef (asleep marker); reboot = awake.
    "d /run/mc-sleep 0755 root root -"
  ];
}
