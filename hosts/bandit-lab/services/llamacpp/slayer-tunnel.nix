{
  config,
  lib,
  pkgs,
  ...
}: let
  pcs = import ../../../../tools/winpc/pcs.nix;
  hosts = lib.filterAttrs (_: host: host.enable) config.bandit-lab.inferenceHosts;
  named = f: lib.mapAttrs' (name: host: lib.nameValuePair "${name}-tunnel" (f name host)) hosts;
in {
  options.bandit-lab = {
    slayerTunnel.enable = lib.mkEnableOption "idle Slayer PC inference over a loopback SSH tunnel";
    inferenceHosts = lib.mkOption {
      default = {};
      description = "Gaming PCs serving Andy on loopback port 8081; each needs an existing SOPS secret (keySecret, default <name>-tunnel-key).";
      type = lib.types.attrsOf (lib.types.submodule ({name, ...}: {
        options = {
          enable = lib.mkEnableOption "this inference tunnel";
          # Tailscale (100.x) or the home LAN (192.168.0.x, slayer-live: the RAM live stick has no Tailscale).
          address = lib.mkOption {type = lib.types.strMatching "100\\.[0-9]+\\.[0-9]+\\.[0-9]+|192\\.168\\.0\\.[0-9]+";};
          user = lib.mkOption {type = lib.types.strMatching "[a-zA-Z0-9_.-]+";};
          hostKey = lib.mkOption {type = lib.types.str;};
          localPort = lib.mkOption {type = lib.types.port;};
          # Several entries may share one key (slayer and slayer-live are the same PC).
          keySecret = lib.mkOption {
            type = lib.types.str;
            default = "${name}-tunnel-key";
          };
        };
      }));
    };
  };
  config = {
    # Compatibility with the deployed option, identity, port and secret name.
    bandit-lab.inferenceHosts.slayer = {
      enable = lib.mkDefault config.bandit-lab.slayerTunnel.enable;
      address = lib.mkDefault pcs.slayer.address;
      user = lib.mkDefault pcs.slayer.user;
      hostKey = lib.mkDefault pcs.slayer.hostKey;
      localPort = lib.mkDefault 18081;
    };
    # albert: bandit-nix enables it; where it is and who it is come from pcs.nix too.
    bandit-lab.inferenceHosts.albert = {
      address = lib.mkDefault pcs.albert.address;
      user = lib.mkDefault pcs.albert.user;
      hostKey = lib.mkDefault pcs.albert.hostKey;
      localPort = lib.mkDefault 18082;
    };
    # slayer booted from the RAM live stick (ram-live slave.nix): LAN address, own fixed host key,
    # the same tunnel key as slayer. bandit-nix enables it.
    bandit-lab.inferenceHosts.slayer-live = {
      address = lib.mkDefault "192.168.0.100";
      user = lib.mkDefault "tunnel";
      hostKey = lib.mkDefault "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK2483X/UdyXELp1xTVpr3p+zIyTLc6G1v9uT/8ZW4Hk";
      localPort = lib.mkDefault 18083;
      keySecret = lib.mkDefault "slayer-tunnel-key";
    };
    assertions = [
      {
        assertion = lib.all (name: builtins.match "[a-z][a-z0-9_-]{0,24}" name != null) (builtins.attrNames hosts);
        message = "Inference host names must start with a lowercase letter and contain at most 25 lowercase letters, digits, underscores or hyphens.";
      }
      {
        assertion = builtins.length (lib.unique (map (h: h.localPort) (builtins.attrValues hosts))) == builtins.length (builtins.attrNames hosts);
        message = "Inference hosts must have distinct local ports.";
      }
    ];
    sops.secrets = lib.genAttrs (lib.unique (map (h: h.keySecret) (builtins.attrValues hosts))) (_: {});
    programs.ssh.knownHosts = named (_: host: {
      hostNames = [host.address];
      publicKey = host.hostKey;
    });
    users.users = named (name: _: {
      isSystemUser = true;
      group = "${name}-tunnel";
    });
    users.groups = named (_: _: {});
    systemd.services = named (name: host: {
      description = "Loopback-only ${name} inference tunnel";
      wantedBy = ["multi-user.target"];
      after = ["network-online.target" "tailscaled.service"];
      wants = ["network-online.target" "tailscaled.service"];
      serviceConfig = {
        # A gaming PC that is off is normal, so the retry lives here and the unit stays up: a unit
        # that fails or waits in auto-restart fails switch-to-configuration, and lab-update then
        # rolls the whole deploy back (albert offline, 2026-10-12).
        ExecStart = pkgs.writeShellScript "${name}-tunnel" ''
          err=$(${pkgs.coreutils}/bin/mktemp)
          while :; do
            ${pkgs.openssh}/bin/ssh -NT -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/etc/ssh/ssh_known_hosts -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -i "$CREDENTIALS_DIRECTORY/${name}-tunnel-key" -L 127.0.0.1:${toString host.localPort}:127.0.0.1:8081 ${host.user}@${host.address} 2>"$err"
            ${pkgs.coreutils}/bin/cat "$err" >&2
            # A rejected key or a changed host key is no PC that is off (Codex R8-6): say so at error
            # priority (journalctl -p err) and ask less often; the unit still must not fail, see above.
            if ${pkgs.gnugrep}/bin/grep -qE 'Permission denied|Host key verification failed|IDENTIFICATION HAS CHANGED' "$err"; then
              echo "<3>${host.user}@${host.address} rejected the ${name} tunnel key, or its host key changed; next try in 10 min"
              ${pkgs.coreutils}/bin/sleep 600
            else
              ${pkgs.coreutils}/bin/sleep 30
            fi
          done
        '';
        LoadCredential = "${name}-tunnel-key:${config.sops.secrets.${host.keySecret}.path}";
        # ssh needs a passwd entry (getpwuid); DynamicUser broke authentication.
        User = "${name}-tunnel";
        Group = "${name}-tunnel";
        Restart = "always";
        RestartSec = 30;
        NoNewPrivileges = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        PrivateTmp = true;
        RestrictAddressFamilies = ["AF_INET" "AF_INET6"];
        IPAddressAllow = ["localhost" host.address];
        IPAddressDeny = "any";
      };
    });
  };
}
